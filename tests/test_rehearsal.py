import base64
import json
import os
from time import monotonic
import unittest
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx

from backend.app import app
from backend.rehearsal import Session, clerk_dialogue, sessions
from backend.rehearsal_workflow import prepare_context, validate_reply


class RehearsalTests(unittest.IsolatedAsyncioTestCase):
    async def test_sis_accepts_only_session_audio_and_current_character_line(self):
        calls = []

        def respond(request):
            self.assertEqual(request.headers["x-auth-token"], "synthetic-token")
            body = json.loads(request.content)
            calls.append(body)
            if request.url.path.endswith("/asr/short-audio"):
                self.assertEqual(body["config"]["audio_format"], "pcm16k16bit")
                self.assertEqual(len(base64.b64decode(body["data"])), 6400)
                return httpx.Response(200, json={"result": {"text": "一杯奶茶", "score": 0.94}})
            return httpx.Response(200, json={"result": {"data": base64.b64encode(b"ID3-test").decode()}})

        with patch.dict(os.environ, {"EGGHERO_SIS_PROJECT_ID": "a" * 32, "EGGHERO_SIS_TOKEN": "synthetic-token"}):
            async with (
                httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as owner,
                httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as visitor,
            ):
                state = (await owner.post("/api/rehearsal/sessions")).json()
                self.assertEqual(state["speech"], "sis")
                path = f"/api/rehearsal/sessions/{state['id']}"
                audio = {"content": b"\x00\x01" * 3200, "headers": {"Content-Type": "application/octet-stream"}}
                self.assertEqual((await visitor.post(path + "/asr", **audio)).status_code, 404)
                self.assertEqual((await owner.post(path + "/asr", content=b"invalid")).status_code, 415)
                self.assertEqual((await owner.post(path + "/asr", **{**audio, "content": b"\x00" * 640_002})).status_code, 413)
                self.assertEqual((await owner.post(path + "/tts", json={"role": "clerk", "text": "任意内容"})).status_code, 409)
                sis_client = httpx.AsyncClient
                with patch("backend.rehearsal_speech.httpx.AsyncClient", side_effect=lambda: sis_client(transport=httpx.MockTransport(respond))):
                    recognized = await owner.post(path + "/asr", **audio)
                    self.assertEqual(recognized.json(), {"text": "一杯奶茶"})
                    spoken = await owner.post(path + "/tts", json={"role": "clerk", "text": state["messages"][0]["text"]})
                    self.assertEqual(spoken.headers["content-type"], "audio/mpeg")
                    self.assertEqual(spoken.content, b"ID3-test")
        self.assertEqual(len(calls), 2)

    async def test_cloud_round_contract_and_fallback(self):
        env = {
            "AGENTARTS_REHEARSAL_V2_URL": "https://example.test/runtimes/rehearsal-v2/invocations",
            "AGENTARTS_REHEARSAL_V2_API_KEY": "dev-placeholder",
        }
        session = Session("test-owner")
        session.messages.append({"speaker": "user", "text": "一杯半糖。"})

        for result, expected in (
            ('{"dialogue":"当然可以。"}', ("当然可以。", "cloud")),
            ('{"dialogue":"付款了。","paid":true}', ("好的，记下了。", "fallback")),
        ):
            def respond(request):
                inputs = json.loads(request.content)["inputs"]
                self.assertEqual(inputs["turn_count"], 1)
                self.assertEqual(inputs["dialogue_history"], session.messages[:1])
                self.assertEqual(json.loads(inputs["scene_context"])["paid"], False)
                events = [
                    {"event": "workflow_finished", "data": {
                        "status": {"desc": "succeeded"}, "outputs": {"responseContent": result},
                    }},
                    {"event": "end"},
                ]
                return httpx.Response(200, headers={"content-type": "text/event-stream"}, text="".join(
                    "data: " + json.dumps(event) + "\n\n" for event in events
                ))

            client = httpx.AsyncClient(transport=httpx.MockTransport(respond))
            with self.subTest(result=result), patch.dict(os.environ, env), patch(
                "backend.rehearsal.httpx.AsyncClient", return_value=client,
            ):
                self.assertEqual(await clerk_dialogue(session, "一杯半糖。", "好的，记下了。"), expected)

    async def test_checkout_isolation_pause_and_retry(self):
        transport = httpx.ASGITransport(app=app)
        with patch.dict(os.environ, {"AGENTARTS_REHEARSAL_V2_URL": "", "AGENTARTS_REHEARSAL_V2_API_KEY": ""}):
            async with (
                httpx.AsyncClient(transport=transport, base_url="http://test") as owner,
                httpx.AsyncClient(transport=transport, base_url="http://test") as visitor,
            ):
                state = (await owner.post("/api/rehearsal/sessions")).json()
                route = f"/api/rehearsal/sessions/{state['id']}"
                self.assertEqual((await visitor.get(route)).status_code, 404)

                async def turn(action, text="", expected=200):
                    nonlocal state
                    body = {"action": action, "text": text, "version": state["version"], "turn_id": str(uuid4())}
                    response = await owner.post(route + "/turns", json=body)
                    self.assertEqual(response.status_code, expected)
                    if response.is_success:
                        state = response.json()
                    return body

                await turn("pay", expected=409)
                await turn("text", "我想要两杯珍珠奶茶，半糖")
                await turn("text", "珍珠奶茶改成少冰，就这些")
                self.assertEqual(state["phase"], "confirming")
                self.assertEqual(state["total"], 24)
                self.assertEqual(state["items"], [{"product": "pearl", "quantity": 2, "sugar": "半糖", "ice": "少冰"}])
                await turn("help")
                await turn("pay", expected=409)
                self.assertEqual(state["messages"][-1]["speaker"], "assistant")
                await turn("resume")
                paid = await turn("pay")
                paid_again = await owner.post(route + "/turns", json=paid)
                self.assertEqual(paid_again.json(), state)
                await turn("collect", expected=409)
                await turn("pause")
                with patch("backend.rehearsal.monotonic", return_value=monotonic() + 10):
                    self.assertEqual((await owner.get(route)).json()["phase"], "preparing")
                await turn("resume")
                with patch("backend.rehearsal.monotonic") as clock:
                    clock.return_value = sessions[UUID(state["id"])].ready_at + 1
                    state = (await owner.get(route)).json()
                    self.assertEqual(state["phase"], "pickup")
                    await turn("collect")
                self.assertEqual(state["phase"], "collected")

    def test_workflow_phase_routing_and_json_fallback(self):
        inputs = prepare_context("现在可以拿吗？", 2, [{"speaker": "user", "text": "两杯奶茶"}],
                                 '{"phase":"preparing","expected_reply":"饮品正在制作。"}')
        self.assertTrue(inputs["valid"])
        normalized = json.loads(inputs["model_input"])
        self.assertIn("正在制作", normalized["phase_guidance"])
        self.assertEqual(normalized["history"][0]["text"], "两杯奶茶")
        for candidate in ["", "订单已付款", '{"dialogue":"可以开始","paid":true}']:
            output = validate_reply(candidate, inputs["fallback"])
            self.assertTrue(output["used_fallback"])
            self.assertEqual(json.loads(output["result"]), {"dialogue": "饮品正在制作。"})
        self.assertFalse(prepare_context("继续", 1, [], '{"phase":"bad"}')["valid"])
        self.assertFalse(validate_reply('{"dialogue":"可以等等。"}', inputs["fallback"])["used_fallback"])
        locked = prepare_context("改成少冰", 4, [], '{"phase":"preparing","paid":true}')
        self.assertFalse(locked["valid"])
        self.assertIn("暂时不能修改", locked["fallback"])
