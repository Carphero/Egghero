import base64
import json
import os
import unittest
from unittest.mock import patch

import httpx

from backend.app import app

# Minimal valid 1x1 transparent PNG
SAMPLE_PNG_BYTES = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01"
    b"\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)
SAMPLE_PNG_B64 = base64.b64encode(SAMPLE_PNG_BYTES).decode("ascii")
SAMPLE_DATA_URL = f"data:image/png;base64,{SAMPLE_PNG_B64}"


class SketchAnimateTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)

    async def test_mock_fallback_and_validation(self):
        with patch.dict(os.environ, {
            "EGGHERO_VISION_MODEL_URL": "",
            "EGGHERO_VISION_MODEL_KEY": "",
            "EGGHERO_VISION_MODEL_NAME": "",
        }):
            # Valid data URL returns deterministic warm mock persona
            res = await self.client.post("/api/sketch/animate", json={
                "image": SAMPLE_DATA_URL,
                "stroke_count": 4,
                "colors": ["#2D3F98", "#DE8542"],
            })
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertEqual(body["mode"], "mock")
            self.assertIn(body["motion"], ("bounce", "wiggle", "float", "wave"))
            self.assertTrue(body["name"])
            self.assertTrue(body["greeting"])
            self.assertTrue(body["mood"])

            # Invalid non-PNG rejected with 422
            bad = await self.client.post("/api/sketch/animate", json={
                "image": "data:image/jpeg;base64," + base64.b64encode(b"not-a-png-file-here").decode(),
            })
            self.assertEqual(bad.status_code, 422)

            # Corrupt base64 rejected with 422
            bad_b64 = await self.client.post("/api/sketch/animate", json={
                "image": "data:image/png;base64,!!!not-valid-base64!!!",
            })
            self.assertEqual(bad_b64.status_code, 422)

            # Health exposes sketch layer truthfully
            health = (await self.client.get("/api/health")).json()
            self.assertEqual(health["sketch"], {"vision_model": False, "active_mode": "mock"})

    async def test_vision_model_success_and_graceful_fallback(self):
        env = {
            "EGGHERO_VISION_MODEL_URL": "https://vision.example.test/v1/chat/completions",
            "EGGHERO_VISION_MODEL_KEY": "synthetic-vision-key",
            "EGGHERO_VISION_MODEL_NAME": "qwen-vl-test",
        }
        client_cls = httpx.AsyncClient

        # Vision success
        def ok_vision(request: httpx.Request) -> httpx.Response:
            payload = json.loads(request.content)
            self.assertEqual(payload["model"], "qwen-vl-test")
            self.assertEqual(request.headers["authorization"], "Bearer synthetic-vision-key")
            return httpx.Response(200, json={"choices": [{"message": {
                "content": '```json\n{"name":"蓝围巾小猫","greeting":"喵，我陪你慢慢去点奶茶！","motion":"wiggle","mood":"温柔"}\n```'
            }}]})

        with patch.dict(os.environ, env), patch(
            "backend.sketch.httpx.AsyncClient",
            side_effect=lambda **kwargs: client_cls(transport=httpx.MockTransport(ok_vision), **kwargs),
        ):
            res = await self.client.post("/api/sketch/animate", json={"image": SAMPLE_PNG_B64, "stroke_count": 3})
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json(), {
                "name": "蓝围巾小猫",
                "greeting": "喵，我陪你慢慢去点奶茶！",
                "motion": "wiggle",
                "mood": "温柔",
                "mode": "vision",
            })
            health = (await self.client.get("/api/health")).json()
            self.assertEqual(health["sketch"], {"vision_model": True, "active_mode": "vision"})

        # Vision upstream failure gracefully falls back to mock without crashing
        with patch.dict(os.environ, env), patch(
            "backend.sketch.httpx.AsyncClient",
            side_effect=lambda **kwargs: client_cls(transport=httpx.MockTransport(lambda _: httpx.Response(503)), **kwargs),
        ):
            res2 = await self.client.post("/api/sketch/animate", json={"image": SAMPLE_DATA_URL, "stroke_count": 2})
            self.assertEqual(res2.status_code, 200)
            self.assertEqual(res2.json()["mode"], "mock")
