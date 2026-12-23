import json
import os
import unittest
from unittest.mock import patch

import httpx

from backend.app import app
from backend.companion import stream_companion_turn
from backend.mock import MockAdapter
from backend.rehearsal_safety import SUPPORT_MESSAGE, check_crisis


def agent_sse(text: str) -> httpx.Response:
    events = [
        {"event": "message", "content": text},
        {"event": "summary_response", "content": text},
        {"event": "end"},
    ]
    body = "".join("data: " + json.dumps(event, ensure_ascii=False) + "\n\n" for event in events)
    return httpx.Response(200, headers={"content-type": "text/event-stream"}, text=body)


class CompanionAndSafetyTests(unittest.IsolatedAsyncioTestCase):
    async def test_crisis_safety_regex_and_model_layer(self):
        # Normal order never calls model
        called = False

        def fail_if_called(_):
            nonlocal called
            called = True
            raise AssertionError("model should not be called for normal text")

        client_cls = httpx.AsyncClient
        with patch.dict(os.environ, {
            "EGGHERO_INTENT_MODEL_URL": "https://api.modelarts-maas.com/openai/v1/chat/completions",
            "EGGHERO_INTENT_MODEL_KEY": "placeholder",
            "EGGHERO_INTENT_MODEL_NAME": "openpangu-2.0-flash",
        }):
            is_crisis, source = await check_crisis(
                "我要一杯珍珠奶茶半糖",
                client_factory=lambda: client_cls(transport=httpx.MockTransport(fail_if_called)),
            )
            self.assertFalse(is_crisis)
            self.assertEqual(source, "none")
            self.assertFalse(called)

            # Strict regex triggers immediately
            is_crisis2, source2 = await check_crisis("我现在想伤害自己")
            self.assertTrue(is_crisis2)
            self.assertEqual(source2, "regex")

            # Indirect distress candidate triggers model check
            is_crisis3, source3 = await check_crisis(
                "最近好累，真的好想消失",
                client_factory=lambda: client_cls(transport=httpx.MockTransport(
                    lambda _: httpx.Response(200, json={"choices": [{"message": {"content": '{"crisis": true}'}}]})
                )),
            )
            self.assertTrue(is_crisis3)
            self.assertEqual(source3, "model")

            # Model returns false for benign hyperbole
            is_crisis4, source4 = await check_crisis(
                "今天排队长得我快撑不下去了",
                client_factory=lambda: client_cls(transport=httpx.MockTransport(
                    lambda _: httpx.Response(200, json={"choices": [{"message": {"content": '{"crisis": false}'}}]})
                )),
            )
            self.assertFalse(is_crisis4)
            self.assertEqual(source4, "none")

    async def test_companion_cloud_direct_and_mock_fallback(self):
        client_cls = httpx.AsyncClient
        mock_adapter = MockAdapter()
        env = {
            "AGENTARTS_AGENT_URL": "https://example.test/runtimes/egghero-companion/invocations?endpoint=Latest",
            "AGENTARTS_AGENT_API_KEY": "secret-placeholder",
            "EGGHERO_DIALOGUE_MODEL_URL": "https://api.modelarts-maas.com/openai/v1/chat/completions",
            "EGGHERO_DIALOGUE_MODEL_KEY": "secret-maas",
            "EGGHERO_DIALOGUE_MODEL_NAME": "deepseek-v4.1-flash-1017",
        }
        with patch.dict(os.environ, env):
            # Tier 1: AgentArts Single Agent succeeds -> cloud + await_input
            events = [
                ev async for ev in stream_companion_turn(
                    session_id="sess1",
                    query="今天去买奶茶有点紧张",
                    continuing=False,
                    history=[],
                    mock_adapter=mock_adapter,
                    agent_client_factory=lambda: client_cls(transport=httpx.MockTransport(
                        lambda _: agent_sse("慢慢来，可以先给店员看提示卡。")
                    )),
                )
            ]
            self.assertEqual(events[-1], {"type": "await_input", "mode": "cloud"})
            self.assertIn("提示卡", "".join(e["text"] for e in events if e["type"] == "message_complete"))

            # Tier 1 fails (401) -> degrades to Tier 2 Direct MaaS
            events2 = [
                ev async for ev in stream_companion_turn(
                    session_id="sess2",
                    query="先聊到这里",
                    continuing=True,
                    history=[],
                    mock_adapter=mock_adapter,
                    agent_client_factory=lambda: client_cls(transport=httpx.MockTransport(lambda _: httpx.Response(401))),
                    direct_client_factory=lambda: client_cls(transport=httpx.MockTransport(
                        lambda _: httpx.Response(200, json={"choices": [{"message": {"content": "好的，今天先到这里，随时可以再找我。"}}]})
                    )),
                )
            ]
            self.assertEqual(events2[-1], {"type": "completed", "mode": "direct"})

            # Crisis guard intercepts immediately with 12356 support text
            events3 = [
                ev async for ev in stream_companion_turn(
                    session_id="sess3",
                    query="我现在想自杀",
                    continuing=False,
                    history=[],
                    mock_adapter=mock_adapter,
                )
            ]
            self.assertEqual(events3[-1]["type"], "completed")
            self.assertIn("12356", events3[0]["text"])
            self.assertEqual(events3[0]["text"], SUPPORT_MESSAGE)

        # Offline MockAdapter answers substantive ASD & sensory-overload questions concretely
        offline_events = [ev async for ev in mock_adapter.turn("在公共场所太吵感官过载怎么办？", continuing=False)]
        offline_text = "".join(e["text"] for e in offline_events if e["type"] == "message_complete")
        self.assertIn("感官过载", offline_text)
        self.assertIn("提示卡", offline_text)

    async def test_health_exposes_companion_and_safety_layers(self):
        with patch.dict(os.environ, {
            "AGENTARTS_AGENT_URL": "https://example.test/runtimes/egghero-companion/invocations?endpoint=Latest",
            "AGENTARTS_AGENT_API_KEY": "placeholder",
            "EGGHERO_INTENT_MODEL_URL": "https://api.modelarts-maas.com/openai/v1/chat/completions",
            "EGGHERO_INTENT_MODEL_KEY": "placeholder",
            "EGGHERO_INTENT_MODEL_NAME": "openpangu-2.0-flash",
        }):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                health = (await client.get("/api/health")).json()
                self.assertEqual(health["companion"]["agentarts_agent"], True)
                self.assertEqual(health["companion"]["active_mode"], "cloud")
                self.assertEqual(health["safety"]["model_assisted"], True)
                self.assertEqual(health["safety"]["regex"], True)
