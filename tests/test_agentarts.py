import io
import json
import unittest
from collections.abc import AsyncIterator
from contextlib import redirect_stdout

import httpx

from backend.adapter import AgentArtsAdapter
from backend.agentarts import AgentArtsClient, Event, Runtime
from backend.app import app
from backend.smoke import Scenario, verify


def sse(*events: Event) -> bytes:
    return "".join(
        f"data: {json.dumps(event, ensure_ascii=False)}\r\n\r\n" for event in events
    ).encode()


class SplitBody(httpx.AsyncByteStream):
    def __init__(self, body: bytes):
        self.body = body

    async def __aiter__(self) -> AsyncIterator[bytes]:
        for byte in self.body:
            yield bytes([byte])


def stream(data: bytes) -> httpx.Response:
    return httpx.Response(200, headers={"content-type": "text/event-stream"}, stream=SplitBody(data))


def qa(text: str) -> Event:
    return {"event": "message", "data": {"node_type": "QA", "node_id": "qa", "text": text}}


def node(name: str, status: str, execution_id: str = "nested-run") -> Event:
    return {"event": name, "data": {
        "node_id": "qa", "node_type": "QA", "parent_node_id": "nested", "execution_id": execution_id,
        "status": {"desc": status},
    }}


COMPLETE = {"event": "workflow_finished", "data": {"status": {"desc": "succeeded"}}}
END = {"event": "end"}
WORKFLOW = Runtime("workflow", "https://example.invalid/runtimes/example/invocations", "fake-key")


class AdapterTests(unittest.IsolatedAsyncioTestCase):
    async def test_workflow_wait_utf8_and_internal_events(self):
        def response(request: httpx.Request) -> httpx.Response:
            self.assertEqual(request.headers["authorization"], "Bearer fake-key")
            self.assertEqual(request.headers["x-hw-agentarts-session-id"], "session_1")
            self.assertEqual(request.headers["x-invoke-mode"], "published")
            self.assertEqual(json.loads(request.content), {"inputs": {"scene": "点单"}})
            return stream(
                b": keepalive\r\n\r\n"
                + sse({"event": "workflow_node_message", "data": {"inputs": {"prompt": "private"}}})
                + sse({"event": "message", "data": {"node_type": "LLM", "text": "private"}})
                + sse(qa("你好"), qa("！"))
                + sse({"event": "message", "data": {
                    "node_type": "QA", "node_id": "qa", "summary": "你好！", "is_finished": True,
                }})
                + sse(node("node_wait", "waiting")).rstrip()
            )

        async with httpx.AsyncClient(transport=httpx.MockTransport(response)) as client:
            adapter = AgentArtsAdapter(AgentArtsClient(WORKFLOW, client))
            events = [event async for event in adapter.turn("session_1", {"scene": "点单"})]
        self.assertEqual([event["type"] for event in events],
                         ["message_delta", "message_delta", "message_complete", "await_input"])
        self.assertEqual([event["text"] for event in events if event["type"] == "message_complete"], ["你好！"])
        self.assertNotIn("private", str(events))

    async def test_agent_multiline_summary_and_end(self):
        runtime = Runtime("agent", WORKFLOW.url, WORKFLOW.api_key)

        def response(request: httpx.Request) -> httpx.Response:
            self.assertEqual(json.loads(request.content), {"query": "你好"})
            return stream(
                b'data: {"event":"message",\r\ndata: "content":"hello","reasoning_content":"private"}\r\n\r\n'
                + sse({"event": "summary_response", "content": "hello"}, END)
            )

        async with httpx.AsyncClient(transport=httpx.MockTransport(response)) as client:
            adapter = AgentArtsAdapter(AgentArtsClient(runtime, client))
            events = [event async for event in adapter.turn("session_1", {"query": "你好"})]
        self.assertEqual([event["type"] for event in events], ["message_delta", "message_complete", "completed"])
        self.assertNotIn("private", str(events))

    async def test_workflow_wait_finished_followed_by_end_is_waiting(self):
        waiting = {"event": "workflow_finished", "data": {"status": {"code": 1, "desc": "waiting"}}}
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _: stream(sse(waiting, END)))) as client:
            adapter = AgentArtsAdapter(AgentArtsClient(WORKFLOW, client))
            events = [event async for event in adapter.turn("s", {"query": "sample"})]
        self.assertEqual(events, [{"type": "await_input"}])

    async def test_error_categories_and_redaction(self):
        def timeout(request: httpx.Request) -> httpx.Response:
            raise httpx.ReadTimeout("private", request=request)

        cases = [
            ("runtime_auth_failed", lambda _: httpx.Response(200, json={"code": 401, "message": "private"})),
            ("runtime_auth_failed", lambda _: httpx.Response(403, text="private")),
            ("model_call_failed", lambda _: stream(sse({"event": "error", "data": {
                "error_code": "AgentArts.103004", "message": "private",
            }}))),
            ("unexpected_redirect", lambda _: httpx.Response(302, headers={"location": "https://else.invalid"})),
            ("rate_limited", lambda _: httpx.Response(429)),
            ("invalid_sse_json", lambda _: stream(b"data: private\n\n")),
            ("incomplete_stream", lambda _: stream(sse(COMPLETE))),
            ("incomplete_stream", lambda _: stream(sse(END))),
            ("unexpected_content_type", lambda _: httpx.Response(200, text="private")),
            ("upstream_timeout", timeout),
        ]
        for code, handler in cases:
            with self.subTest(code=code):
                async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                    adapter = AgentArtsAdapter(AgentArtsClient(WORKFLOW, client))
                    events = [event async for event in adapter.turn("s", {"query": "sample"})]
                self.assertEqual(events, [{"type": "error", "code": code}])

    async def test_smoke_requires_same_execution_and_nested_node(self):
        scenario = Scenario.model_validate({"steps": [
            {"inputs": {"query": "start"}, "outcome": "await_input", "expected_text": "准备",
             "wait": {"id": "qa", "parent_id": "nested"},
             "expected_node_input": {"id": "nested", "key": "query", "value": "已确认的情境"}},
            {"inputs": {"query": "answer"}, "outcome": "completed", "expected_text": "继续"},
        ]})
        for resumed_execution in ["nested-run", "different-run"]:
            with self.subTest(execution=resumed_execution):
                sessions: list[str] = []
                request_ids: list[str] = []

                def response(request: httpx.Request) -> httpx.Response:
                    sessions.append(request.headers["x-hw-agentarts-session-id"])
                    request_ids.append(request.headers["x-request-id"])
                    if len(sessions) == 1:
                        start = {"event": "node_started", "data": {
                            "node_id": "nested", "inputs": {"query": "已确认的情境"},
                        }}
                        return stream(sse(start, qa("准备"), node("node_wait", "waiting")))
                    self.assertEqual(json.loads(request.content), {"inputs": {"query": "answer"}})
                    return stream(sse(node("node_finished", "succeeded", resumed_execution),
                                      qa("继续"), COMPLETE, END))

                with redirect_stdout(io.StringIO()) as output:
                    async with httpx.AsyncClient(transport=httpx.MockTransport(response)) as client:
                        result = await verify(WORKFLOW, scenario, client)
                self.assertEqual(result, resumed_execution == "nested-run")
                self.assertEqual(len(set(sessions)), 1)
                self.assertEqual(len(set(request_ids)), 2)
                self.assertNotIn("nested-run", output.getvalue())


