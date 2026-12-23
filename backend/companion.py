"""Companion chat provider (L8): AgentArts Single Agent (ecjtuegg) -> Direct MaaS -> MockAdapter."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator
from contextlib import aclosing
import logging
import os
from typing import Any, Callable, Literal

import httpx

from backend.adapter import AgentArtsAdapter, PublicEvent
from backend.agentarts import AgentArtsClient, AgentArtsError, Runtime
from backend.mock import MockAdapter
from backend.model_config import apply_provider_options, direct_http_client, resolve_model
from backend.rehearsal_safety import SUPPORT_MESSAGE, check_crisis

logger = logging.getLogger("uvicorn.error")

CompanionMode = Literal["cloud", "direct", "mock"]

COMPANION_SYSTEM_PROMPT = """你是「蛋蛋（EggHero）」，一款专为孤独症谱系（ASD，“来自星星的孩子”）人群及家庭设计的温和陪伴与日常沟通准备伙伴。
请遵循以下知识库准则与回应规范（基于 Damian Milton 双重共情理论与 ACM CHI 2024 孤独症对话代理四项守则）：
1. 沟通姿态：温暖接纳、具体清晰、不评判社交表现、不强求眼神接触或寒暄客套（拒绝强迫社交伪装 Masking），不做医疗诊断或治愈承诺。
2. 回答深度与结构：
   - 严禁空洞敷衍（不要只说“我在听”“慢慢来”而不回答实质问题）！必须正面、实在地解答用户的具体疑问。
   - 若用户询问应对办法、沟通技巧、感官调节或家长陪伴策略：先用 1 句话温和共情，再给出 2 到 3 条具体可执行的小步骤，并附带 1 句用户可直接说出口或放大给对方看的「提示卡短句」（控制在 3 到 6 句，简明好读，不用复杂反讽或隐喻）。
