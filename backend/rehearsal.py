"""Session and order rules for the milk-tea rehearsal."""

import asyncio
import json
import os
import re
from contextlib import aclosing
from dataclasses import asdict, dataclass, field, replace
from time import monotonic
from typing import Literal
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, Cookie, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from backend.practice_records import COOKIE, owner_for
from backend.rehearsal_speech import MAX_PCM_BYTES, Sis, SpeechError, offline_available, offline_transcript
from backend.rehearsal_workflow import PAID_CHANGE, PAID_CHANGE_REPLY
from backend import rehearsal_intent, rehearsal_roleplay, rehearsal_safety

router = APIRouter(prefix="/api/rehearsal")
CATALOG = {
    "pearl": {"name": "珍珠奶茶", "price": 12},
    "jasmine": {"name": "茉莉奶绿", "price": 10},
    "lemon": {"name": "柠檬果茶", "price": 9},
}
GREET = "你好，今天想喝点什么？"
COMPANION_LINE = "慢慢来，不着急。可以先看菜单，也可以问店员有什么推荐。"
SESSION_TTL = 3600
MAX_TURNS = 160

Phase = Literal["ordering", "confirming", "preparing", "pickup", "collected", "ended"]
Action = Literal["text", "basic", "mark", "retry", "menu", "help", "pause", "resume", "confirm", "edit", "pay", "collect", "end"]
SceneId = Literal["tea-shop", "service-counter", "park-restroom", "bus-route"]
DifficultyId = Literal["direct", "clarifying", "friendly", "brief", "distracted", "rushed", "friction"]
COUNTER_GREETING = "你好，你想了解办理流程吗？"
COUNTER_STEPS = ("取一张申请单。", "填写申请单上的必填项。", "把填好的申请单交到窗口。")
SENSITIVE = re.compile(r"我(?:现在)?(?:要自杀|想自杀|要伤害自己|想伤害自己|要杀人|想杀人)")

PARK_GREETINGS: dict[str, str] = {
    "direct": "小伙子，找什么呢？慢慢说，我正歇会儿呢。",
    "friendly": "小伙子，找什么呢？慢慢说，我正歇会儿呢。",
    "brief": "嗯？找什么呢？（手里还在扫银杏叶）",
    "clarifying": "（摘下一边耳机）啊？你刚说什么？",
    "distracted": "（摘下一边耳机）啊？你刚说什么？",
    "rushed": "去哪儿？说！（一边挥手示意电动车靠边）",
    "friction": "你跟着我干什么？（停下把落叶往袋子里装）",
}

BUS_GREETINGS: dict[str, str] = {
    "direct": "你好，刷乘车码滴一下就行。请问到哪一站呀？",
    "friendly": "你好，刷乘车码滴一下就行。请问到哪一站呀？",
    "brief": "上车刷卡往里走。问什么？",
    "clarifying": "（刚回头招呼完老人）哎，你刚问去哪儿来着？",
    "distracted": "（刚回头招呼完老人）哎，你刚问去哪儿来着？",
    "rushed": "到哪儿？先说去哪儿！别堵门口！",
    "friction": "先刷卡！站门口干什么？",
}

DIFFICULTY_GUIDANCE: dict[str, str] = {
    "direct": "当前难度：友好耐心。语气放慢、温暖具体，主动补充距离和标志物，用户重复确认时不嫌烦。",
    "friendly": "当前难度：友好耐心。语气放慢、温暖具体，主动补充距离和标志物，用户重复确认时不嫌烦。",
    "brief": "当前难度：简短忙碌。手上在忙，每次回答极简短（10到25字以内），问一句答一句，不主动补充额外细节。",
    "clarifying": "当前难度：分心听不清/需要澄清。环境有点吵，第一次问目标词时可轻微听岔一次，用户重复或放慢后立刻听清并耐心解答。",
    "distracted": "当前难度：分心听不清。周围有音乐或人声，第一次容易听岔一次（如洗手池/人民公园），用户重复关键词后立刻明白并热情指路。",
    "rushed": "当前难度：快节奏先反问。正在忙（指挥停车或早高峰晚点），语速快、短句、带轻度催促但保持基本尊重，先给结论并提醒注意安全/站边上。",
    "friction": "当前难度：进阶挑战·误解与摩擦。一开始因为误会语气偏硬（公园以为盯着垃圾袋/公交以为没刷上卡），用户解释、重复诉求或出示手机后语气逐渐缓和并给出准确指引；绝不使用脏话或人身攻击。",
}


class Turn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    turn_id: UUID
    version: int = Field(ge=0)
    action: Action
    text: str = Field(default="", max_length=500)


class Setup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scene: SceneId = "tea-shop"
    difficulty: DifficultyId = "direct"
    dynamic: bool = False
    # Keep older API clients that use local extraction + cloud dialogue working.
    allow_model: bool = True


class ClerkOutput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    dialogue: str = Field(min_length=1, max_length=220)
    emotion: rehearsal_roleplay.Emotion | None = None


