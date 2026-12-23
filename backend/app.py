"""Local FastAPI endpoint for the frontend Mock slice."""

import json
import os
from collections.abc import AsyncIterator
from contextlib import aclosing
from dataclasses import dataclass
from time import monotonic
from typing import Any
from uuid import UUID, uuid4

from fastapi import Cookie, FastAPI, HTTPException, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator

from backend import companion, rehearsal_intent, rehearsal_roleplay, rehearsal_safety, sketch
from backend.mock import MockAdapter
from backend.model_config import autoload_dotenv_unless_testing, resolve_model
from backend.practice_records import router as practice_records
from backend.personal_records import router as personal_records
from backend.rehearsal import router as rehearsal
from backend.rehearsal_speech import Sis

autoload_dotenv_unless_testing()
app = FastAPI()
app.include_router(practice_records)
app.include_router(personal_records)
app.include_router(rehearsal)
app.include_router(sketch.router)
adapter = MockAdapter()


@dataclass
class Session:
    owner: str
    touched: float
    waiting: bool = False
    busy: bool = False
    completed: bool = False
    history: list[dict[str, str]] | None = None

    def __post_init__(self) -> None:
        if self.history is None:
            self.history = []


sessions: dict[UUID, Session] = {}
GUEST_COOKIE = "egghero_mock_guest"


class TurnInput(BaseModel):
    query: str = Field(min_length=1, max_length=2000)

    @field_validator("query")
    @classmethod
    def strip_query(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("empty_query")
        return value.strip()


@app.get("/api/health")
def health() -> dict[str, Any]:
    agentarts_v2 = rehearsal_roleplay.agentarts_configured()
    dialogue_model = rehearsal_roleplay.direct_dialogue_configured()
    intent_model = rehearsal_intent.configured()
    review_model = resolve_model("review", fallback_to_default=False) is not None
    rehearsal_active = "cloud" if agentarts_v2 else "direct" if dialogue_model else "local"
    companion_agent = companion.agentarts_agent_configured()
    companion_active = companion.active_mode()
    sis_ready = Sis.configured() is not None
    safety_model = rehearsal_safety.model_configured()
    vision_ready = sketch.vision_configured()
    return {
        "mode": companion_active,
        "rehearsal": {
            "agentarts_v2": agentarts_v2,
            "dialogue_model": dialogue_model,
            "intent_model": intent_model,
            "review_model": review_model,
            "active_mode": rehearsal_active,
        },
        "companion": {
            "agentarts_agent": companion_agent,
            "direct_model": dialogue_model,
            "active_mode": companion_active,
        },
        "sketch": {
            "vision_model": vision_ready,
            "active_mode": "vision" if vision_ready else "mock",
        },
        "safety": {
            "regex": True,
            "model_assisted": safety_model,
        },
        "speech": {
            "sis": sis_ready,
            "active_mode": "sis" if sis_ready else "browser",
        },
    }


@app.post("/api/sessions", status_code=201)
async def create_session(
    response: Response, guest: str | None = Cookie(default=None, alias=GUEST_COOKIE),
) -> dict[str, str]:
    now = monotonic()
    for key, session in list(sessions.items()):
        if not session.busy and now - session.touched > 3600:
            del sessions[key]
    if len(sessions) >= 256:
        raise HTTPException(503, "mock_session_capacity")
    owner = next((session.owner for session in sessions.values() if session.owner == guest), None)
    if owner is None:
        owner = uuid4().hex
        response.set_cookie(GUEST_COOKIE, owner, httponly=True, samesite="strict", max_age=3600)
    session_id = uuid4()
    sessions[session_id] = Session(owner, now)
    return {"id": str(session_id), "mode": companion.active_mode()}


@app.post("/api/sessions/{session_id}/turns")
async def send_turn(
    session_id: UUID, body: TurnInput,
    guest: str | None = Cookie(default=None, alias=GUEST_COOKIE),
) -> StreamingResponse:
    session = sessions.get(session_id)
    if not session or session.owner != guest or monotonic() - session.touched > 3600:
        raise HTTPException(404, "mock_session_missing")
    if session.busy or session.completed:
        raise HTTPException(409, "mock_turn_unavailable")
    session.busy = True

    async def stream() -> AsyncIterator[str]:
        reply_parts: list[str] = []
        try:
            async with aclosing(companion.stream_companion_turn(
                session_id=session_id.hex,
                query=body.query,
                continuing=session.waiting,
                history=session.history or [],
                mock_adapter=adapter,
            )) as events:
                async for event in events:
                    if event["type"] == "message_complete" and isinstance(event.get("text"), str):
                        reply_parts.append(event["text"])
                    if event["type"] in {"await_input", "completed"}:
                        session.waiting = event["type"] == "await_input"
                        session.completed = event["type"] == "completed"
                    yield json.dumps(event, ensure_ascii=False) + "\n"
            if reply_parts and session.history is not None:
                session.history.append({"role": "user", "content": body.query[:500]})
                session.history.append({"role": "assistant", "content": "".join(reply_parts)[:500]})
                if len(session.history) > 20:
                    del session.history[:-20]
        finally:
            session.touched = monotonic()
            session.busy = False

    return StreamingResponse(stream(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store"})
