"""Local diary, mood and practice records scoped to the existing guest cookie."""

import base64
import binascii
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Cookie, HTTPException, Request, Response
from pydantic import BaseModel, Field, ValidationError

from backend.practice_records import COOKIE, connect, owner_for

router = APIRouter(prefix="/api/records")
Kind = Literal["diary", "tree", "reality"]
MAX_PHOTO = 1_500_000
MAX_REQUEST = 2_040_000
PRIVATE_HEADERS = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
PUBLIC_COLUMNS = "id, title, text, mood, intent, photo IS NOT NULL AS has_photo, created, updated"


class EntryInput(BaseModel):
    title: str = Field(max_length=60)
    text: str = Field(max_length=2000)
    mood: str = Field(default="", max_length=24)
    intent: Literal["", "record", "listen", "advice"] = ""
    photo: str | None = None
    remove_photo: bool = False


async def read_entry(request: Request, kind: Kind) -> tuple[EntryInput, bytes | None]:
    content = bytearray()
    async for chunk in request.stream():
        if len(content) + len(chunk) > MAX_REQUEST:
            raise HTTPException(413, "record_too_large")
        content.extend(chunk)
    try:
        entry = EntryInput.model_validate_json(content)
        photo = base64.b64decode(entry.photo, validate=True) if entry.photo is not None else None
    except (ValidationError, binascii.Error, ValueError):
        raise HTTPException(422, "invalid_record") from None
    entry.title = entry.title.strip()
    entry.text = entry.text.strip()
    if not entry.title or (kind != "reality" and not entry.text):
        raise HTTPException(422, "invalid_record")
    if kind == "tree" and (not entry.mood or not entry.intent or photo is not None):
        raise HTTPException(422, "invalid_tree_record")
    if photo is not None and (len(photo) > MAX_PHOTO or not photo.startswith(b"\xff\xd8\xff") or not photo.endswith(b"\xff\xd9")):
        raise HTTPException(422, "invalid_photo")
    return entry, photo


def result(row: sqlite3.Row) -> dict:
    return {**dict(row), "has_photo": bool(row["has_photo"])}


@router.get("/{kind}")
def list_entries(kind: Kind, response: Response, guest: str | None = Cookie(default=None, alias=COOKIE)) -> list[dict]:
    response.headers.update(PRIVATE_HEADERS)
    if not guest:
        return []
    with closing(connect()) as db:
        rows = db.execute(
            f"SELECT {PUBLIC_COLUMNS} FROM entries WHERE owner = ? AND kind = ? ORDER BY created DESC, id",
            (guest, kind),
        )
        return [result(row) for row in rows]


@router.post("/{kind}", status_code=201)
async def create_entry(kind: Kind, request: Request, response: Response, guest: str | None = Cookie(default=None, alias=COOKIE)) -> dict:
    entry, photo = await read_entry(request, kind)
    owner = owner_for(response, guest)
    now = datetime.now(timezone.utc).isoformat()
    response.headers.update(PRIVATE_HEADERS)
    with closing(connect()) as db, db:
        row = db.execute(
            "INSERT INTO entries (id, owner, kind, title, text, mood, intent, photo, created, updated) "
            f"VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING {PUBLIC_COLUMNS}",
            (uuid4().hex, owner, kind, entry.title, entry.text, entry.mood, entry.intent, photo, now, now),
        ).fetchone()
        return result(row)


@router.patch("/{kind}/{entry_id}")
async def update_entry(kind: Kind, entry_id: UUID, request: Request, response: Response, guest: str | None = Cookie(default=None, alias=COOKIE)) -> dict:
    entry, photo = await read_entry(request, kind)
    response.headers.update(PRIVATE_HEADERS)
    with closing(connect()) as db, db:
        row = db.execute(
            "UPDATE entries SET title = ?, text = ?, mood = ?, intent = ?, "
            "photo = CASE WHEN ? IS NOT NULL THEN ? WHEN ? THEN NULL ELSE photo END, updated = ? "
            f"WHERE id = ? AND owner = ? AND kind = ? RETURNING {PUBLIC_COLUMNS}",
            (entry.title, entry.text, entry.mood, entry.intent, photo, photo, entry.remove_photo,
             datetime.now(timezone.utc).isoformat(), entry_id.hex, guest, kind),
        ).fetchone()
        if row is None:
            raise HTTPException(404, "record_missing")
        return result(row)


@router.get("/{kind}/{entry_id}/photo")
def entry_photo(kind: Kind, entry_id: UUID, guest: str | None = Cookie(default=None, alias=COOKIE)) -> Response:
    with closing(connect()) as db:
        row = db.execute("SELECT photo FROM entries WHERE id = ? AND owner = ? AND kind = ?", (entry_id.hex, guest, kind)).fetchone()
    if row is None or row["photo"] is None:
        raise HTTPException(404, "photo_missing")
    return Response(row["photo"], media_type="image/jpeg", headers=PRIVATE_HEADERS)


@router.delete("/{kind}/{entry_id}", status_code=204)
def delete_entry(kind: Kind, entry_id: UUID, guest: str | None = Cookie(default=None, alias=COOKIE)) -> Response:
    with closing(connect()) as db, db:
        if not db.execute("DELETE FROM entries WHERE id = ? AND owner = ? AND kind = ?", (entry_id.hex, guest, kind)).rowcount:
            raise HTTPException(404, "record_missing")
    return Response(status_code=204, headers=PRIVATE_HEADERS)
