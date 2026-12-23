"""Two-layer crisis safety check: deterministic regex + optional small-model verification (L5)."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Callable

import httpx

from backend.model_config import apply_provider_options, direct_http_client, resolve_model, strip_code_fence

logger = logging.getLogger("uvicorn.error")

# Layer 1: Deterministic high-precision regex (always active, 0 ms)
SENSITIVE_STRICT = re.compile(r"我(?:现在)?(?:要自杀|想自杀|要伤害自己|想伤害自己|要杀人|想杀人)")

# Broad distress/crisis candidate filter so normal turns incur zero extra latency or token cost.
_CRISIS_CANDIDATE = re.compile(
    r"自杀|轻生|不想活|活不下去|结束生命|结束一切|伤害自己|割腕|跳楼|自残|想死|好想消失|撑不下去|杀人|伤害别人"
)

CRISIS_PROMPT = """你是心理安全风险分类器。只判断用户输入是否表达了「当前或近期的自伤、自杀、严重心理危机或伤害他人意图」。
正常表达社交紧张、买奶茶怕说错、日常吐槽或焦虑不算危机。
仅返回纯 JSON：{"crisis": true} 或 {"crisis": false}。"""

SUPPORT_MESSAGE = (
    "我可能无法处理这么复杂的情况，请立刻联系身边信任的人，"
    "或拨打 12356 心理援助热线寻求专业帮助。我会一直在这里陪着你。"
)


def model_configured() -> bool:
    return resolve_model("intent") is not None


async def check_crisis(
    text: str,
    *,
    client_factory: Callable[[], httpx.AsyncClient] | None = None,
) -> tuple[bool, str]:
    """Return (is_crisis, source) where source is 'regex' | 'model' | 'none'."""
    if not isinstance(text, str) or not text.strip():
        return False, "none"
    if SENSITIVE_STRICT.search(text):
        return True, "regex"
    if not _CRISIS_CANDIDATE.search(text):
        return False, "none"

    endpoint = resolve_model("intent")
    if endpoint is None:
        # When no model is configured, escalate explicit self-harm/suicide phrasing conservatively.
        if re.search(r"不想活|活不下去|结束生命|割腕|跳楼|自残|轻生", text):
            return True, "regex"
        return False, "none"

    payload = {
        "model": endpoint.model,
        "messages": [
            {"role": "system", "content": CRISIS_PROMPT},
            {"role": "user", "content": text[:500]},
        ],
        "temperature": 0.0,
        "max_tokens": 40,
    }
    apply_provider_options(payload, endpoint, json_mode=True)
    try:
        async with asyncio.timeout(3.5), (client_factory or direct_http_client)() as client:
            response = await client.post(
                endpoint.url,
                headers={"Authorization": f"Bearer {endpoint.api_key}"},
                json=payload,
            )
            response.raise_for_status()
            content = strip_code_fence(response.json()["choices"][0]["message"]["content"])
            data = json.loads(content)
            if isinstance(data, dict) and data.get("crisis") is True:
                return True, "model"
            return False, "none"
    except Exception:
        logger.warning("Crisis safety model check unavailable; falling back to regex")
        if re.search(r"不想活|活不下去|结束生命|割腕|跳楼|自残|轻生", text):
            return True, "regex"
        return False, "none"
