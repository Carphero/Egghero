"""Server-side client for the published AgentArts low-code invocation API."""

import asyncio
import json
import os
import re
from collections.abc import AsyncGenerator, AsyncIterator
from dataclasses import dataclass, field
from typing import Any, Literal
from urllib.parse import urlsplit
from uuid import uuid4

import httpx

Target = Literal["workflow", "agent", "rehearsal", "rehearsal_v2"]
Event = dict[str, Any]


class AgentArtsError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Runtime:
    target: Target
    url: str = field(repr=False)
    api_key: str = field(repr=False)

    @classmethod
    def from_env(cls, target: Target) -> "Runtime":
        prefix = f"AGENTARTS_{target.upper()}"
        variables = [f"{prefix}_URL", f"{prefix}_API_KEY"]
        missing = [name for name in variables if not os.environ.get(name, "").strip()]
        if missing:
            raise AgentArtsError("missing_config: " + ", ".join(missing))
        url, key = (os.environ[name].strip() for name in variables)
        try:
            parsed = urlsplit(url)
            valid_url = (
                parsed.scheme == "https" and bool(parsed.hostname)
                and parsed.username is None and parsed.password is None
                and (not parsed.query or bool(re.fullmatch(r"endpoint=[A-Za-z0-9_-]{1,64}", parsed.query)))
                and not parsed.fragment
                and bool(re.fullmatch(r"/runtimes/[A-Za-z0-9_-]{1,64}/invocations", parsed.path))
            )
        except ValueError:
            valid_url = False
        if not valid_url or not re.fullmatch(r"[!-~]+", key):
            raise AgentArtsError("invalid_runtime_config")
        return cls(target, url, key)


def error_code(payload: Event, http_status: int = 0) -> str:
    fields = [payload, payload.get("data")]
    values = [str(record.get(key) or "") for record in fields if isinstance(record, dict)
              for key in ("code", "error_code", "message", "error_msg", "error_message")]
    diagnostic = " ".join(values).lower()
    if any(token in diagnostic for token in (
        "agentarts.103004", "modelarts.81003", "100025",
        "failed to call model", "model call failed", "model request failed", "model request error",
    )):
        return "model_call_failed"
    if http_status in (401, 403) or "401" in values or "403" in values or "authorization failed" in diagnostic:
        return "runtime_auth_failed"
    if http_status == 429 or "429" in values:
        return "rate_limited"
    if 300 <= http_status < 400:
        return "unexpected_redirect"
    if 400 <= http_status < 500:
        return "upstream_request_rejected"
    return "upstream_failure"


def decode_event(data: str) -> Event:
    try:
        value = json.loads(data)
    except (ValueError, RecursionError):
        raise AgentArtsError("invalid_sse_json") from None
    if not isinstance(value, dict):
        raise AgentArtsError("invalid_sse_event")
    if not isinstance(value.get("event"), str):
        if value.get("code") or value.get("error_code"):
            raise AgentArtsError(error_code(value))
        raise AgentArtsError("invalid_sse_event")
    return value


async def parse_sse(lines: AsyncIterator[str]) -> AsyncIterator[Event]:
    data: list[str] = []
    length = 0
    async for line in lines:
        if not line:
            if data:
                yield decode_event("\n".join(data))
                data.clear()
                length = 0
            continue
        field_name, separator, value = line.partition(":")
        if separator and field_name == "data":
            value = value.removeprefix(" ")
            length += len(value) + 1
            if length > 262144:
                raise AgentArtsError("sse_event_too_large")
            data.append(value)
    # Some gateway streams close directly after their last data line.
    if data:
        yield decode_event("\n".join(data))


class AgentArtsClient:
    def __init__(self, runtime: Runtime, client: httpx.AsyncClient):
        self.runtime = runtime
        self.client = client

    async def invoke(self, session_id: str, inputs: Event) -> AsyncGenerator[Event, None]:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", session_id):
            raise AgentArtsError("invalid_session_id")
        if self.runtime.target == "agent":
            if set(inputs) != {"query"} or not isinstance(inputs.get("query"), str):
                raise AgentArtsError("invalid_agent_inputs")
            body = inputs
        else:
            body = {"inputs": inputs}
        headers = {
            "Authorization": f"Bearer {self.runtime.api_key}",
            "x-hw-agentarts-session-id": session_id,
            "X-Request-Id": uuid4().hex,
            "X-Invoke-Mode": "published",
            "Accept": "text/event-stream",
        }
        try:
            async with asyncio.timeout(150):
                async with self.client.stream(
                    "POST", self.runtime.url, json=body, headers=headers,
                    follow_redirects=False, timeout=httpx.Timeout(45, connect=10),
                ) as response:
                    content_type = response.headers.get("content-type", "").split(";")[0].strip().lower()
                    if response.status_code != 200 or content_type != "text/event-stream":
                        details: Event = {}
                        if content_type == "application/json":
                            data = bytearray()
                            async for chunk in response.aiter_bytes(chunk_size=8192):
                                data.extend(chunk)
                                if len(data) > 65536:
                                    break
                            if len(data) <= 65536:
                                try:
                                    value = json.loads(data)
                                    if isinstance(value, dict):
                                        details = value
                                except (ValueError, RecursionError):
                                    pass
                        code = error_code(details, response.status_code)
                        if response.status_code == 200 and not details:
                            code = "unexpected_content_type"
                        raise AgentArtsError(code)
                    async for event in parse_sse(response.aiter_lines()):
                        if event["event"] in {"error", "exception"}:
                            raise AgentArtsError(error_code(event))
                        yield event
        except (httpx.TimeoutException, TimeoutError):
            raise AgentArtsError("upstream_timeout") from None
        except httpx.HTTPError:
            raise AgentArtsError("upstream_connection_failed") from None

