import json
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

import httpx

from backend.app import app


class BreakthroughTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)

    async def start(self, **setup):
        response = await self.client.post("/api/rehearsal/sessions", json=setup)
        self.assertEqual(response.status_code, 201)
        self.state = response.json()
        self.path = f"/api/rehearsal/sessions/{self.state['id']}"

    async def turn(self, action, text="", status=200):
        body = {"action": action, "text": text, "version": self.state["version"], "turn_id": str(uuid4())}
        response = await self.client.post(self.path + "/turns", json=body)
        self.assertEqual(response.status_code, status, response.text)
        if response.is_success:
            self.state = response.json()
        return body

    def order(self):
        return [(item["product"], item["quantity"]) for item in self.state["items"]]

    async def test_tea_ticket_and_conversation_share_one_order(self):
        await self.start(scene="tea-shop", dynamic=True, difficulty="clarifying", allow_model=False)
        with patch("backend.rehearsal_intent.configured", return_value=True), patch(
            "backend.rehearsal_intent.understand", side_effect=AssertionError("unexpected intent call")
        ), patch("backend.rehearsal.clerk_roleplay", side_effect=AssertionError("unexpected roleplay call")):
            await self.turn("basic", "我要2杯珍珠奶茶。")
            self.assertIn("多少糖", self.state["messages"][-1]["text"])
            await self.turn("basic", "请帮我调整为1杯珍珠奶茶，半糖，少冰。")
            await self.turn("text", "来一杯柠檬果茶")
            self.assertEqual(self.order(), [("pearl", 1), ("lemon", 1)])
            await self.turn("text", "一共多少钱？")
            self.assertIn("21 元", self.state["messages"][-1]["text"])
            await self.turn("confirm")
            await self.turn("text", "我想改一下。")
            self.assertEqual(self.state["phase"], "ordering")
            await self.turn("basic", "取消柠檬果茶")
            self.assertEqual(self.state["items"], [{"product": "pearl", "quantity": 1, "sugar": "半糖", "ice": "少冰"}])
            await self.turn("confirm")
            await self.turn("pay")
            await self.turn("basic", "取消珍珠奶茶")
            self.assertEqual(self.state["total"], 12)

    async def test_counter_repeat_and_rewind(self):
        await self.start(scene="service-counter", difficulty="clarifying", allow_model=False)
        await self.turn("text", "我第一次来，能不能把步骤写给我？")
        self.assertTrue(self.state["counter_question"])
        await self.turn("text", "我只想看第二步。")
        await self.turn("text", "刚才那一步我没听清，请说慢一点。")
        self.assertEqual(self.state["counter_step"], 2)
        self.assertIn("必填项", self.state["messages"][-1]["text"])
        await self.turn("text", "接下来呢？")
        self.assertEqual(self.state["counter_step"], 3)
        await self.turn("end")
        await self.turn("retry")
        self.assertEqual(self.state["counter_step"], 2)

    async def test_bus_does_not_board_on_fare_question(self):
        await self.start(scene="bus-route", difficulty="friendly", allow_model=False)
        await self.turn("text", "车费多少钱？")
        self.assertNotIn("已刷 2 元乘车码", self.state["landmarks"])
        await self.turn("text", "我刷好乘车码了，听到滴的一声。")
        self.assertIn("已刷 2 元乘车码", self.state["landmarks"])
        await self.turn("end")
        await self.turn("retry")
        self.assertNotIn("已刷 2 元乘车码", self.state["landmarks"])

    async def test_bus_remembers_destination_after_scan(self):
        from backend.rehearsal_roleplay import RoleplayResult
        await self.start(scene="bus-route", difficulty="friendly", allow_model=True)
        await self.turn("basic", "这车到人民广场东门吗？")
        await self.turn("basic", "我刷好乘车码了，听见滴了一声。")
        self.assertIn("人民广场东门", self.state["messages"][-1]["text"])
        with patch("backend.rehearsal_roleplay.generate_clerk_reply", return_value=RoleplayResult("好。", "smile", "cloud")) as reply:
            await self.turn("text", "到站能提醒我吗？")
            guidance = reply.await_args.kwargs["scene_context"]["difficulty_guidance"]
            self.assertIn("已谈到人民广场东门", guidance)
            self.assertIn("已刷码", guidance)

    async def test_simple_order_and_followup_invoke_agent(self):
        from backend.rehearsal_roleplay import RoleplayResult
        await self.start(scene="tea-shop", dynamic=True, allow_model=True)
        with patch("backend.rehearsal.clerk_roleplay", return_value=RoleplayResult("好的。", "smile", "cloud")) as reply:
            await self.turn("text", "我要一杯珍珠奶茶")
            await self.turn("text", "刚才那一杯改成半糖少冰吧。")
            self.assertEqual(reply.await_count, 2)
            self.assertEqual(self.state["messages"][-1]["source"], "cloud")
            self.assertEqual(self.state["items"][0]["ice"], "少冰")
            self.assertEqual(self.state["items"][0]["sugar"], "半糖")

    async def test_model_intent_is_atomic_and_replay_restores_order(self):
        replies = iter([
            {"kind": "order", "actions": [{"kind": "add", "product": "pearl"}]},
            {"kind": "order", "actions": [{"kind": "replace", "target": "pearl", "product": "lemon"}]},
            {"kind": "order", "actions": [{"kind": "repeat", "product": "lemon", "quantity": 1}]},
            {"kind": "order", "actions": [{"kind": "repeat"}]},
            {"kind": "order", "actions": [{"kind": "add", "product": "jasmine"}, {"kind": "remove", "target": "pearl"}]},
            {"kind": "order", "actions": [{"kind": "repeat", "target": "lemon", "product": "pearl"}]},
            {"kind": "order", "actions": [{"kind": "pay"}]},
        ])
        contexts = []

        def respond(request):
            payload = json.loads(request.content)
            system_prompt = payload["messages"][0]["content"]
            if "意图解析器" not in system_prompt:
                return httpx.Response(200, json={"choices": [{"message": {"content": '{"dialogue":"好的，我记下来了。","emotion":"smile"}'}}]})
            contexts.append(json.loads(payload["messages"][1]["content"]))
            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(next(replies))}}]})

        client = httpx.AsyncClient
        with patch.dict(os.environ, {
            "EGGHERO_REHEARSAL_MODEL_URL": "https://model.example.test/chat/completions",
            "EGGHERO_REHEARSAL_MODEL_KEY": "synthetic-test", "EGGHERO_REHEARSAL_MODEL_NAME": "synthetic",
        }), patch("backend.rehearsal_intent.httpx.AsyncClient", side_effect=lambda **kwargs: client(
            transport=httpx.MockTransport(respond), **kwargs,
        )):
            await self.start(dynamic=True)
            await self.turn("text", "一杯珍珠奶茶")
            replacement = "不要珍珠奶茶，换成柠檬果茶"
            await self.turn("text", replacement)
            self.assertEqual(self.order(), [("lemon", 1)])
            await self.turn("mark")
            duplicate = await self.turn("text", "再来一杯一样的")
            self.assertEqual((await self.client.post(self.path + "/turns", json=duplicate)).json(), self.state)
            await self.turn("text", "同款再加一杯")
            self.assertEqual(self.order(), [("lemon", 3)])
            await self.turn("text", "测试整组回滚")
            self.assertEqual(self.order(), [("lemon", 3)])
            before = self.state
            await self.turn("text", "测试冲突的同款商品", status=503)
            self.assertEqual((await self.client.get(self.path)).json(), before)
            await self.turn("text", "测试无效付款动作", status=503)
            self.assertEqual((await self.client.get(self.path)).json(), before)
            await self.turn("basic", "柠檬果茶多少钱")
            self.assertEqual(self.order(), [("lemon", 3)])
            self.assertFalse(self.state["paid"])
            await self.turn("end")
            self.assertEqual(self.state["review"]["source"], replacement)
            await self.turn("retry")
            self.assertEqual(self.order(), [("pearl", 1)])
            self.assertEqual(len(contexts), 7)
            self.assertEqual(contexts[1]["items"][0]["product"], "pearl")

    async def test_counter_branch_and_local_ambiguity(self):
        await self.start(scene="service-counter", difficulty="clarifying")
        await self.turn("text", "可以帮我写下来吗？")
        self.assertIn("其中一步", self.state["messages"][-1]["text"])
        await self.turn("text", "第二步")
        self.assertEqual(self.state["messages"][-1]["text"], "填写申请单上的必填项。")
        await self.turn("text", "能慢一点说吗？")
        await self.turn("text", "结束预演")
        self.assertIn("慢一点", self.state["review"]["suggestion"])
        await self.start()
        await self.turn("text", "一杯珍珠奶茶和一杯柠檬果茶")
        await self.turn("text", "这杯改少冰")
        self.assertIn("哪一杯", self.state["messages"][-1]["text"])
        self.assertTrue(all(not item["ice"] for item in self.state["items"]))