3. 核心 ASD 知识与高频场景支架：
   - 【感官过载/太吵/灯太亮/大脑卡住】：建议先移步门外或安静角落减少感官输入、戴降噪耳机、深呼吸缓冲；不必勉强口头解释，可直接出示手机提示卡：“不好意思这里有点吵，请等我几秒看下备忘录”或随时暂停离开。
   - 【开口紧张/怕说错/电报式表达】：告诉用户不必凑完整客套长句，只说关键词（如“珍珠奶茶，半糖少冰”）完全有效；说错了随时能改口；说不出口时递上提示卡和自己开口同样算数。
   - 【立体书场景预演指引】：
     * 奶茶店点单：珍珠奶茶12元（木薯粉黑糖粉圆，非真珍珠）、茉莉奶绿10元、柠檬果茶9元；可练选糖度冰量、改口、暂停与核对。
     * 公园问洗手间：沿银杏道直走→过黄滑梯1分钟→路左红墙灰顶公厕；遇到对方听岔成“洗手池”可简短纠正“不是洗手池，是公共卫生间”。
     * 17路公交问路：刷2元乘车码前门上后门下，过3个红绿灯坐4站到人民广场东门（线路图第4个红点，注意别在第2站人民公园提前下错）。
     * 社区办事窗口：取申请单→填星号必填项→交窗口；听不清可说“麻烦慢一点，一次告诉我一步”或“可以帮我把步骤写下来吗”。
     * 便利店/理发店/诊所/图书馆/地铁/面包房：被问办卡或推销可固定回复“不用了，谢谢”；理发给出具体边界“只修一厘米”；诊所请医生写清服药次数；地铁刷不过闸机直接找客服亭出示车票或提示卡。"""

_END_PHRASES = {"先聊到这里", "今天先聊到这里", "结束对话", "先结束了", "拜拜", "再见"}


def agentarts_agent_configured() -> bool:
    return all(os.environ.get(name, "").strip() for name in ("AGENTARTS_AGENT_URL", "AGENTARTS_AGENT_API_KEY"))


def direct_companion_configured() -> bool:
    return resolve_model("dialogue") is not None


def active_mode() -> CompanionMode:
    if agentarts_agent_configured():
        return "cloud"
    if direct_companion_configured():
        return "direct"
    return "mock"


def _is_closing(query: str) -> bool:
    cleaned = query.strip().rstrip("。！!，,？?").strip()
    return cleaned in _END_PHRASES


async def _stream_agentarts_agent(
    session_id: str,
    query: str,
    client_factory: Callable[[], httpx.AsyncClient],
) -> AsyncGenerator[dict[str, Any], None]:
    runtime = Runtime.from_env("agent")
    emitted_any = False
    closing = _is_closing(query)
    async with asyncio.timeout(25), client_factory() as client:
        adapter = AgentArtsAdapter(AgentArtsClient(runtime, client))
        async with aclosing(adapter.turn(session_id, {"query": query})) as events:
            async for event in events:
                if event["type"] == "error":
                    if not emitted_any:
                        raise AgentArtsError(event["code"])
                    yield {**event, "mode": "cloud"}
                    return
                if event["type"] in {"message_delta", "message_complete"}:
                    emitted_any = True
                    yield {**event, "mode": "cloud"}
                elif event["type"] == "completed":
                    yield {"type": "completed" if closing else "await_input", "mode": "cloud"}
                elif event["type"] == "await_input":
                    yield {"type": "await_input", "mode": "cloud"}


async def _stream_direct_maas(
    query: str,
    history: list[dict[str, str]],
    client_factory: Callable[[], httpx.AsyncClient] | None,
) -> AsyncGenerator[dict[str, Any], None]:
    endpoint = resolve_model("dialogue")
    if endpoint is None:
        raise RuntimeError("direct_not_configured")
    messages = [{"role": "system", "content": COMPANION_SYSTEM_PROMPT}]
    for item in history[-10:]:
        messages.append({"role": item["role"], "content": item["content"][:500]})
    messages.append({"role": "user", "content": query[:1000]})
    use_sse = client_factory is None
    payload: dict[str, Any] = {
        "model": endpoint.model,
        "messages": messages,
        "temperature": 0.55,
        "max_tokens": 520,
    }
    if use_sse:
        payload["stream"] = True
    apply_provider_options(payload, endpoint, json_mode=False)
    factory = client_factory or direct_http_client
    closing = _is_closing(query)
    async with asyncio.timeout(25), factory() as client:
        if use_sse:
            async with client.stream(
                "POST",
                endpoint.url,
                headers={"Authorization": f"Bearer {endpoint.api_key}"},
                json=payload,
            ) as response:
                response.raise_for_status()
                ctype = response.headers.get("content-type", "").lower()
                if "text/event-stream" in ctype:
                    chunks: list[str] = []
                    async for raw_line in response.aiter_lines():
                        line = raw_line.strip()
                        if not line.startswith("data:"):
                            continue
                        data_str = line[5:].strip()
                        if not data_str or data_str == "[DONE]":
                            continue
                        try:
                            obj = httpx.Response(200, text=data_str).json()
                            delta = obj["choices"][0].get("delta", {}).get("content") or ""
                        except Exception:
                            delta = ""
                        if delta:
                            chunks.append(delta)
                            yield {"type": "message_delta", "messageId": "1", "text": delta, "mode": "direct"}
                    full_text = "".join(chunks).strip()
                    if not full_text:
                        raise RuntimeError("direct_empty_reply")
                    yield {"type": "message_complete", "messageId": "1", "text": full_text, "mode": "direct"}
                    yield {"type": "completed" if closing else "await_input", "mode": "direct"}
                    return
                body_bytes = await response.aread()
                text = httpx.Response(200, content=body_bytes).json()["choices"][0]["message"]["content"]
        else:
            response = await client.post(
                endpoint.url,
                headers={"Authorization": f"Bearer {endpoint.api_key}"},
                json=payload,
            )
            response.raise_for_status()
            text = response.json()["choices"][0]["message"]["content"]
        if not isinstance(text, str) or not text.strip():
            raise RuntimeError("direct_empty_reply")
        text = text.strip()
        yield {"type": "message_delta", "messageId": "1", "text": text, "mode": "direct"}
        yield {"type": "message_complete", "messageId": "1", "text": text, "mode": "direct"}
        yield {"type": "completed" if closing else "await_input", "mode": "direct"}


async def stream_companion_turn(
    *,
    session_id: str,
    query: str,
    continuing: bool,
    history: list[dict[str, str]],
    mock_adapter: MockAdapter,
    agent_client_factory: Callable[[], httpx.AsyncClient] | None = None,
    direct_client_factory: Callable[[], httpx.AsyncClient] | None = None,
) -> AsyncGenerator[dict[str, Any], None]:
    """Stream a companion chat turn: Crisis Guard -> AgentArts Single Agent -> Direct MaaS -> Mock."""
    # Allow explicit test fixture trigger for mock timeout regression tests
    if query == "/mock-timeout":
        async with aclosing(mock_adapter.turn(query, continuing)) as events:
            async for event in events:
                yield {**event, "mode": "mock"}
        return

    is_crisis, _ = await check_crisis(query)
    if is_crisis:
        mode = active_mode()
        yield {"type": "message_delta", "messageId": "crisis", "text": SUPPORT_MESSAGE, "mode": mode}
        yield {"type": "message_complete", "messageId": "crisis", "text": SUPPORT_MESSAGE, "mode": mode}
        yield {"type": "completed", "mode": mode}
        return

    # Tier 1: AgentArts Single Agent (ecjtuegg / egghero-companion)
    if agentarts_agent_configured():
        try:
            async for event in _stream_agentarts_agent(
                session_id, query, agent_client_factory or direct_http_client,
            ):
                yield event
            return
        except (AgentArtsError, TimeoutError, httpx.HTTPError) as err:
            logger.warning("Companion AgentArts turn failed (%s); falling back", type(err).__name__)

    # Tier 2: Direct MaaS
    if direct_companion_configured():
        try:
            async for event in _stream_direct_maas(
                query, history, direct_client_factory,
            ):
                yield event
            return
        except (TimeoutError, httpx.HTTPError, RuntimeError, ValueError, KeyError, IndexError) as err:
            logger.warning("Companion Direct MaaS turn failed (%s); falling back to mock", type(err).__name__)

    # Tier 3: Deterministic Mock fallback
    async with aclosing(mock_adapter.turn(query, continuing)) as events:
        async for event in events:
            yield {**event, "mode": "mock"}
