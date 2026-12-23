"""Guest-owned storage for explicitly saved practice artifacts."""

import os
import sqlite3
import struct
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import APIRouter, Cookie, HTTPException, Request, Response
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/practice")
DATABASE = Path(os.environ.get("EGGHERO_DATABASE", Path(__file__).resolve().parent.parent / ".local" / "practice.sqlite3"))
COOKIE = "egghero_practice_guest"
PNG = b"\x89PNG\r\n\x1a\n"
MAX_IMAGE_BYTES = 1_500_000


def connect() -> sqlite3.Connection:
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATABASE, timeout=3)
    connection.row_factory = sqlite3.Row
    connection.executescript("""
        CREATE TABLE IF NOT EXISTS cards (
            id TEXT PRIMARY KEY, owner TEXT NOT NULL, run TEXT NOT NULL,
            scene TEXT NOT NULL, created TEXT NOT NULL, png BLOB NOT NULL,
            UNIQUE(owner, run)
        );
        CREATE TABLE IF NOT EXISTS plans (
            owner TEXT PRIMARY KEY, scene TEXT NOT NULL, goal TEXT NOT NULL, tip TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS entries (
            id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
            text TEXT NOT NULL, mood TEXT NOT NULL, intent TEXT NOT NULL,
            photo BLOB, created TEXT NOT NULL, updated TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS entries_owner_kind ON entries(owner, kind, created DESC);
    """)
    return connection


def owner_for(response: Response, guest: str | None) -> str:
    if guest:
        try:
            return UUID(hex=guest).hex
        except ValueError:
            pass
    owner = uuid4().hex
    response.set_cookie(COOKIE, owner, httponly=True, samesite="strict", max_age=31_536_000)
    return owner


class Plan(BaseModel):
    scene: str = Field(min_length=1, max_length=60)
    goal: str = Field(min_length=1, max_length=280)
    tip: str = Field(min_length=1, max_length=600)


@router.get("/plan")
def get_plan(guest: str | None = Cookie(default=None, alias=COOKIE)) -> dict[str, str] | None:
    if not guest:
        return None
    with closing(connect()) as db:
        row = db.execute("SELECT scene, goal, tip FROM plans WHERE owner = ?", (guest,)).fetchone()
        return dict(row) if row else None


@router.put("/plan")
def save_plan(plan: Plan, response: Response, guest: str | None = Cookie(default=None, alias=COOKIE)) -> Plan:
    owner = owner_for(response, guest)
    with closing(connect()) as db, db:
        db.execute(
            "INSERT INTO plans VALUES (?, ?, ?, ?) ON CONFLICT(owner) DO UPDATE "
            "SET scene = excluded.scene, goal = excluded.goal, tip = excluded.tip",
            (owner, plan.scene, plan.goal, plan.tip),
        )
    return plan


@router.delete("/plan")
def delete_plan(guest: str | None = Cookie(default=None, alias=COOKIE)) -> dict[str, bool]:
    if guest:
        with closing(connect()) as db, db:
            db.execute("DELETE FROM plans WHERE owner = ?", (guest,))
    return {"deleted": True}


@router.get("/cards")
def cards(guest: str | None = Cookie(default=None, alias=COOKIE)) -> list[dict[str, str]]:
    if not guest:
        return []
    with closing(connect()) as db:
        return [dict(row) for row in db.execute(
            "SELECT id, scene, created FROM cards WHERE owner = ? ORDER BY created DESC", (guest,),
        )]


@router.put("/cards/{run}")
async def save_card(
    run: UUID, scene: str, request: Request, response: Response,
    guest: str | None = Cookie(default=None, alias=COOKIE),
) -> dict[str, str]:
    if not scene.strip() or len(scene) > 60:
        raise HTTPException(422, "invalid_scene")
    png = bytearray()
    async for chunk in request.stream():
        if len(png) + len(chunk) > MAX_IMAGE_BYTES:
            raise HTTPException(413, "image_too_large")
        png.extend(chunk)
    if request.headers.get("content-type") != "image/png" or len(png) < 45 or png[:16] != PNG + b"\0\0\0\rIHDR":
        raise HTTPException(422, "invalid_png")
    if struct.unpack(">II", png[16:24]) not in {(720, 520), (720, 860)} or png[-12:] != b"\0\0\0\0IEND\xaeB\x60\x82":
        raise HTTPException(422, "invalid_card_image")
    owner = owner_for(response, guest)
    with closing(connect()) as db, db:
        db.execute(
            "INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(owner, run) DO NOTHING",
            (uuid4().hex, owner, run.hex, scene, datetime.now(timezone.utc).isoformat(), bytes(png)),
        )
        row = db.execute(
            "SELECT id, scene, created FROM cards WHERE owner = ? AND run = ?", (owner, run.hex),
        ).fetchone()
    return dict(row)


@router.get("/cards/{card}/image")
def card_image(card: UUID, guest: str | None = Cookie(default=None, alias=COOKIE)) -> Response:
    with closing(connect()) as db:
        row = db.execute("SELECT png FROM cards WHERE id = ? AND owner = ?", (card.hex, guest)).fetchone()
    if row is None:
        raise HTTPException(404, "card_missing")
    return Response(row["png"], media_type="image/png", headers={
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    })


class CardTitle(BaseModel):
    scene: str = Field(min_length=1, max_length=60, pattern=r"\S")


@router.patch("/cards/{card}")
def rename_card(card: UUID, title: CardTitle, guest: str | None = Cookie(default=None, alias=COOKIE)) -> dict[str, str]:
    with closing(connect()) as db, db:
        row = db.execute(
            "UPDATE cards SET scene = ? WHERE id = ? AND owner = ? RETURNING id, scene, created",
            (title.scene.strip(), card.hex, guest),
        ).fetchone()
        if row is None:
            raise HTTPException(404, "card_missing")
        return dict(row)


@router.delete("/cards/{card}", status_code=204)
def delete_card(card: UUID, guest: str | None = Cookie(default=None, alias=COOKIE)) -> Response:
    with closing(connect()) as db, db:
        if not db.execute("DELETE FROM cards WHERE id = ? AND owner = ?", (card.hex, guest)).rowcount:
            raise HTTPException(404, "card_missing")
    return Response(status_code=204)