class Playback(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Literal["clerk", "companion"]
    text: str = Field(min_length=1, max_length=220)


@dataclass
class Item:
    product: str
    quantity: int = 1
    sugar: str = ""
    ice: str = ""


@dataclass
class SpeechUsage:
    calls: int = 0
    busy: bool = False


@dataclass
class Checkpoint:
    message_count: int
    items: dict[str, Item]
    phase: Phase
    paid: bool
    remaining: float
    counter_question: bool
    source: str
    landmarks: list[str] = field(default_factory=list)
    misheard_once: bool = False
    friction_resolved: bool = False
    counter_step: int = 0
    suggestion: str = ""


@dataclass
class Session:
    owner: str
    setup: Setup = field(default_factory=Setup)
    id: UUID = field(default_factory=uuid4)
    touched: float = field(default_factory=monotonic)
    phase: Phase = "ordering"
    overlay: Literal["help", "pause"] | None = None
    version: int = 0
    items: dict[str, Item] = field(default_factory=dict)
    paid: bool = False
    ready_at: float = 0
    messages: list[dict] = field(default_factory=lambda: [{"speaker": "assistant", "text": GREET}])
    menu_open: bool = False
    mode: str = "local"
    fallback_reason: str | None = None
    clerk_emotion: rehearsal_roleplay.Emotion = "smile"
    help_suggestions: list[str] = field(default_factory=list)
    busy: bool = False
    last_turn: Turn | None = None
    speech_usage: SpeechUsage = field(default_factory=SpeechUsage)
    checkpoint: Checkpoint | None = None
    marked: Checkpoint | None = None
    counter_question: bool = False
    counter_step: int = 0
    misheard_once: bool = False
    friction_resolved: bool = False
    landmarks: list[str] = field(default_factory=list)
    stopped_for_support: bool = False

    def snapshot(self) -> dict:
        review = self.marked or self.checkpoint
        return {
            "id": str(self.id), "version": self.version, "phase": self.phase, "overlay": self.overlay,
            "items": [asdict(item) for item in self.items.values()],
            "total": sum(item.quantity * CATALOG[item.product]["price"] for item in self.items.values()),
            "catalog": CATALOG, "paid": self.paid, "messages": self.messages, "menu_open": self.menu_open,
            "mode": self.mode, "fallback_reason": self.fallback_reason, "clerk_emotion": self.clerk_emotion,
            "help_suggestions": self.help_suggestions,
            "speech": "sis" if Sis.configured() else "offline" if offline_available() else "browser",
            "scene": self.setup.scene, "difficulty": self.setup.difficulty,
            "landmarks": list(self.landmarks), "counter_step": self.counter_step,
            "counter_question": self.counter_question,
            "allow_model": self.setup.allow_model,
            "model_available": rehearsal_intent.configured(),
            "roleplay_available": self.setup.allow_model and rehearsal_roleplay.configured(),
            "dynamic": self.setup.dynamic, "needs_support": self.stopped_for_support,
            "can_mark": bool(self.checkpoint and self.checkpoint is not self.marked),
            "review": {"source": review.source, "suggestion": review.suggestion}
            if self.phase == "ended" and review and not self.stopped_for_support else None,
        }

    def refresh(self) -> None:
        if not self.overlay and self.phase == "preparing" and monotonic() >= self.ready_at:
            self.phase = "pickup"
            self.clerk_emotion = "serve"
            self.messages.append({"speaker": "assistant", "text": "你的饮品做好了，请慢用。"})


sessions: dict[UUID, Session] = {}
speech_capacity = asyncio.Semaphore(4)


def resolve(session_id: UUID, guest: str | None) -> Session:
    session = sessions.get(session_id)
    if not session or session.owner != guest or monotonic() - session.touched > SESSION_TTL:
        raise HTTPException(404, "rehearsal_session_missing")
    session.touched = monotonic()
    return session


@router.post("/sessions", status_code=201)
async def create_session(request: Request, response: Response, setup: Setup | None = None,
                         guest: str | None = Cookie(None, alias=COOKIE)) -> dict:
    now = monotonic()
    for key, session in list(sessions.items()):
        if not session.busy and now - session.touched > SESSION_TTL:
            del sessions[key]
    if len(sessions) >= 512:
        raise HTTPException(503, "rehearsal_session_capacity")
    session = Session(owner_for(response, guest), setup=setup or Setup())
    if session.setup.scene == "service-counter":
        session.messages = [{"speaker": "assistant", "text": COUNTER_GREETING}]
    elif session.setup.scene == "park-restroom":
        greet = PARK_GREETINGS.get(session.setup.difficulty, PARK_GREETINGS["friendly"])
        session.messages = [{"speaker": "assistant", "text": greet}]
        session.clerk_emotion = "listen" if session.setup.difficulty in ("brief", "distracted", "clarifying", "rushed", "friction") else "smile"
    elif session.setup.scene == "bus-route":
        greet = BUS_GREETINGS.get(session.setup.difficulty, BUS_GREETINGS["friendly"])
        session.messages = [{"speaker": "assistant", "text": greet}]
        session.clerk_emotion = "listen" if session.setup.difficulty in ("brief", "distracted", "clarifying", "rushed", "friction") else "smile"
    # Hold the guest identity in a Secure cookie on HTTPS deployments.
    if request.url.scheme == "https" and "set-cookie" in response.headers:
        response.headers["set-cookie"] += "; Secure"
    sessions[session.id] = session
    response.headers["Cache-Control"] = "private, no-store"
    return session.snapshot()


def publish(response: Response, session: Session) -> dict:
    response.headers["Cache-Control"] = "private, no-store"
    return session.snapshot()


@router.get("/sessions/{session_id}")
async def get_session(session_id: UUID, response: Response, guest: str | None = Cookie(None, alias=COOKIE)) -> dict:
    session = resolve(session_id, guest)
    if not session.busy:
        session.refresh()
    return publish(response, session)


async def speech_request(session: Session, run):
    usage = session.speech_usage
    if usage.busy or speech_capacity.locked():
        raise HTTPException(429, "speech_busy")
    if usage.calls >= 180:
        raise HTTPException(429, "speech_limit")
    usage.busy = True
    usage.calls += 1
    try:
        async with speech_capacity:
            return await run()
    except SpeechError as error:
        raise HTTPException(422 if str(error) == "speech_unclear" else 503, str(error)) from None
    finally:
        usage.busy = False


@router.post("/sessions/{session_id}/asr")
async def recognize_audio(session_id: UUID, request: Request, response: Response,
                          guest: str | None = Cookie(None, alias=COOKIE)) -> dict:
    session = resolve(session_id, guest)
    sis = Sis.configured()
    if not sis and not offline_available():
        raise HTTPException(503, "sis_unavailable")
    if session.overlay or session.busy or session.phase == "ended":
        raise HTTPException(409, "rehearsal_action_unavailable")
    if request.headers.get("content-type") != "application/octet-stream":
        raise HTTPException(415, "speech_format")
    pcm = bytearray()
    async for chunk in request.stream():
        if len(pcm) + len(chunk) > MAX_PCM_BYTES:
            raise HTTPException(413, "speech_too_long")
        pcm.extend(chunk)
    if len(pcm) < 6400 or len(pcm) % 2:
        raise HTTPException(422, "speech_unclear")
    if session.overlay or session.busy or session.phase == "ended":
        raise HTTPException(409, "rehearsal_action_unavailable")
    text = await speech_request(session, lambda: sis.recognize(bytes(pcm)) if sis else
                                asyncio.to_thread(offline_transcript, bytes(pcm)))
    response.headers["Cache-Control"] = "private, no-store"
    return {"text": text}


@router.post("/sessions/{session_id}/tts")
async def synthesize_line(session_id: UUID, playback: Playback,
                          guest: str | None = Cookie(None, alias=COOKIE)) -> Response:
    session = resolve(session_id, guest)
    sis = Sis.configured()
    if not sis:
        raise HTTPException(503, "sis_unavailable")
    companion = playback.role == "companion"
    expected = COMPANION_LINE if companion else next(
        (message["text"] for message in reversed(session.messages) if message["speaker"] == "assistant"), "",
    )
    if session.phase == "ended" or playback.text != expected:
        raise HTTPException(409, "speech_line_changed")
    audio = await speech_request(session, lambda: sis.synthesize(expected, companion))
    return Response(audio, media_type="audio/mpeg", headers={"Cache-Control": "private, no-store"})


_ORIG_ASYNC_CLIENT = httpx.AsyncClient


def _make_rehearsal_http_client() -> httpx.AsyncClient:
    """Bypass local VPN proxy in production while honoring zero-arg unit-test patches on httpx.AsyncClient."""
    cls = httpx.AsyncClient
    if cls is _ORIG_ASYNC_CLIENT:
        return cls(trust_env=False, timeout=httpx.Timeout(18.0, connect=8.5))
    return cls()


def _tea_qa_fallback(session: Session, text: str) -> str | None:
    parts: list[str] = []
    if re.search(r"真.*珍珠|什么做|木薯|原料|能吃吗|咬得动", text):
        parts.append("奶茶里的珍珠是用木薯粉做的黑糖粉圆，软软QQ的不是真珍珠，放心吃～")
    if re.search(r"酸不酸|酸吗|柠檬.*味道|柠檬.*甜", text):
        parts.append("柠檬果茶是鲜柠檬手打的，酸甜清爽不含牛奶，怕酸的话选半糖或七分糖刚刚好。")
    elif re.search(r"咖啡因|睡不着|失眠|茶浓", text):
        parts.append("柠檬果茶不含茶叶和咖啡因，晚上喝也不怕失眠；珍珠奶茶和茉莉奶绿带一点清淡茶底。")
    elif re.search(r"热[的饮]?|温[的饮]?|能做热|可以热", text):
        parts.append("珍珠奶茶和茉莉奶绿都可以做热的或常温，柠檬果茶推荐少冰或常温口感最好。")
    elif re.search(r"不太甜|不甜|甜不甜|几分糖|哪种糖", text):
        parts.append("不喜欢太甜的话，选三分糖或半糖最合适，清清爽爽不腻口。")
    if re.search(r"多久|几分钟|快吗|等很久", text):
        parts.append("现做很快的，一般两三分钟就能出餐。")
    if re.search(r"打包|袋子|吸管|带走", text):
        parts.append("可以免费打包带走，吸管和打包袋都在取餐台边给您配好。")
    if re.search(r"吵不吵|安静|坐哪|座位|休息", text):
        parts.append("店里角落有安静的小座位，人不多也不吵，你可以坐那儿慢慢想或等餐。")
    if re.search(r"现金|扫码|微信|支付宝|怎么付", text):
        parts.append("支持模拟扫码结账，核对完订单点一下模拟付款就行，很方便。")
    if parts:
        return "".join(parts)[:210]
    return None


def reply(session: Session, text: str) -> str:
    if re.fullmatch(r"(?:请)?(?:等一下|稍等|稍等一下|让我想想|我再想想)[。！!]*", text):
        return "好呀，你慢慢想。"
    if text.strip("。！？?!") == "我想改一下" and not session.paid:
        session.phase = "ordering"
        session.menu_open = True
        return "可以，点一下要改的饮品，或者告诉我想怎么改。"
    if re.fullmatch(r"(?:一共|总共|合计)多少钱[？?。]*", text):
        return f"一共 {session.snapshot()['total']} 元。" if session.items else "还没点饮品，你想问哪一杯的价格？"
    if session.paid and "吸管" in text:
        return "可以，吸管就在取餐台旁边。"
    if session.paid and re.fullmatch(r"(?:谢谢|再见|谢谢，再见)[！!。]*", text):
        return "不客气，慢走！"
    if session.paid and PAID_CHANGE.search(text):
        return PAID_CHANGE_REPLY
    if not session.paid and re.search(r"不买了|取消订单|不要了|不点了", text):
        session.items.clear()
        session.phase = "ordering"
        return "好的，订单已取消。你可以再看看，也可以结束预演。"
    if re.search(r"看.*菜单|菜单|什么好喝|推荐|有什么|有哪些|多少钱|什么价格|什么饮品", text):
        session.menu_open = True
        return "你可以先看看菜单。喜欢茶香的话，可以试试茉莉奶绿。"
    if session.paid:
        return {
            "preparing": "饮品正在制作，你可以在这里等一会儿。",
            "pickup": "饮品已经做好，可以在这里领取。",
            "collected": "饮品已领取。还有什么我可以帮你的吗？",
        }[session.phase]
    checkout = bool(re.search(r"结[账帐]|付款|买单|就这些|就这样|没别的|确认订单|核对.{0,4}订单", text))
    aliases = {"pearl": r"珍珠(?:奶茶)?|奶茶", "jasmine": r"茉莉(?:奶绿)?|奶绿", "lemon": r"柠檬(?:果茶)?|果茶"}
    matches = sorted(
        ((match.start(), match.end(), product) for product, pattern in aliases.items() for match in re.finditer(pattern, text)),
    )
    sugar_pattern = r"不加糖|无糖|全糖|少糖|正常糖|半糖|[一二三四五六七八九十1-9]分糖"
    ice_pattern = r"不加冰|去冰|少冰|多冰|正常冰|常温|热的"
    change = re.search(r"换成|改成|改要", text)
    if matches and re.search(r"吗[？?]?$|怎么样|是什么|哪种|哈哈|什么东西|有趣|好玩|听起来", text) and not re.search(r"我要|给我|点[一两二三四五六七八九1-9]?杯|来[一两二三四五六七八九1-9]杯|加[一两二三四五六七八九1-9]?杯", text):
        qa = _tea_qa_fallback(session, text)
        return qa or "可以先看看菜单，想点哪一杯时告诉我就好。"
    if matches and not change and re.search(r"不要|去掉|取消", text):
        for _, _, product in matches:
            session.items.pop(product, None)
        session.phase = "ordering"
        return "好的，可以看看现在的订单，或者继续点单。"
    explicit_order_cue = bool(re.search(
        r"我要|给我|点|来[一两二三四五六七八九1-9]?杯|加[一两二三四五六七八九1-9]?杯|再来|还要|换成|改成|改要|(\d+|[一二两三四五六七八九])\s*杯",
        text,
    )) or bool(re.search(sugar_pattern + "|" + ice_pattern, text)) or len(text.strip()) <= 8
    if matches and not explicit_order_cue and not checkout:
        qa = _tea_qa_fallback(session, text)
        return qa or "可以，慢慢来，有什么想聊的或想了解口味都可以问我。"
    if not matches and not re.search(sugar_pattern + "|" + ice_pattern, text):
        if checkout and session.items:
            session.phase = "confirming"
            return "好的，请先核对订单，再进行模拟付款。"
        if re.search(r"你好|您好", text):
            return GREET
        if re.search(r"谢谢|感谢", text):
            return "不客气。你可以按自己的节奏慢慢选。"
        qa = _tea_qa_fallback(session, text)
        if qa:
            return qa
        return "可以。你想先看看菜单、点一杯饮品，还是调整已经点好的饮品？"
    if change and any(start >= change.end() for start, _, _ in matches):
        if len(matches) == 1 and len(session.items) == 1:
            if matches[0][2] not in session.items:
                session.items.clear()
        elif len(matches) == 2:
            session.items.pop(matches[0][2], None)
            matches = matches[1:]
        elif len(session.items) > 1:
            return "你想把订单里的哪一杯换掉呢？"
    numbers = dict(zip("一二三四五六七八九", range(1, 10))) | {"两": 2}
    for index, (start, end, product) in enumerate(matches):
        left = matches[index - 1][1] if index else 0
        right = matches[index + 1][0] if index + 1 < len(matches) else len(text)
        count = re.search(r"(\d+|[一二两三四五六七八九])\s*杯\s*$", text[left:start])
        quantity = min(9, int(count[1]) if count[1].isdigit() and len(count[1]) < 3 else numbers.get(count[1], 9)) if count else 1
        if quantity < 1:
            return "每种饮品至少点一杯。你也可以说想取消哪一杯。"
        item = session.items.get(product, Item(product))
        fragment = re.split(r"[。；;]|(?:再|另)来|和|跟", text[end:right], maxsplit=1)[0]
        sugar, ice = re.search(sugar_pattern, fragment), re.search(ice_pattern, fragment)
        adding = "再来" in text[left:start] or "还要" in text[left:start] or any(
            previous_product == product for _, _, previous_product in matches[:index]
        )
        new_quantity = min(9, item.quantity + quantity) if adding and product in session.items else quantity if count else item.quantity
        session.items[product] = replace(item, quantity=new_quantity,
                                         sugar=sugar[0] if sugar else item.sugar, ice=ice[0] if ice else item.ice)
    if not matches:
        if len(session.items) != 1:
            return "你想调整哪一杯的糖度或冰量？"
        item = next(iter(session.items.values()))
        sugar, ice = re.search(sugar_pattern, text), re.search(ice_pattern, text)
        session.items[item.product] = replace(item, sugar=sugar[0] if sugar else item.sugar,
                                               ice=ice[0] if ice else item.ice)
    session.phase = "ordering"
    if checkout:
        session.phase = "confirming"
        return "好的，请核对订单，再进行模拟付款。"
    if len(matches) == 1 or (not matches and len(session.items) == 1):
        item = session.items[matches[0][2]] if matches else next(iter(session.items.values()))
        specs = "，".join(v for v in (item.sugar, item.ice) if v)
        line = f"{item.quantity} 杯{CATALOG[item.product]['name']}" + (f"，{specs}" if specs else "")
        if session.setup.difficulty == "clarifying" and not (item.sugar and item.ice):
            return line + ("，想要多少糖？" if not item.sugar else "，冰量呢？")
        return f"好的，{line}，记下了。"
    return "好的，已经记在订单里了。你可以继续调整，或者查看订单。"


def local_intent(session: Session, text: str) -> rehearsal_intent.Intent | None:
    complete = re.search(r"第([一二三123])步|^([一二三123])步[。？!]?$", text.strip())
    numeral = (complete[1] or complete[2]) if complete else None
    step = ("一二三".index(numeral) + 1 if numeral in "一二三" else int(numeral)) if numeral else None
    if session.setup.scene == "service-counter":
        if not step and re.search(r"下一步|然后呢|接下来|之后呢|填好了|填完了|拿到了", text):
            step = min(3, session.counter_step + 1)
            if re.search(r"填好了|填完了", text):
                step = 3
            elif "拿到了" in text:
                step = max(2, step)
        if not step and re.search(r"上一步|前一步", text):
            step = max(1, session.counter_step - 1)
        if not step and re.search(r"哪.*领|领.*申请|哪.*取|取.*申请", text):
            step = 1
        kind = "steps" if step or re.search(r"流程|步骤|怎么|哪些|办理|一次.*一步", text) else "clarify"
        if re.search(r"写|文字|看字|纸上", text) or (session.counter_question and (step or re.search(r"全部|都要|都看", text))):
            kind = "written"
        elif re.search(r"慢|没听清|再说", text):
            kind = "slow"
        elif re.search(r"谢谢|明白了", text):
            kind = "thanks"
        return rehearsal_intent.Intent(kind=kind, step=step if kind in {"written", "slow", "steps"} else None)
    if re.search(r"不确定|不知道要不要|还没决定|先想想", text):
        return rehearsal_intent.Intent(kind="clarify")
    if re.search(r"再(?:来|加|要)(?:一|1)杯(?:一样的|同款)", text):
        ice = "少冰" if "少冰" in text else "去冰" if "去冰" in text else None
        if re.search(r"改|换", text) and not ice:
            return rehearsal_intent.Intent(kind="clarify")
        actions = [rehearsal_intent.OrderAction(kind="modify", ice=ice)] if ice else []
        actions.append(rehearsal_intent.OrderAction(kind="repeat"))
        return rehearsal_intent.Intent(kind="order", actions=actions)
    for product, entry in CATALOG.items():
        if entry["name"] in text and re.search(r"多少钱|什么价格|多少元", text):
            return rehearsal_intent.Intent(kind="price", product=product)
    return None


def _record_landmark(session: Session, label: str) -> None:
    if label not in session.landmarks:
        session.landmarks.append(label)


def _park_reply(session: Session, text: str) -> str:
    diff = session.setup.difficulty
    if diff == "friction" and not session.friction_resolved:
        if re.search(r"洗手间|厕所|公厕|红房子|问路|找路|手机|地图|对不起|不是", text):
            session.friction_resolved = True
            _record_landmark(session, "红房子公厕")
            return "哦，找厕所啊，早说嘛。前面红墙灰顶的房子就是，顺着路一直往前走就行。"
        return "问路就直说，别支支吾吾跟在后头，我还以为你要翻垃圾袋呢。你到底找哪儿？"
    if diff in ("distracted", "clarifying") and not session.misheard_once and re.search(r"洗手间", text) and not re.search(r"不是洗手池|厕所|公厕", text):
        session.misheard_once = True
        return "啊？洗手池？你是要找洗手池吗？"
    if re.search(r"左边|右边|哪边|哪侧", text):
        _record_landmark(session, "路左边")
        return "左边。" if diff == "brief" else ("左边！贴着边走！" if diff == "rushed" else "在路的左边，红墙很显眼。")
    if re.search(r"拐弯|转弯|岔路|过桥|湖边", text):
        _record_landmark(session, "直走不拐弯")
        if re.search(r"湖", text):
            return "不经过湖边，你走的是银杏道，照直走就行。"
        if re.search(r"桥", text):
            return "不用过桥，一直往前走就行。"
        return "不用拐。" if diff == "brief" else ("不用拐！直走！别站路中间。" if diff == "rushed" else "不用拐弯，顺着银杏道照直走就行。")
    if re.search(r"多远|多久|几分钟|时间", text):
        _record_landmark(session, "约三四分钟")
        return "三四分钟。" if diff == "brief" else ("三四分钟！快去吧。" if diff == "rushed" else "大概三四分钟，过了黄滑梯再走一分钟就到。")
    if re.search(r"纸|卫生纸|纸巾", text):
        return "里面有纸，不过有时候会用完，你自己带纸巾了吗？"
    if re.search(r"台阶|滑不滑|滑吗|梧桐|牌子", text):
        _record_landmark(session, "门口梧桐树与牌子")
        if re.search(r"台阶|滑", text):
            return "门口有两级水泥台阶，不高也不滑，慢慢走就行。"
        return "门口有大梧桐树，墙上挂着「公共卫生间」的牌子，很好认。"
    if re.search(r"谢谢|感谢|明白|知道|好[，,。！!]?$", text):
        return "嗯。" if diff == "brief" else ("快去吧！" if diff == "rushed" else "不客气，地上有落叶，慢点走。")
    if re.search(r"累|坐|长椅|凳子|歇|休息|吵不吵|安静|人多", text):
        return "银杏树底下每隔几步就有木头长椅，走累了随时能坐下歇会儿；这会儿公园里很清静，不吵的。"
    if re.search(r"洗手间|厕所|公厕|红房子|滑梯|在哪|怎么走|洗手池", text):
        _record_landmark(session, "过黄滑梯 → 红房子")
        if diff == "brief":
            return "一直往前走，看到红房子就是。"
        if diff == "rushed":
            return "厕所是吧？红房子！一直走，过了黄滑梯就看见了！"
        if diff in ("distracted", "clarifying"):
            session.misheard_once = True
            return "哦——厕所啊！一直往前走，经过儿童乐园黄滑梯，看到红墙灰顶的红房子就是。"
        return "顺着这条银杏道一直往前走，经过儿童乐园的黄色滑梯不用拐弯，再走一分钟看到路左边红墙灰顶的房子就是公厕。"
    return "你想找洗手间，还是想再确认一下怎么走？"


def _bus_reply(session: Session, text: str) -> str:
    diff = session.setup.difficulty
    scanned = re.search(r"刷好|刚刷|刷过|滴了|已经刷|刷了|我刷乘车码", text) and not re.search(r"没刷|没有刷|没滴|没听", text)
    if scanned:
        _record_landmark(session, "已刷 2 元乘车码")
    if diff == "friction" and not session.friction_resolved:
        if scanned:
            session.friction_resolved = True
            _record_landmark(session, "已刷 2 元乘车码")
            return "行行，刷上了就往里走别堵门口。你刚才说去人民广场东门是吧？坐四站，注意听报站。"
        return "你到底刷没刷卡？我刚才没听见响，把乘车码对准刷卡机再滴一下！"
    if diff in ("distracted", "clarifying") and not session.misheard_once and re.search(r"人民广场|广场", text) and not re.search(r"不是公园", text):
        session.misheard_once = True
        return "（车厢有点吵）人民公园？你说去人民公园吗？"
    if re.search(r"人民广场|广场东门", text):
        _record_landmark(session, "17 路 → 人民广场东门")
    if re.search(r"后门|前门|哪.*门|怎么下|报站|会报|会喊", text):
        _record_landmark(session, "报站后门下车")
    if re.search(r"红绿灯", text):
        _record_landmark(session, "过三个红绿灯")
    if re.search(r"提醒我|坐过站|叫我|喊我", text):
        _record_landmark(session, "听报站")
        return "会报站的，听到人民广场东门再下车。"
    if re.search(r"乘车码|刷卡|投币|多少钱|车费|滴", text) and not re.search(r"广场|几站|后门", text):
        if scanned:
            if "17 路 → 人民广场东门" in session.landmarks:
                return "刷好了，往里走扶稳，听到人民广场东门再下。"
            return "刷好了，请往里走。你想在哪一站下？"
        return "可以，车费 2 元，对准刷卡机滴一下就行，刷完往后走扶好。"
    if re.search(r"几站|红点|多少站|下下站|下一站|还有几站", text):
        _record_landmark(session, "坐四站（第 4 个红点）")
        if re.search(r"下一站|还有几站", text):
            return "还没到，数着线路图第四个红点，听到报「人民广场东门」再下。"
        return "四站。" if diff == "brief" else ("四站！第四个红点，自己盯着点！" if diff == "rushed" else "坐四站，车门上方线路图第四个红点就是人民广场东门。")
    if re.search(r"红绿灯", text):
        _record_landmark(session, "过三个红绿灯")
        return "对，过三个红绿灯。" if diff == "brief" else "对，过三个红绿灯，第三个红绿灯过去就是人民广场东门。"
    if re.search(r"后门|前门|哪.*门|怎么下|报站|会报|会喊", text):
        _record_landmark(session, "报站后门下车")
        if re.search(r"报站|会报|会喊", text):
            return "报。" if diff == "brief" else "报站器会喊「人民广场东门」，放心，听到再起身。"
        return "后门下。" if diff == "brief" else "前门上、后门下，等车停稳了再从后门下车。"
    if re.search(r"站哪|挡路|扶手|黄椅子|往后", text):
        return "往后走，找黄椅子旁边抓紧立柱扶好就行。"
    if re.search(r"谢谢|感谢|明白|好的|知道了", text):
        return "嗯，扶好。" if diff == "brief" else ("快扶好，起步了！" if diff == "rushed" else "不客气，抓紧扶手，听报站别坐过站。")
    if re.search(r"挤不挤|人多|座位|多久|几分钟", text):
        return "这会儿车厢中后部还不算挤，黄椅子边有空位和扶手；到人民广场东门坐四站大概八九分钟。"
    if re.search(r"人民广场|东门|公园|到不到|这车|备忘录", text):
        _record_landmark(session, "17 路 → 人民广场东门")
        if diff == "brief":
            return "到，东门。"
        if diff == "rushed":
            return "人民广场东门到！四站，过三个红绿灯，往后走别堵门！"
        if diff in ("distracted", "clarifying"):
            session.misheard_once = True
            return "哦——人民广场东门，不是公园！这趟到，过三个红绿灯坐四站，后门下车。"
        return "这趟 17 路到人民广场东门，过三个红绿灯、坐四站就到，听报站从后门下车，你先往后找扶手站好。"
    return "你是要问人民广场东门坐几站，还是确认在哪儿下车？"


def suggestion_for(session: Session, text: str, intent: rehearsal_intent.Intent | None) -> str:
    if session.setup.scene == "service-counter":
        if (intent and intent.kind == "slow") or "慢" in text:
            return "可以慢一点，一次告诉我一个步骤吗？"
        return "我想确认一下步骤，可以帮我写下来吗？"
    if session.setup.scene == "park-restroom":
        if "滑梯" in text or "拐" in text:
            return "请问一直往前走，过了黄滑梯就是红房子公厕吗？"
        return "阿姨，请问洗手间往哪边走，在路的左边还是右边？"
    if session.setup.scene == "bus-route":
        if "刷" in text or "码" in text:
            return "师傅，我刷好乘车码了，请问这车到人民广场东门坐几站？"
        return "师傅，请问人民广场东门是坐四站、从后门下吗？"
    if "换" in text or (intent and any(action.kind == "replace" for action in intent.actions)):
        return "我想更换刚才点的饮品，可以跟我一起核对订单吗？"
    return "我想再确认一下，可以把现在的订单给我看看吗？"


def execute_intent(session: Session, intent: rehearsal_intent.Intent) -> str:
    if session.setup.scene == "service-counter":
        step = intent.step or session.counter_step or 1
        if intent.kind == "written":
            if session.setup.difficulty == "clarifying" and not session.counter_question and not intent.step:
                session.counter_question = True
                return "可以。你想看全部步骤，还是想看其中一步？"
            session.counter_question = False
            session.counter_step = intent.step or 3
            _record_landmark(session, "书面步骤")
            return COUNTER_STEPS[intent.step - 1] if intent.step else " ".join(COUNTER_STEPS)
        if intent.kind == "slow":
            session.counter_question = False
            session.counter_step = step
            _record_landmark(session, "放慢说明")
            return "好，我们一步一步来。" + COUNTER_STEPS[step - 1]
        if intent.kind == "steps":
            session.counter_step = step
            return COUNTER_STEPS[step - 1]
        if intent.kind == "thanks":
            return "不客气。需要的话，可以把步骤带走。"
        return "你想问办理步骤，还是想让我写下来？"
    if intent.kind == "menu":
        session.menu_open = True
        return "可以，请看菜单。"
    if intent.kind == "price" and intent.product:
        item = CATALOG[intent.product]
        return f"{item['name']}每杯 {item['price']} 元。"
    if intent.kind != "order":
        if intent.kind == "thanks":
            return "不客气。"
        qa = _tea_qa_fallback(session, session.checkpoint.source if session.checkpoint else "")
        return qa or "你想问菜单、点单，还是调整哪一杯？"
    if session.paid:
        return PAID_CHANGE_REPLY
    items = session.items.copy()
    phase = "ordering"
    for action in intent.actions:
        product = action.product
        target = action.target or (next(iter(items)) if len(items) == 1 else None)
        existing = items.get(target)
        if action.kind in {"repeat", "modify", "remove", "replace"} and not existing:
            return "请告诉我你指的是订单里的哪一杯。"
        if action.kind == "cancel":
            items.clear()
        elif action.kind == "checkout":
            if not items:
                return "订单里还没有饮品。你想先点什么？"
            phase = "confirming"
            if action is not intent.actions[-1]:
                return "请先告诉我你想怎么调整，再核对订单。"
        elif action.kind == "remove":
            del items[existing.product]
        elif action.kind == "modify":
            items[existing.product] = replace(existing, sugar=action.sugar or existing.sugar, ice=action.ice or existing.ice)
        else:
            sku = existing.product if action.kind == "repeat" else product
            if sku is None:
                return "你想点哪一种饮品？"
            count = action.quantity or (existing.quantity if action.kind == "replace" else 1)
            if action.kind == "replace":
                del items[existing.product]
            previous = items.get(sku)
            sugar = action.sugar or (previous.sugar if previous else "")
            ice = action.ice or (previous.ice if previous else "")
            if previous and (sugar != previous.sugar or ice != previous.ice):
                return "同款饮品目前按同一规格点单。你想统一成哪种糖度和冰量？"
            quantity = (previous.quantity if previous else 0) + count
            if quantity > 9:
                return "同款最多可以模拟点九杯。请告诉我你想点几杯。"
            items[sku] = Item(sku, quantity, sugar, ice)
    session.items, session.phase = items, phase
    if phase == "confirming":
        return "请核对订单，再决定是否模拟付款。"
    return "已更新订单，你可以核对一下。" if items else "订单现在没有饮品。"


async def clerk_roleplay(
    session: Session, text: str, fallback: str, *, facts_for_model: str | None = None,
) -> rehearsal_roleplay.RoleplayResult:
    snap = session.snapshot()
    scene_context = {
        key: snap[key]
        for key in ("scene", "difficulty", "phase", "items", "catalog", "total", "paid", "landmarks")
    }
    if session.setup.scene != "tea-shop":
        scene_context["catalog"] = {}
    scene_context["difficulty_guidance"] = DIFFICULTY_GUIDANCE.get(session.setup.difficulty, DIFFICULTY_GUIDANCE["direct"])
    if session.setup.scene == "service-counter":
        scene_context["counter_step"] = session.counter_step
        scene_context["difficulty_guidance"] = (
            "社区窗口。只练习领申请单、填必填项、交回窗口。不要编造材料、地点、缴费或政策。"
            f"当前讲到第{session.counter_step}步（0表示尚未开始）。按对方的问题答，除非要求全部，否则一次只说一步。"
            + ("询问想看哪一步或全部。" if session.counter_question else "")
        )
    elif session.setup.scene == "bus-route":
        scene_context["difficulty_guidance"] += (
            " 本轮优先回答对方实际询问的一个问题，允许改口、纠正和闲聊。不要主动背完整路线。"
            "模拟线路为始发站、人民公园、百货大楼、人民广场东门、火车站。不要编造沿途地标或换乘信息。"
            "未明确刷码时不要称已扣款。"
        )
        if "17 路 → 人民广场东门" in session.landmarks:
            scene_context["difficulty_guidance"] += "已谈到人民广场东门，无需再问乘客去哪。乘客改口时以最新说法为准。"
        if "已刷 2 元乘车码" in session.landmarks:
            scene_context["difficulty_guidance"] += "乘客已刷码，不要要求再次刷码。"
    elif session.setup.scene == "tea-shop":
        scene_context["difficulty_guidance"] = (
            "只依据订单确认已点内容，可以自由答疑、闲聊和改口。"
            "若顾客提出口味、原料、冷热或流程问题，请直接温和解答清楚，不要回避问题或强行催促点单。"
        )
    scene_context["difficulty_guidance"] += " 用一到三句自然短句，结合上文，最多只问一个问题。用户要求暂停思考时不要催促。"
    turn_count = sum(message["speaker"] == "user" for message in session.messages)
    history = [
        {"speaker": m["speaker"], "text": m["text"]}
        for m in session.messages[-13:-1]
        if m.get("speaker") in ("user", "assistant") and isinstance(m.get("text"), str)
    ]
    return await rehearsal_roleplay.generate_clerk_reply(
        session_id=session.id.hex,
        query=text,
        turn_count=turn_count,
        dialogue_history=history,
        scene_context=scene_context,
        fallback=fallback,
        facts_for_model=facts_for_model,
        agentarts_client_factory=_make_rehearsal_http_client,
    )


async def clerk_dialogue(session: Session, text: str, fallback: str) -> tuple[str, str]:
    result = await clerk_roleplay(session, text, fallback)
    if result.mode == "cloud":
        return result.dialogue, "cloud"
    if result.mode == "direct":
        return result.dialogue, "direct"
    return result.dialogue, "fallback" if result.fallback_reason else "local"


def resolve_action(turn: Turn) -> Action:
    if turn.action in {"text", "basic"}:
        intent = turn.text.strip(" ，。！、!,. ？?")
        if re.fullmatch(r"(?:蛋蛋[，, ]*)?(?:我想|请帮我|帮我)?(?:结束(?:这次|本次)?预演|今天先到这里(?:吧)?|先结束(?:吧)?)", intent):
            return "end"
        elif re.fullmatch(r"(?:蛋蛋[，, ]*)?(?:我想|先|想)?(?:暂停(?:一下)?|休息一下)(?:吧)?", intent):
            return "pause"
        elif re.fullmatch(r"蛋蛋[，, ]*(?:请)?(?:帮帮我|帮我一下|我需要帮助|我不知道怎么说)(?:吧)?", intent):
            return "help"
    return turn.action


def apply_turn(session: Session, action: Action) -> str:
    session.menu_open = False
    if action == "end":
        session.phase, session.overlay = "ended", None
        return ""
    if action == "resume" and session.overlay:
        session.overlay = None
        if session.phase == "preparing":
            session.ready_at += monotonic()  # Store remaining duration while paused.
        return ""
    if session.overlay:
        raise HTTPException(409, "rehearsal_suspended")
    if action in {"help", "pause"}:
        session.overlay = action
        if session.phase == "preparing":
            session.ready_at = max(0, session.ready_at - monotonic())
        return ""
    if action == "mark" and session.checkpoint:
        session.marked = session.checkpoint
        return ""
    if session.setup.scene != "tea-shop":
        raise HTTPException(409, "rehearsal_action_unavailable")
    if action == "menu":
        session.menu_open = True
        return ""
    if action == "confirm" and session.phase == "ordering" and session.items:
        session.phase = "confirming"
        session.clerk_emotion = "listen"
        return "好的，请核对订单，再进行模拟付款。"
    if action == "edit" and session.phase == "confirming":
        session.phase = "ordering"
        session.clerk_emotion = "smile"
        return "可以，你想改哪一杯？"
    if action == "pay" and session.phase == "confirming" and session.items and not session.paid:
        session.paid = True
        session.phase = "preparing"
        session.ready_at = monotonic() + 2
        session.clerk_emotion = "serve"
        return "模拟付款完成，我这就帮你准备。"
    if action == "collect" and session.phase == "pickup":
        session.phase = "collected"
        session.clerk_emotion = "serve"
        return "这是你的饮品，谢谢你。"
    raise HTTPException(409, "rehearsal_action_unavailable")


# Skip only extraction for unambiguous phrases. Dialogue still goes to the agent.
TEA_QUICK_LINE = re.compile(
    r"(?:你好|您好|请等一下|请稍等|我再想想|我想先看看菜单|有什么推荐吗|一共多少钱|"
    r"我想改一下|请问还要等多久|请问在哪里取餐|谢谢，再见|可以给我一根吸管吗|"
    r"(?:珍珠奶茶|茉莉奶绿|柠檬果茶)多少钱|"
    r"取消(?:珍珠奶茶|茉莉奶绿|柠檬果茶)|"
    r"(?:我要|我想要|来|给我|请帮我调整为)[一二两三四五六七八九1-9]杯(?:珍珠奶茶|茉莉奶绿|柠檬果茶)"
    r"(?:[，, ]?(?:半糖|三分糖|无糖|全糖|七分糖))?(?:[，, ]?(?:去冰|少冰|正常冰|常温|热的))?"
    r")[。？！!?]*"
)

TEA_ADJUST_LINE = re.compile(
    r"(?:请|麻烦)?(?:帮我)?(?:把)?(?:刚才|之前)?(?:的)?(?:那|这)?(?:一|1)?(?:杯)?(?:改成|改为|换成|要)?"
    r"(?:(?:无糖|半糖|[一二三四五六七八九]分糖|全糖|少糖)(?:[，, ]?(?:去冰|少冰|正常冰|常温|热的))?"
    r"|去冰|少冰|正常冰|常温|热的)(?:吧|就好|谢谢)?[。！!]*"
)


TEA_PURE_QUESTION = re.compile(
    r".*(?:什么做|真的.*吗|真是|能吃吗|酸不酸|酸吗|甜不甜|好喝吗|咖啡因|失眠|多久|几分钟|吵不吵|安静|座位|坐哪|吸管|打包).*"
)
TEA_ORDER_VERB = re.compile(
    r"我要|我想要|给我|来[一二两三四五六七八九1-9]?杯|加[一二两三四五六七八九1-9]?杯|再来|还要|同款|一样的|"
    r"换成|改成|改为|改要|不要|去掉|取消|结[账帐]|付款|买单|核对|就这些|(\d+|[一二两三四五六七八九])\s*杯"
)


async def dialogue_turn(session: Session, action: Action, text: str) -> str:
    if not text:
        raise HTTPException(422, "rehearsal_empty_text")
    if session.overlay:
        raise HTTPException(409, "rehearsal_suspended")
    is_crisis, _ = await rehearsal_safety.check_crisis(text)
    if is_crisis:
        session.phase = "ended"
        session.stopped_for_support = True
        return ""
    session.checkpoint = Checkpoint(
        len(session.messages), session.items.copy(), session.phase, session.paid,
        max(0, session.ready_at - monotonic()), session.counter_question, text,
        landmarks=session.landmarks.copy(), misheard_once=session.misheard_once,
        friction_resolved=session.friction_resolved, counter_step=session.counter_step,
    )
    session.menu_open = False
    intent = None
    tea = session.setup.scene == "tea-shop"
    pure_qa = tea and bool(TEA_PURE_QUESTION.fullmatch(text)) and not bool(TEA_ORDER_VERB.search(text))
    quick = tea and (bool(TEA_QUICK_LINE.fullmatch(text) or TEA_ADJUST_LINE.fullmatch(text)) or pure_qa)
    if session.setup.scene in ("park-restroom", "bus-route"):
        expected_reply = _park_reply(session, text) if session.setup.scene == "park-restroom" else _bus_reply(session, text)
        facts_for_model = expected_reply
    else:
        if (tea and action == "text" and not quick and session.setup.allow_model
                and session.setup.dynamic and rehearsal_intent.configured()):
            context = {key: session.snapshot()[key] for key in ("scene", "phase", "items", "catalog", "paid")}
            context.update(query=text, history=session.messages[-8:], counter_question=session.counter_question)
            try:
                async with asyncio.timeout(6):
                    intent = await rehearsal_intent.understand(context)
            except TimeoutError:
                intent = None
            if intent is None:
                if not rehearsal_roleplay.agentarts_configured():
                    raise HTTPException(503, "rehearsal_model_unavailable")
                # No speculative order mutations on extraction failure.
                intent = rehearsal_intent.Intent(kind="clarify")
        else:
            intent = local_intent(session, text)
        before_items = [(k, v.quantity, v.sugar, v.ice) for k, v in session.items.items()]
        before_phase = session.phase
        if intent:
            expected_reply = execute_intent(session, intent)
        else:
            expected_reply = reply(session, text)
        after_items = [(k, v.quantity, v.sugar, v.ice) for k, v in session.items.items()]
        order_changed = (after_items != before_items) or (session.phase != before_phase)
        facts_for_model = expected_reply
        if session.setup.scene == "tea-shop" and not order_changed and not session.paid and not session.menu_open:
            if (quick and not pure_qa) or (intent and intent.kind == "price"):
                facts_for_model = expected_reply
            elif expected_reply != PAID_CHANGE_REPLY:
                facts_for_model = (
                    "本轮未修改订单。请像真实的奶茶店员一样自然回应用户的原话（可以轻松接梗、聊口味或安抚），"
                    "不要机械报菜名或催促核对下单。"
                )
    session.checkpoint.suggestion = suggestion_for(session, text, intent)
    session.messages.append({"speaker": "user", "text": text})
    if action == "text" and session.setup.allow_model:
        try:
            async with asyncio.timeout(22):
                roleplay = await clerk_roleplay(session, text, expected_reply, facts_for_model=facts_for_model)
        except TimeoutError:
            roleplay = rehearsal_roleplay.RoleplayResult(
                expected_reply, rehearsal_roleplay.derive_emotion(session.phase, session.setup.scene, expected_reply),
                "local", "upstream_timeout",
            )
        session.mode = roleplay.mode
        session.fallback_reason = roleplay.fallback_reason
        session.clerk_emotion = roleplay.emotion
        return roleplay.dialogue
    session.mode = "local"
    session.fallback_reason = None
    session.clerk_emotion = rehearsal_roleplay.derive_emotion(session.phase, session.setup.scene, expected_reply)
    return expected_reply


def retry_checkpoint(session: Session) -> None:
    checkpoint = session.marked or session.checkpoint
    if session.phase != "ended" or not checkpoint or session.stopped_for_support:
        raise HTTPException(409, "rehearsal_action_unavailable")
    session.items = checkpoint.items.copy()
    session.phase, session.paid = checkpoint.phase, checkpoint.paid
    session.ready_at = monotonic() + checkpoint.remaining
    session.messages = session.messages[:checkpoint.message_count]
    session.counter_question = checkpoint.counter_question
    session.landmarks = checkpoint.landmarks.copy()
    session.misheard_once = checkpoint.misheard_once
    session.friction_resolved = checkpoint.friction_resolved
    session.counter_step = checkpoint.counter_step
    session.overlay, session.menu_open = None, False
    session.checkpoint, session.marked = None, None


@router.post("/sessions/{session_id}/turns")
async def update_session(
    session_id: UUID, turn: Turn, response: Response, guest: str | None = Cookie(None, alias=COOKIE),
) -> dict:
    session = resolve(session_id, guest)
    if session.busy:
        raise HTTPException(409, "rehearsal_turn_in_progress")
    if session.last_turn and session.last_turn.turn_id == turn.turn_id:
        if turn != session.last_turn:
            raise HTTPException(409, "rehearsal_turn_conflict")
        return publish(response, session)
    if session.version != turn.version or (session.phase == "ended" and turn.action != "retry"):
        raise HTTPException(409, "rehearsal_state_changed")
    if turn.action in {"text", "basic"} and len(session.messages) >= 2 * MAX_TURNS:
        raise HTTPException(409, "rehearsal_limit")
    session.refresh()
    pending = replace(session, items=session.items.copy(), messages=session.messages.copy(), landmarks=session.landmarks.copy())
    session.busy = True
    try:
        action = resolve_action(turn)
        dialogue = ""
        if action == "retry":
            retry_checkpoint(pending)
        elif action in {"text", "basic"}:
            dialogue = await dialogue_turn(pending, action, turn.text)
        else:
            dialogue = apply_turn(pending, action)
            if action == "help" and not pending.setup.allow_model:
                pending.help_suggestions = rehearsal_roleplay.local_help_suggestions(
                    pending.setup.scene, pending.phase, [asdict(item) for item in pending.items.values()]
                )
            elif action == "help":
                recent_clerk = [m["text"] for m in pending.messages if m.get("speaker") == "assistant"][-2:]
                pending.help_suggestions = await rehearsal_roleplay.generate_help_suggestions(
                    scene=pending.setup.scene,
                    phase=pending.phase,
                    items=[asdict(item) for item in pending.items.values()],
                    recent_clerk_lines=recent_clerk,
                )
            elif action == "resume":
                pending.help_suggestions = []
        if dialogue:
            source = pending.mode if action in {"text", "basic"} else "local"
            pending.messages.append({"speaker": "assistant", "text": dialogue, "source": source})
        pending.version += 1
        pending.last_turn = turn
        pending.touched = monotonic()
        sessions[session_id] = pending
        return publish(response, pending)
    finally:
        session.busy = False
