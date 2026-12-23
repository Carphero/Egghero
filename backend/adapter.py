"""Map provider events to the application stream without exposing node traces."""

from collections.abc import AsyncIterator
from contextlib import aclosing
from typing import Literal, TypedDict

from backend.agentarts import AgentArtsClient, AgentArtsError, Event, Target, error_code


class MessageEvent(TypedDict):
    type: Literal["message_delta", "message_complete"]
    messageId: str
    text: str


class StateEvent(TypedDict):
    type: Literal["await_input", "completed"]


class ErrorEvent(TypedDict):
    type: Literal["error"]
    code: str


PublicEvent = MessageEvent | StateEvent | ErrorEvent


async def public_events(source: AsyncIterator[Event], target: Target) -> AsyncIterator[PublicEvent]:
    active: dict[tuple[str, str, str], str] = {}
    message_ids: dict[tuple[str, str, str], str] = {}
    finished: set[tuple[str, str, str]] = set()
    emitted: set[str] = set()
    status: Literal["await_input", "completed"] | None = None
    final_text: str | None = None
    ended = False
    try:
        async for event in source:
            name = event["event"]
            data = event.get("data")
            data = data if isinstance(data, dict) else {}
            if name in {"error", "exception"}:
                raise AgentArtsError(error_code(event))
            if name == "end":
                ended = True
                break
            if name == "node_wait":
                status = "await_input"
            if name == "workflow_finished":
                descriptor = data.get("status")
                outcome = descriptor.get("desc") if isinstance(descriptor, dict) else None
                if data.get("error_code") or data.get("error_message") or outcome == "failed":
                    raise AgentArtsError(error_code(event))
                if outcome == "waiting":
                    status = "await_input"
                if outcome == "succeeded" and status != "await_input":
                    status = "completed"
                    outputs = data.get("outputs")
                    if isinstance(outputs, dict) and isinstance(outputs.get("responseContent"), str):
                        final_text = outputs["responseContent"]
            if target == "agent" and name == "summary_response":
                status = "completed"
                summary = event.get("content")
                final_text = summary if isinstance(summary, str) else None
            if name != "message":
                continue
            if target != "agent" and data.get("node_type") not in {"Message", "QA", "Questioner", "Input"}:
                continue
            key = ("", "", "") if target == "agent" else (
                str(data.get("workflow_id", "")), str(data.get("node_id", "")), str(data.get("index", "")),
            )
            if key in finished:
                continue
            message_id = message_ids.setdefault(key, str(len(message_ids) + 1))
            is_finished = data.get("is_finished") is True
            text = event.get("content") if target == "agent" else data.get("text")
            if is_finished:
                summary = data.get("summary")
                previous = active.pop(key, "")
                if not previous and isinstance(summary, str) and summary:
                    yield {"type": "message_delta", "messageId": message_id, "text": summary}
                    previous = summary
                if previous:
                    emitted.add(previous)
                    yield {"type": "message_complete", "messageId": message_id, "text": previous}
                finished.add(key)
            elif isinstance(text, str) and text:
                active[key] = active.get(key, "") + text
                yield {"type": "message_delta", "messageId": message_id, "text": text}
        if status is None or (status == "completed" and not ended):
            raise AgentArtsError("incomplete_stream")
        for key, text in active.items():
            emitted.add(text)
            yield {"type": "message_complete", "messageId": message_ids[key], "text": text}
        if final_text and final_text not in emitted:
            # Agent summaries aggregate existing deltas. Workflow final output can be a separate answer.
            if target != "agent" or not emitted:
                yield {"type": "message_delta", "messageId": "final", "text": final_text}
                yield {"type": "message_complete", "messageId": "final", "text": final_text}
        yield {"type": status}
    except AgentArtsError as error:
        yield {"type": "error", "code": error.code}


class AgentArtsAdapter:
    def __init__(self, client: AgentArtsClient):
        self.client = client

    async def turn(self, session_id: str, inputs: Event) -> AsyncIterator[PublicEvent]:
        async with aclosing(self.client.invoke(session_id, inputs)) as source:
            async for event in public_events(source, self.client.runtime.target):
                yield event

