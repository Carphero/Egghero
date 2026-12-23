"""Scripted UI fixtures and offline ASD knowledge fallback for local Mock mode."""

import asyncio
from collections.abc import AsyncGenerator, AsyncIterator
import re

from backend.adapter import PublicEvent, public_events
from backend.agentarts import AgentArtsError, Event


def _offline_knowledge_parts(message: str, continuing: bool) -> tuple[str, ...]:
    if re.search(r"感官|过载|太吵|吵闹|刺眼|人太多|受不了|脑子转不动", message):
        return (
            "当周围太吵或刺激太强导致感官过载时，先保护自己最重要：可以先退到店门外或安静角落，戴上耳机或深呼吸缓一缓。",
            "不用勉强口头解释，直接把手机提示卡递给对方看：「不好意思这里有点吵，请等我几秒看下备忘录」，随时暂停离开也完全没关系。",
        )
    if re.search(r"奶茶|点单|珍珠|糖度|冰量", message):
        return (
            "去买奶茶不用说客套长句，只说关键词就很好用，比如：「你好，我要一杯珍珠奶茶，半糖少冰。」",
            "如果现场紧张说不出口，可以在预演页点开「现实提示卡」放大给店员看——说出来或者给对方看，都算你自己完成的点单。",
        )
    if re.search(r"办事|窗口|申请|写下来|听不清|语速|太快", message):
        return (
            "在办事窗口遇到对方说太快，可以直接请工作人员配合你的节奏：「不好意思，麻烦说慢一点，一次告诉我一个步骤可以吗？」",
            "记不住口头说明时，也可以直接说：「可以帮我把需要做的步骤写下来吗？」",
        )
    if re.search(r"公园|洗手间|厕所|问路|迷路", message):
        return (
            "在户外问路时，如果分不清东南西北，可以直接追问显眼的地标参照物：",
            "「您好，请问洗手间怎么走？是往黄色滑梯或红房子那边直走吗？」这样更容易记住路线。",
        )
    if re.search(r"公交|坐车|17路|地铁|刷卡|乘车码|过站", message):
        return (
            "坐公交或地铁担心坐过站时，上车刷码后可以简短确认一句：「师傅您好，请问这车到人民广场东门是坐四站、后门下吗？」",
            "也可以提前把目的地写在手机提示卡上给司机或站务员看，对照车门上方的线路红点数站会安心很多。",
        )
    if re.search(r"理发|便利店|办卡|推销|拒绝|诊所|图书馆|面包", message):
        return (
            "遇到店员询问要不要办会员卡或推销时，准备一句固定短句就能礼貌挡回去：「不用了，谢谢，我今天只买这个。」",
            "如果是去理发店或诊所，可以把具体要求提前写在提示卡上（比如「只修一厘米，不用办卡」或「请帮我写下每天吃几次」）。",
        )
    if re.search(r"孤独症|自闭症|ASD|星星的孩子|家长|怎么陪|引导", message, re.IGNORECASE):
        return (
            "陪伴孤独症孩子练习日常沟通时，核心是「降低感官与语言负荷、不强求眼神接触或寒暄打分」。",
            "可以先在立体书和魔法画板里按他舒服的节奏预演一两遍，每次只练一个小目标，允许随时按下暂停键。",
        )
    if re.search(r"紧张|害怕|不敢开口|卡壳|说错|焦虑", message):
        return (
            "开口前紧张或突然卡壳是非常正常的反应，不用责怪自己。",
            "我们可以先把想说的话缩成短短一句（比如「你好，请等我几秒钟」），要不要我先陪你在立体书里挑个场景轻松试一遍？",
        )
    if continuing:
        return ("我在听。", "你可以接着说，也可以换个话题。")
    return ("我在听。", "想从哪里聊起都可以，慢慢来。")


class MockAdapter:
    async def turn(self, query: str, continuing: bool) -> AsyncGenerator[PublicEvent, None]:
        async def fixture() -> AsyncIterator[Event]:
            if query == "/mock-timeout":
                raise AgentArtsError("upstream_timeout")
            message = query.strip().rstrip("。！!").strip()
            finished = message in {"先聊到这里", "今天先聊到这里", "结束对话"}
            if finished:
                parts = ("好，今天就聊到这里。", "想再聊的时候，可以随时开个新对话。")
            elif "买奶茶" in message and "不太顺心" in message:
                parts = (
                    "买奶茶的时候不太顺心，听起来不太好受。",
                    "如果你想说，我可以听听当时发生了什么。不想细说也可以。",
                )
            elif message.startswith(("我想练习", "我想预演", "想先练习")):
                parts = ("可以，我们慢慢来。", "你想先试一句开场白，还是先看看大概会发生什么？")
            else:
                parts = _offline_knowledge_parts(message, continuing)

            await asyncio.sleep(0.22)
            for text in parts:
                yield {"event": "message", "data": {"node_type": "QA", "text": text}}
                await asyncio.sleep(0.08)
            yield {"event": "message", "data": {
                "node_type": "QA", "summary": "".join(parts), "is_finished": True,
            }}
            if finished:
                yield {"event": "workflow_finished", "data": {"status": {"desc": "succeeded"}}}
                yield {"event": "end"}
            else:
                yield {"event": "node_wait", "data": {"node_type": "QA"}}

        async for event in public_events(fixture(), "workflow"):
            yield event

