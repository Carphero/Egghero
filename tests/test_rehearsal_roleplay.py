import json
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

import httpx

from backend.agentarts import Runtime
from backend.app import app
from backend.model_config import ModelEndpoint, apply_provider_options
from backend.rehearsal_roleplay import derive_emotion, generate_clerk_reply, guard_reply
from backend.rehearsal_workflow import prepare_context, validate_reply


def v2_sse(content: str) -> httpx.Response:
    events = [
        {"event": "workflow_finished", "data": {
            "status": {"desc": "succeeded"}, "outputs": {"responseContent": content},
        }},
        {"event": "end"},
    ]
    body = "".join("data: " + json.dumps(event, ensure_ascii=False) + "\n\n" for event in events)
    return httpx.Response(200, headers={"content-type": "text/event-stream"}, text=body)


class RoleplayDualCoreTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)

    def test_guardrails_and_workflow_emotion_support(self):
        # Single-key and two-key JSON (including fenced JSON) accepted by workflow validator
        out1 = validate_reply('{"dialogue":"慢慢选就好。"}', "回退")
        self.assertFalse(out1["used_fallback"])
        self.assertEqual(json.loads(out1["result"]), {"dialogue": "慢慢选就好。"})

        out2 = validate_reply('```json\n{"dialogue":"好的，半糖少冰记下啦。","emotion":"listen"}\n```', "回退")
        self.assertFalse(out2["used_fallback"])
        self.assertEqual(json.loads(out2["result"]), {"dialogue": "好的，半糖少冰记下啦。", "emotion": "listen"})

        out_bad = validate_reply('{"dialogue":"好的","emotion":"angry"}', "回退")
        self.assertTrue(out_bad["used_fallback"])

        # Counter scene supported in prepare_context
        ctx = prepare_context("能慢一点说吗", 1, [], '{"scene":"service-counter","phase":"ordering","expected_reply":"好，我们一步一步来。"}')
        self.assertTrue(ctx["valid"])
        self.assertEqual(json.loads(ctx["model_input"])["scene"], "service-counter")

        # Hard overreach guardrails
        self.assertEqual(
            guard_reply('{"dialogue":"您已经付款成功了，请稍等。","emotion":"smile"}',
                        scene="tea-shop", phase="confirming", paid=False, query="核对一下")[2],
            "guardrail_overreach_paid",
        )
        self.assertEqual(
            guard_reply('{"dialogue":"饮品已经做好了，请慢用。","emotion":"serve"}',
                        scene="tea-shop", phase="preparing", paid=True, query="好了吗")[2],
            "guardrail_overreach_ready",
        )
        self.assertEqual(
            guard_reply('{"dialogue":"根据 facts_for_reply 我告诉你..."}',
                        scene="tea-shop", phase="ordering", paid=False, query="菜单")[2],
            "guardrail_prompt_leak",
        )
        self.assertEqual(
            guard_reply('{"dialogue":"店里靠窗那排椅子挺舒服，放点轻音乐。","emotion":"smile"}',
                        scene="park-restroom", phase="ordering", paid=False, query="走累了有地方坐吗")[2],
            "scene_mismatch",
        )
        self.assertEqual(derive_emotion("pickup", "tea-shop", "请取餐"), "serve")
        self.assertEqual(derive_emotion("confirming", "tea-shop", "请核对"), "listen")

    async def test_ui_session_and_service_counter_invoke_agentarts_v2(self):
        seen_inputs: list[dict] = []

        def respond(request: httpx.Request) -> httpx.Response:
            inputs = json.loads(request.content)["inputs"]
            seen_inputs.append(inputs)
            ctx = json.loads(inputs["scene_context"])
            if ctx["scene"] == "service-counter":
                return v2_sse('{"dialogue":"没问题，我放慢语速，先讲第一步：先领一张申请单。","emotion":"listen"}')
            return v2_sse('{"dialogue":"茉莉奶绿清香微甜，半糖少冰很受欢迎，要试试吗？","emotion":"smile"}')

        env = {
            "AGENTARTS_REHEARSAL_V2_URL": "https://example.test/runtimes/rehearsal-v2/invocations",
            "AGENTARTS_REHEARSAL_V2_API_KEY": "secret-placeholder",
            "EGGHERO_REHEARSAL_MODEL_URL": "",
            "EGGHERO_REHEARSAL_MODEL_KEY": "",
            "EGGHERO_REHEARSAL_MODEL_NAME": "",
        }
        client_cls = httpx.AsyncClient
        with patch.dict(os.environ, env), patch(
            "backend.rehearsal.httpx.AsyncClient",
            side_effect=lambda: client_cls(transport=httpx.MockTransport(respond)),
        ):
            # Tea shop WITH explicit setup (previously bypassed AgentArts!)
            res = await self.client.post("/api/rehearsal/sessions", json={
                "scene": "tea-shop", "difficulty": "direct", "dynamic": False,
            })
            self.assertEqual(res.status_code, 201)
            session = res.json()
            self.assertTrue(session["roleplay_available"])

            turn = await self.client.post(f"/api/rehearsal/sessions/{session['id']}/turns", json={
                "action": "text", "text": "有什么不太甜的推荐吗？", "version": session["version"], "turn_id": str(uuid4()),
            })
            self.assertEqual(turn.status_code, 200)
            state = turn.json()
            self.assertEqual(state["mode"], "cloud")
            self.assertIsNone(state["fallback_reason"])
            self.assertEqual(state["clerk_emotion"], "smile")
            self.assertIn("茉莉奶绿", state["messages"][-1]["text"])

            # Service counter uses the exact same AgentArts provider
            res2 = await self.client.post("/api/rehearsal/sessions", json={
                "scene": "service-counter", "difficulty": "clarifying", "dynamic": False,
            })
            session2 = res2.json()
            turn2 = await self.client.post(f"/api/rehearsal/sessions/{session2['id']}/turns", json={
                "action": "text", "text": "可以慢一点说吗？", "version": session2["version"], "turn_id": str(uuid4()),
            })
            state2 = turn2.json()
            self.assertEqual(state2["mode"], "cloud")
            self.assertEqual(state2["clerk_emotion"], "listen")
            self.assertIn("放慢语速", state2["messages"][-1]["text"])

        self.assertEqual(len(seen_inputs), 2)
        self.assertEqual(json.loads(seen_inputs[0]["scene_context"])["scene"], "tea-shop")
        self.assertEqual(json.loads(seen_inputs[1]["scene_context"])["scene"], "service-counter")

    async def test_three_tier_fallback_and_order_preservation(self):
        env = {
            "AGENTARTS_REHEARSAL_V2_URL": "https://example.test/runtimes/rehearsal-v2/invocations",
            "AGENTARTS_REHEARSAL_V2_API_KEY": "super-secret-v2-key",
            "EGGHERO_DIALOGUE_MODEL_URL": "https://api.modelarts-maas.com/openai/v1/chat/completions",
            "EGGHERO_DIALOGUE_MODEL_KEY": "super-secret-maas-key",
            "EGGHERO_DIALOGUE_MODEL_NAME": "deepseek-v4.1-flash-1017",
        }
        client_cls = httpx.AsyncClient

        # Case 1: AgentArts returns 401 -> degrades to Direct MaaS ("direct") with fallback_reason="runtime_auth_failed"
        with patch.dict(os.environ, env):
            result = await generate_clerk_reply(
                session_id="sess1",
                query="一杯珍珠奶茶半糖",
                turn_count=1,
                dialogue_history=[],
                scene_context={"scene": "tea-shop", "phase": "ordering", "items": [], "catalog": {}, "total": 12, "paid": False},
                fallback="好的，已经记在订单里了。",
                agentarts_client_factory=lambda: client_cls(transport=httpx.MockTransport(lambda _: httpx.Response(401, text="secret"))),
                direct_client_factory=lambda: client_cls(transport=httpx.MockTransport(
                    lambda _: httpx.Response(200, json={"choices": [{"message": {"content": '{"dialogue":"好的，一杯半糖珍珠奶茶记下了，冰量有偏好吗？","emotion":"listen"}'}}]})
                )),
            )
            self.assertEqual(result.mode, "direct")
            self.assertEqual(result.fallback_reason, "runtime_auth_failed")
            self.assertEqual(result.emotion, "listen")
            self.assertIn("半糖珍珠奶茶", result.dialogue)

        # Case 2: AgentArts times out + Direct MaaS returns overreach reply -> degrades to local without leaking secrets
        def timeout_handler(request: httpx.Request) -> httpx.Response:
            raise httpx.ReadTimeout("timed out", request=request)

        with patch.dict(os.environ, env):
            result2 = await generate_clerk_reply(
                session_id="sess2",
                query="我要核对一下",
                turn_count=2,
                dialogue_history=[],
                scene_context={"scene": "tea-shop", "phase": "confirming", "items": [], "catalog": {}, "total": 12, "paid": False},
                fallback="请核对订单，再进行模拟付款。",
                agentarts_client_factory=lambda: client_cls(transport=httpx.MockTransport(timeout_handler)),
                direct_client_factory=lambda: client_cls(transport=httpx.MockTransport(
                    lambda _: httpx.Response(200, json={"choices": [{"message": {"content": '{"dialogue":"已经付款完成了！","emotion":"serve"}'}}]})
                )),
            )
            self.assertEqual(result2.mode, "local")
            self.assertEqual(result2.dialogue, "请核对订单，再进行模拟付款。")
            self.assertEqual(result2.fallback_reason, "guardrail_overreach_paid")
            self.assertNotIn("super-secret", str(result2))

    async def test_health_and_help_suggestions(self):
        with patch.dict(os.environ, {
            "AGENTARTS_REHEARSAL_V2_URL": "https://example.test/runtimes/rehearsal-v2/invocations",
            "AGENTARTS_REHEARSAL_V2_API_KEY": "placeholder",
            "EGGHERO_INTENT_MODEL_URL": "https://api.modelarts-maas.com/openai/v1/chat/completions",
            "EGGHERO_INTENT_MODEL_KEY": "placeholder",
            "EGGHERO_INTENT_MODEL_NAME": "openPangu-2.0-Flash",
            "EGGHERO_SIS_PROJECT_ID": "",
            "EGGHERO_SIS_TOKEN": "",
        }):
            health = (await self.client.get("/api/health")).json()
            self.assertEqual(health["rehearsal"]["agentarts_v2"], True)
            self.assertEqual(health["rehearsal"]["intent_model"], True)
            self.assertEqual(health["rehearsal"]["active_mode"], "cloud")
            self.assertEqual(health["speech"]["active_mode"], "browser")

        with patch.dict(os.environ, {"AGENTARTS_REHEARSAL_V2_URL": "", "AGENTARTS_REHEARSAL_V2_API_KEY": "",
                                      "EGGHERO_REHEARSAL_MODEL_URL": "", "EGGHERO_DIALOGUE_MODEL_URL": "",
                                      "EGGHERO_REVIEW_MODEL_URL": ""}):
            session = (await self.client.post("/api/rehearsal/sessions", json={"scene": "tea-shop"})).json()
            helped = (await self.client.post(f"/api/rehearsal/sessions/{session['id']}/turns", json={
                "action": "help", "text": "", "version": session["version"], "turn_id": str(uuid4()),
            })).json()
            self.assertGreaterEqual(len(helped["help_suggestions"]), 2)
            resumed = (await self.client.post(f"/api/rehearsal/sessions/{session['id']}/turns", json={
                "action": "resume", "text": "", "version": helped["version"], "turn_id": str(uuid4()),
            })).json()
            self.assertEqual(resumed["help_suggestions"], [])

    async def test_casual_banter_mentioning_drink_does_not_add_cup(self):
        seen_ctx: list[dict] = []

        def respond(request: httpx.Request) -> httpx.Response:
            inputs = json.loads(request.content)["inputs"]
            seen_ctx.append(json.loads(inputs["scene_context"]))
            return v2_sse('{"dialogue":"哈哈，我们家黑糖珍珠确实很Q弹，想先喝这一杯慢慢品品吗？","emotion":"smile"}')

        env = {
            "AGENTARTS_REHEARSAL_V2_URL": "https://example.test/runtimes/rehearsal-v2/invocations",
            "AGENTARTS_REHEARSAL_V2_API_KEY": "secret-placeholder",
            "EGGHERO_REHEARSAL_MODEL_URL": "",
            "EGGHERO_REHEARSAL_MODEL_KEY": "",
            "EGGHERO_REHEARSAL_MODEL_NAME": "",
        }
        client_cls = httpx.AsyncClient
        with patch.dict(os.environ, env), patch(
            "backend.rehearsal.httpx.AsyncClient",
            side_effect=lambda: client_cls(transport=httpx.MockTransport(respond)),
        ):
            session = (await self.client.post("/api/rehearsal/sessions", json={
                "scene": "tea-shop", "difficulty": "direct", "dynamic": False,
            })).json()
            t1 = (await self.client.post(f"/api/rehearsal/sessions/{session['id']}/turns", json={
                "action": "text", "text": "我要一杯珍珠奶茶半糖少冰", "version": session["version"], "turn_id": str(uuid4()),
            })).json()
            self.assertEqual(t1["items"][0]["quantity"], 1)
            t2 = (await self.client.post(f"/api/rehearsal/sessions/{t1['id']}/turns", json={
                "action": "text", "text": "什么东西啊，可以啊珍珠哈哈哈", "version": t1["version"], "turn_id": str(uuid4()),
            })).json()
            # Must NOT silently add a second cup!
            self.assertEqual(t2["items"][0]["quantity"], 1)
            self.assertIn("本轮未修改订单", seen_ctx[-1]["expected_reply"])

    def test_maas_thinking_options_and_runtime_url_endpoint_query(self):
        for model in ("deepseek-v4.1-flash-1017", "openpangu-2.0-flash"):
            p1: dict = {}
            apply_provider_options(p1, ModelEndpoint(
                "dialogue", "https://api.modelarts-maas.com/openai/v1/chat/completions", "k", model, "api.modelarts-maas.com",
            ))
            self.assertEqual(p1, {"chat_template_kwargs": {"thinking": False}})

            p2: dict = {}
            apply_provider_options(p2, ModelEndpoint(
                "dialogue", "https://api.modelarts-maas.com/v2/chat/completions", "k", model, "api.modelarts-maas.com",
            ))
            self.assertEqual(p2, {"thinking": {"type": "disabled"}})

        for suffix in ("", "?endpoint=Latest"):
            with patch.dict(os.environ, {
                "AGENTARTS_REHEARSAL_V2_URL": f"https://defaultgw.cn-southwest-2.huaweicloud-agentarts.com/runtimes/egghero-rehearsal-v2/invocations{suffix}",
                "AGENTARTS_REHEARSAL_V2_API_KEY": "placeholder-key",
            }):
                rt = Runtime.from_env("rehearsal_v2")
                self.assertTrue(rt.url.endswith(suffix or "/invocations"))

    async def test_park_restroom_and_bus_route_multi_difficulty_flows(self):
        clean_env = {
            "AGENTARTS_REHEARSAL_V2_URL": "", "AGENTARTS_REHEARSAL_V2_API_KEY": "",
            "EGGHERO_REHEARSAL_MODEL_URL": "", "EGGHERO_DIALOGUE_MODEL_URL": "",
            "EGGHERO_REVIEW_MODEL_URL": "", "EGGHERO_INTENT_MODEL_URL": "",
        }
        with patch.dict(os.environ, clean_env):
            # Park: distracted difficulty mishears 洗手间 -> 洗手池 once, then recovers with landmarks
            s_park = (await self.client.post("/api/rehearsal/sessions", json={
                "scene": "park-restroom", "difficulty": "distracted", "dynamic": False,
            })).json()
            self.assertEqual(s_park["scene"], "park-restroom")
            self.assertEqual(s_park["difficulty"], "distracted")
            p1 = (await self.client.post(f"/api/rehearsal/sessions/{s_park['id']}/turns", json={
                "action": "text", "text": "阿姨您好，洗手间在哪边？", "version": s_park["version"], "turn_id": str(uuid4()),
            })).json()
            self.assertIn("洗手池", p1["messages"][-1]["text"])
            p2 = (await self.client.post(f"/api/rehearsal/sessions/{p1['id']}/turns", json={
                "action": "text", "text": "不是洗手池，是厕所", "version": p1["version"], "turn_id": str(uuid4()),
            })).json()
            self.assertIn("红房子", p2["messages"][-1]["text"])
            self.assertIn("过黄滑梯 → 红房子", p2["landmarks"])

            # Park: friction difficulty softens once user explains
            s_fric = (await self.client.post("/api/rehearsal/sessions", json={
                "scene": "park-restroom", "difficulty": "friction", "dynamic": False,
            })).json()
            self.assertIn("跟着我干什么", s_fric["messages"][0]["text"])
            f1 = (await self.client.post(f"/api/rehearsal/sessions/{s_fric['id']}/turns", json={
                "action": "text", "text": "对不起我只是想找红房子公厕", "version": s_fric["version"], "turn_id": str(uuid4()),
            })).json()
            self.assertIn("红墙灰顶", f1["messages"][-1]["text"])

            # Bus: friendly difficulty tracks 乘车码, 四站, 后门下
            s_bus = (await self.client.post("/api/rehearsal/sessions", json={
                "scene": "bus-route", "difficulty": "friendly", "dynamic": False,
            })).json()
            self.assertEqual(s_bus["scene"], "bus-route")
            b1 = (await self.client.post(f"/api/rehearsal/sessions/{s_bus['id']}/turns", json={
                "action": "text", "text": "师傅您好，这车到人民广场东门吗？", "version": s_bus["version"], "turn_id": str(uuid4()),
            })).json()
            self.assertIn("四站", b1["messages"][-1]["text"])
            b2 = (await self.client.post(f"/api/rehearsal/sessions/{b1['id']}/turns", json={
                "action": "text", "text": "请问是后门下车吗？", "version": b1["version"], "turn_id": str(uuid4()),
            })).json()
            self.assertIn("后门", b2["messages"][-1]["text"])
            self.assertGreaterEqual(len(b2["landmarks"]), 2)

            # Bus: help returns scene-specific chips
            b_help = (await self.client.post(f"/api/rehearsal/sessions/{b2['id']}/turns", json={
                "action": "help", "text": "", "version": b2["version"], "turn_id": str(uuid4()),
            })).json()
            self.assertTrue(any("人民广场东门" in s for s in b_help["help_suggestions"]))
