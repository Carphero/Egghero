"""Python code for the independent AgentArts rehearsal workflow nodes."""

import json
import re

PHASE_GUIDANCE = {
    "ordering": "按照当前订单回应。可以解释菜单、确认偏好、邀请用户继续选择。",
    "confirming": "请用户核对已生成的订单。付款由用户点击模拟付款完成。",
    "preparing": "饮品正在制作。允许等待、聊天或离开，避免声称饮品已经做好。",
    "pickup": "饮品已做好。邀请用户领取，实际领取由应用确认。",
    "collected": "饮品已经领取。用户可以继续交流或自行结束。",
}
COUNTER_GUIDANCE = (
    "你是社区办事窗口的工作人员。语气平和耐心，配合用户放慢说明或按步骤写清楚，"
    "不要催促，不要虚构未提供的政策或材料。"
)
PARK_GUIDANCE = (
    "你正在公园银杏步道被问洗手间位置。事实：顺着银杏道直走不用拐弯，经过儿童乐园的黄色滑梯再走约一分钟，"
    "路左边红墙灰顶、门口有大梧桐树和两级水泥台阶的就是公共卫生间（总共三四分钟，不过桥也不经过湖边，里面一般有纸但有时用完）。"
    "请严格按 difficulty 设定的节奏与角色性格回应，不要编造其他路线。"
)
BUS_GUIDANCE = (
    "你是早高峰 17 路公交车（开往火车站方向）的司机。事实：车费 2 元可刷乘车码；这趟车到「人民广场东门」，"
    "需要过三个红绿灯、坐四站（线路图第四个红点），报站器会报「人民广场东门」，前门上后门下，车内往后找黄椅子旁立柱扶好（注意别在「人民公园」提前下错站）。"
    "请严格按 difficulty 设定的节奏回应，不要编造错误站数或线路。"
)
VALID_SCENES = ("tea-shop", "service-counter", "park-restroom", "bus-route")
VALID_EMOTIONS = ("smile", "listen", "serve")
GENERIC_REPLY = "可以慢慢来。你可以先看看菜单，也可以告诉我你的想法。"
COUNTER_GENERIC_REPLY = "没关系，可以慢慢说。你想先了解哪一步，或者需要我写下来吗？"
PARK_GENERIC_REPLY = "顺着这条银杏道一直往前走，过黄滑梯再走一分钟，路左边红墙灰顶的房子就是公共卫生间。"
BUS_GENERIC_REPLY = "这趟 17 路到人民广场东门，过三个红绿灯坐四站，听报站从后门下车就行。"
PAID_CHANGE = re.compile(r"改|换|取消|不要|不买|退款")
PAID_CHANGE_REPLY = "这笔订单已经模拟付款，暂时不能修改。你仍然可以继续等待、领取饮品或结束预演。"
_FENCE = re.compile(r"```(?:json)?\s*\n(.*?)\n\s*```", re.DOTALL | re.IGNORECASE)


def prepare_context(query: str, turn_count: int, dialogue_history: list, scene_context: str) -> dict:
    """Node 02 validates the context and prepares a phase-specific model input."""
    try:
        record = json.loads(scene_context)
    except (TypeError, ValueError):
        record = {}
    if not isinstance(record, dict):
        record = {}
    scene = record.get("scene") if record.get("scene") in VALID_SCENES else "tea-shop"
    phase = record.get("phase")
    default_fallbacks = {
        "tea-shop": GENERIC_REPLY,
        "service-counter": COUNTER_GENERIC_REPLY,
        "park-restroom": PARK_GENERIC_REPLY,
        "bus-route": BUS_GENERIC_REPLY,
    }
    default_fallback = default_fallbacks[scene]
    fallback = record.get("expected_reply")
    if not isinstance(fallback, str) or not fallback.strip():
        fallback = default_fallback
    fallback = fallback.strip()[:220]
    usable = isinstance(phase, str) and phase in PHASE_GUIDANCE and isinstance(query, str) and bool(query.strip())
    if usable and scene == "tea-shop" and record.get("paid") is True and PAID_CHANGE.search(query):
        return {"valid": False, "model_input": "", "fallback": PAID_CHANGE_REPLY}
    if not usable:
        return {"valid": False, "model_input": "", "fallback": fallback}
    history = []
    for message in dialogue_history[-12:] if isinstance(dialogue_history, list) else []:
        if (isinstance(message, dict) and message.get("speaker") in ("user", "assistant")
                and isinstance(message.get("text"), str)):
            history.append({"speaker": message["speaker"], "text": message["text"][:500]})
    scene_guidances = {
        "service-counter": COUNTER_GUIDANCE,
        "park-restroom": PARK_GUIDANCE,
        "bus-route": BUS_GUIDANCE,
    }
    guidance = scene_guidances.get(scene, PHASE_GUIDANCE[phase])
    if isinstance(record.get("difficulty_guidance"), str) and record["difficulty_guidance"].strip():
        guidance = guidance + " " + record["difficulty_guidance"].strip()
    model_input = {
        "scene": scene, "difficulty": record.get("difficulty", "direct"),
        "turn": turn_count, "query": query[:500], "history": history,
        "state": {key: record.get(key) for key in ("phase", "catalog", "items", "paid", "total", "landmarks")},
        "phase_guidance": guidance, "facts_for_reply": fallback,
    }
    return {"valid": True, "model_input": json.dumps(model_input, ensure_ascii=False), "fallback": fallback}


def validate_reply(raw_output: str, fallback: str) -> dict:
    """Node 05 accepts {dialogue} or {dialogue, emotion} or supplies a deterministic fallback."""
    dialogue = fallback[:220] if isinstance(fallback, str) and fallback.strip() else GENERIC_REPLY
    emotion = None
    used_fallback = True
    cleaned = raw_output.strip() if isinstance(raw_output, str) else ""
    fenced = _FENCE.fullmatch(cleaned)
    if fenced:
        cleaned = fenced.group(1).strip()
    try:
        result = json.loads(cleaned)
    except (TypeError, ValueError):
        result = {}
    if isinstance(result, dict):
        keys = set(result)
        emotion_ok = "emotion" not in keys or result.get("emotion") in VALID_EMOTIONS
        if keys <= {"dialogue", "emotion"} and "dialogue" in keys and isinstance(result["dialogue"], str) and emotion_ok:
            candidate = result["dialogue"].strip()
            if 0 < len(candidate) <= 220:
                dialogue = candidate
                emotion = result.get("emotion")
                used_fallback = False
    payload = {"dialogue": dialogue}
    if emotion is not None:
        payload["emotion"] = emotion
    return {"result": json.dumps(payload, ensure_ascii=False), "used_fallback": used_fallback}
