"""Magic Sketchpad animation endpoint: OpenAI-compatible vision model with rich local fallback."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import logging
import os
from typing import Any, Callable, Literal

from fastapi import APIRouter, HTTPException
import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from backend.model_config import strip_code_fence

logger = logging.getLogger("uvicorn.error")

router = APIRouter(prefix="/api/sketch")

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
MAX_PNG_BYTES = 2 * 1024 * 1024  # 2 MB decoded limit
MAX_B64_CHARS = 3_000_000

Motion = Literal["bounce", "wiggle", "float", "wave"]
SketchMode = Literal["vision", "mock"]

VISION_SYSTEM_PROMPT = """你是「蛋蛋 EggHero」魔法画板的纸偶唤醒师，服务于需要温和、低压力陪伴的创作者。
仔细观察用户画在透明底画布上的手绘涂鸦，给这幅画赋予一个温柔、有生命力的纸偶角色身份。
请严格返回纯 JSON（不要 Markdown 代码块，不要多余字段）：
{
  "name": "2到8字的温暖可爱角色名（如：小蓝星猫、暖橘小云朵）",
  "greeting": "1到2句简短、温和、不评判的中文打招呼与陪伴鼓励（12到56字）",
  "motion": "bounce|wiggle|float|wave 中最贴合画面动态的一项",
  "mood": "1个简短情绪/气质词（如：好奇、温柔、轻快、安心）"
}
不要批评画技，不要做医疗诊断或说教。"""

MOCK_PERSONAS: tuple[dict[str, str], ...] = (
    {
        "name": "星光纸偶",
        "greeting": "你好呀！我从你的画纸上醒来啦，今天我会安静地陪在你旁边。",
        "motion": "bounce",
        "mood": "轻快",
    },
    {
        "name": "暖橘小云朵",
        "greeting": "慢慢来，不着急。你画的每一笔都很温柔，我可以陪你一起去练习。",
        "motion": "float",
        "mood": "安心",
    },
    {
        "name": "蜡笔小伙伴",
        "greeting": "哇，线条动起来啦！待会儿出门预演时，点一下我我就给你加油。",
        "motion": "wiggle",
        "mood": "好奇",
    },
    {
        "name": "靛蓝守护星",
        "greeting": "我在这里听着呢。想停下来歇一歇，或者再试一次，我都陪你。",
        "motion": "wave",
        "mood": "温柔",
    },
    {
        "name": "晴日小芽",
        "greeting": "谢谢你把我画出来！今天不用勉强自己，按你舒服的节奏来就好。",
        "motion": "bounce",
        "mood": "明亮",
    },
    {
        "name": "纸船漫游者",
        "greeting": "我们顺着暖暖的纸面慢慢漂吧，准备好时就一起出发去预演。",
        "motion": "float",
        "mood": "平静",
    },
)


class SketchAnimateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    image: str = Field(min_length=16, max_length=MAX_B64_CHARS)
    stroke_count: int = Field(default=1, ge=0, le=5000)
    colors: list[str] = Field(default_factory=list, max_length=16)


class VisionSketchOutput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=24)
    greeting: str = Field(min_length=4, max_length=120)
    motion: Motion
    mood: str = Field(min_length=1, max_length=16)


class SketchAnimateResponse(BaseModel):
    name: str
    greeting: str
    motion: Motion
    mood: str
    mode: SketchMode


def vision_config() -> tuple[str, str, str] | None:
    url = os.environ.get("EGGHERO_VISION_MODEL_URL", "").strip()
    key = os.environ.get("EGGHERO_VISION_MODEL_KEY", "").strip()
    model = os.environ.get("EGGHERO_VISION_MODEL_NAME", "").strip()
    if not (url and key and model):
        return None
    try:
        parsed = httpx.URL(url)
    except httpx.InvalidURL:
        return None
    if parsed.scheme != "https" or not parsed.host:
        return None
    return url, key, model


def vision_configured() -> bool:
    return vision_config() is not None


def _decode_png_base64(image_value: str) -> tuple[bytes, str]:
    raw = image_value.strip()
    if raw.startswith("data:"):
        header, sep, b64_part = raw.partition(",")
        if not sep or "image/png" not in header.lower() or ";base64" not in header.lower():
            raise HTTPException(422, "sketch_invalid_png")
        b64_clean = b64_part.strip()
    else:
        b64_clean = raw
    try:
        decoded = base64.b64decode(b64_clean, validate=True)
    except Exception:
        raise HTTPException(422, "sketch_invalid_base64") from None
    if len(decoded) > MAX_PNG_BYTES:
        raise HTTPException(413, "sketch_too_large")
    if len(decoded) < 24 or not decoded.startswith(PNG_MAGIC):
        raise HTTPException(422, "sketch_invalid_png")
    return decoded, f"data:image/png;base64,{b64_clean}"


def _mock_animate(png_bytes: bytes, stroke_count: int, colors: list[str]) -> SketchAnimateResponse:
    digest = hashlib.sha256(png_bytes).digest()
    idx = (digest[0] + stroke_count + len(colors)) % len(MOCK_PERSONAS)
    base = MOCK_PERSONAS[idx]
    motion: Motion = base["motion"]  # type: ignore[assignment]
    if stroke_count >= 12 and motion == "float":
        motion = "bounce"
    return SketchAnimateResponse(
        name=base["name"],
        greeting=base["greeting"],
        motion=motion,
        mood=base["mood"],
        mode="mock",
    )


async def _call_vision_model(
    data_url: str,
    *,
    client_factory: Callable[[], httpx.AsyncClient] | None = None,
) -> SketchAnimateResponse | None:
    cfg = vision_config()
    if cfg is None:
        return None
    url, key, model = cfg
    payload: dict[str, Any] = {
        "model": model,
        "messages": [
            {"role": "system", "content": VISION_SYSTEM_PROMPT},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "请温柔地识别这幅手绘涂鸦，并按要求的 JSON 格式唤醒这个纸偶小伙伴。"},
                    {"type": "image_url", "image_url": {"url": data_url}},
                ],
            },
        ],
        "temperature": 0.7,
        "max_tokens": 220,
    }
    try:
        async with asyncio.timeout(12), (client_factory or (lambda: httpx.AsyncClient(follow_redirects=False)))() as client:
            response = await client.post(
                url,
                headers={"Authorization": f"Bearer {key}"},
                json=payload,
            )
            response.raise_for_status()
            content = response.json()["choices"][0]["message"]["content"]
            if not isinstance(content, str) or not content.strip():
                return None
            parsed = VisionSketchOutput.model_validate_json(strip_code_fence(content))
            return SketchAnimateResponse(
                name=parsed.name,
                greeting=parsed.greeting,
                motion=parsed.motion,
                mood=parsed.mood,
                mode="vision",
            )
    except (TimeoutError, httpx.HTTPError, ValidationError, ValueError, KeyError, IndexError, TypeError) as err:
        logger.warning("Sketch vision model unavailable (%s); falling back to mock", type(err).__name__)
        return None


@router.post("/animate", response_model=SketchAnimateResponse)
async def animate_sketch(body: SketchAnimateRequest) -> SketchAnimateResponse:
    png_bytes, data_url = _decode_png_base64(body.image)
    if vision_configured():
        result = await _call_vision_model(data_url)
        if result is not None:
            return result
    return _mock_animate(png_bytes, body.stroke_count, body.colors)