class MockApiTests(unittest.IsolatedAsyncioTestCase):
    async def test_session_ownership_timeout_wait_resume_and_complete(self):
        transport = httpx.ASGITransport(app=app)
        async with (
            httpx.AsyncClient(transport=transport, base_url="http://test") as owner,
            httpx.AsyncClient(transport=transport, base_url="http://test") as visitor,
        ):
            health = (await owner.get("/api/health")).json()
            self.assertEqual(health["mode"], "mock")
            self.assertIn("rehearsal", health)
            self.assertIn("speech", health)
            session = (await owner.post("/api/sessions")).json()
            self.assertEqual(session["mode"], "mock")
            route = f"/api/sessions/{session['id']}/turns"
            self.assertEqual((await visitor.post(route, json={"query": "别人的对话"})).status_code, 404)
            self.assertEqual((await owner.post(route, json={"query": " "})).status_code, 422)
            for query, expected, reply in [
                ("/mock-timeout", "error", None),
                ("今天我买奶茶的时候不太顺心", "await_input", "不想细说也可以"),
                ("/mock-timeout", "error", None),
                ("店员没听清我说的话", "await_input", "你可以接着说，也可以换个话题"),
                ("我想练习怎么开口", "await_input", "开场白"),
                ("先聊到这里", "completed", "今天就聊到这里"),
            ]:
                response = await owner.post(route, json={"query": query})
                events = [json.loads(line) for line in response.text.splitlines()]
                self.assertTrue(all(event["mode"] == "mock" for event in events))
                self.assertEqual(events[-1]["type"], expected)
                if reply:
                    text = "".join(event["text"] for event in events if event["type"] == "message_delta")
                    self.assertIn(reply, text)
                    if "练习" not in query:
                        self.assertNotIn("开场白", text)
            self.assertEqual((await owner.post(route, json={"query": "再发"})).status_code, 409)
