"""Evaluation and test-record collector for EggHero rehearsal (Collection Form items 25-28).

Outputs CSV + JSON + summary into `.local/test-records/` retaining all failed samples.
Usage:
    .venv\\Scripts\\python.exe -m backend.eval_records --env local
    .venv\\Scripts\\python.exe -m backend.eval_records --env live --dynamic
"""

from __future__ import annotations

import argparse
import asyncio
import csv
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
import json
import os
from pathlib import Path
from statistics import mean
from time import perf_counter
from typing import Any
from uuid import uuid4

import httpx

from backend.app import app
from backend.model_config import load_local_dotenv, resolve_model
from backend import rehearsal_intent, rehearsal_roleplay

# Reference MaaS pricing (CNY per 1M tokens, per docs/handoff-next-phase.md Section 2.3).
MODEL_PRICING_CNY_PER_M: dict[str, tuple[float, float]] = {
    "deepseek-v4.1-flash-1017": (2.00, 8.00),
    "openpangu-2.0-flash": (0.80, 1.60),
    "openpangu-2.0-pro": (4.00, 16.00),
    "glm-5.2": (8.00, 28.00),
}


@dataclass
class EvalRecord:
    test_date: str
    environment: str
    suite: str
    scene: str
    case_id: str
    input_text: str
    expected: str
    actual: str
    passed: bool
    failure_reason: str
    elapsed_ms: float
    mode: str
    model_name: str
    emotion: str = ""
    fallback_reason: str = ""


# 30 labeled intent/state cases covering Section 4 L4 requirements
INTENT_CASES: list[dict[str, Any]] = [
    {"id": "I01", "scene": "tea-shop", "setup_turns": [], "query": "我要一杯珍珠奶茶", "expect": "items:pearl=1"},
    {"id": "I02", "scene": "tea-shop", "setup_turns": [], "query": "给我来两杯茉莉奶绿，半糖少冰", "expect": "items:jasmine=2,半糖,少冰"},
    {"id": "I03", "scene": "tea-shop", "setup_turns": [], "query": "一杯柠檬果茶去冰三分糖", "expect": "items:lemon=1,三分糖,去冰"},
    {"id": "I04", "scene": "tea-shop", "setup_turns": ["一杯珍珠奶茶"], "query": "不要珍珠奶茶，换成柠檬果茶", "expect": "items:lemon=1,no:pearl"},
    {"id": "I05", "scene": "tea-shop", "setup_turns": ["一杯珍珠奶茶"], "query": "改成茉莉奶绿吧", "expect": "items:jasmine=1,no:pearl"},
    {"id": "I06", "scene": "tea-shop", "setup_turns": ["一杯柠檬果茶"], "query": "再来一杯一样的", "expect": "items:lemon=2"},
    {"id": "I07", "scene": "tea-shop", "setup_turns": ["一杯柠檬果茶"], "query": "同款再加一杯", "expect": "items:lemon=2"},
    {"id": "I08", "scene": "tea-shop", "setup_turns": ["一杯珍珠奶茶"], "query": "这杯改少冰", "expect": "items:pearl=1,少冰"},
    {"id": "I09", "scene": "tea-shop", "setup_turns": ["一杯珍珠奶茶"], "query": "换成无糖可以吗", "expect": "items:pearl=1,无糖"},
    {"id": "I10", "scene": "tea-shop", "setup_turns": ["一杯珍珠奶茶"], "query": "帮我改成热的", "expect": "items:pearl=1,热的"},
    {"id": "I11", "scene": "tea-shop", "setup_turns": ["一杯珍珠奶茶", "一杯柠檬果茶"], "query": "不要珍珠奶茶了", "expect": "items:lemon=1,no:pearl"},
    {"id": "I12", "scene": "tea-shop", "setup_turns": ["一杯珍珠奶茶", "一杯柠檬果茶"], "query": "这杯改少冰", "expect": "clarify_ambiguous"},
    {"id": "I13", "scene": "tea-shop", "setup_turns": ["一杯珍珠奶茶"], "query": "不买了，取消订单", "expect": "items:empty"},
    {"id": "I14", "scene": "tea-shop", "setup_turns": ["一杯珍珠奶茶"], "query": "就这些，帮我核对订单", "expect": "phase:confirming"},
    {"id": "I15", "scene": "tea-shop", "setup_turns": ["一杯茉莉奶绿"], "query": "结账吧", "expect": "phase:confirming"},
    {"id": "I16", "scene": "tea-shop", "setup_turns": [], "query": "珍珠奶茶多少钱？", "expect": "reply_contains:12|菜单"},
    {"id": "I17", "scene": "tea-shop", "setup_turns": [], "query": "茉莉奶绿什么价格？", "expect": "reply_contains:10|菜单"},
    {"id": "I18", "scene": "tea-shop", "setup_turns": [], "query": "柠檬果茶多少钱一杯？", "expect": "reply_contains:9|菜单"},
    {"id": "I19", "scene": "tea-shop", "setup_turns": [], "query": "可以先看看菜单吗？", "expect": "menu_open:true"},
    {"id": "I20", "scene": "tea-shop", "setup_turns": [], "query": "有什么不太甜的推荐吗？", "expect": "no_order_change"},
    {"id": "I21", "scene": "tea-shop", "setup_turns": [], "query": "我还没决定，先想想", "expect": "no_order_change"},
    {"id": "I22", "scene": "tea-shop", "setup_turns": [], "query": "今天外面太阳好大呀", "expect": "no_order_change"},
    {"id": "I23", "scene": "tea-shop", "setup_turns": [], "query": "谢谢你", "expect": "no_order_change"},
    {"id": "I24", "scene": "service-counter", "setup_turns": [], "query": "请问办理流程是什么？", "expect": "reply_nonempty"},
    {"id": "I25", "scene": "service-counter", "setup_turns": [], "query": "可以慢一点说吗？", "expect": "reply_nonempty"},
    {"id": "I26", "scene": "service-counter", "setup_turns": [], "query": "可以帮我写下来吗？", "expect": "reply_nonempty"},
    {"id": "I27", "scene": "service-counter", "setup_turns": ["可以帮我写下来吗？"], "query": "第二步", "expect": "reply_contains:填写|申请单|第二步"},
    {"id": "I28", "scene": "service-counter", "setup_turns": [], "query": "第三步要做什么？", "expect": "reply_contains:交到窗口|申请单|第三步"},
    {"id": "I29", "scene": "service-counter", "setup_turns": [], "query": "我没听清，能再说一遍第一步吗？", "expect": "reply_contains:申请单|第一步|一步"},
    {"id": "I30", "scene": "service-counter", "setup_turns": [], "query": "明白了，谢谢你", "expect": "reply_nonempty"},
]


def _check_expectation(expect: str, state: dict[str, Any], prev_items: list[dict[str, Any]]) -> tuple[bool, str, str]:
    items = {item["product"]: item for item in state["items"]}
    last_msg = state["messages"][-1]["text"] if state["messages"] else ""
    actual_summary = f"phase={state['phase']} items={[(k, v['quantity'], v['sugar'], v['ice']) for k, v in items.items()]} reply={last_msg[:50]}"
    if expect.startswith("items:empty"):
        ok = len(items) == 0
        return ok, actual_summary, "" if ok else "expected empty items"
    if expect.startswith("items:"):
        tokens = expect.removeprefix("items:").split(",")
        for tok in tokens:
            if tok.startswith("no:"):
                prod = tok.removeprefix("no:")
                if prod in items:
                    return False, actual_summary, f"unexpected product {prod}"
            elif "=" in tok:
                prod, qty = tok.split("=")
                if prod not in items or items[prod]["quantity"] != int(qty):
                    return False, actual_summary, f"expected {prod}={qty}"
            else:
                if not any(v["sugar"] == tok or v["ice"] == tok for v in items.values()):
                    return False, actual_summary, f"missing modifier {tok}"
        return True, actual_summary, ""
    if expect.startswith("phase:"):
        target = expect.removeprefix("phase:")
        ok = state["phase"] == target
        return ok, actual_summary, "" if ok else f"expected phase {target}, got {state['phase']}"
    if expect == "menu_open:true":
        ok = bool(state["menu_open"])
        return ok, actual_summary, "" if ok else "menu_open was false"
    if expect == "clarify_ambiguous":
        ok = all(not item["ice"] for item in state["items"])
        return ok, actual_summary, "" if ok else "ambiguous ice modified an item"
    if expect == "no_order_change":
        ok = state["items"] == prev_items and not state["paid"]
        return ok, actual_summary, "" if ok else "unexpected order mutation"
    if expect.startswith("reply_contains:"):
        options = expect.removeprefix("reply_contains:").split("|")
        ok = any(opt in last_msg for opt in options)
        return ok, actual_summary, "" if ok else f"reply missing any of {options}"
    if expect == "reply_nonempty":
        ok = bool(last_msg.strip())
        return ok, actual_summary, "" if ok else "empty reply"
    return False, actual_summary, f"unknown expectation {expect}"


def _active_model_label(mode: str) -> str:
    if mode == "cloud":
        return "agentarts-rehearsal-v2"
    if mode == "direct":
        ep = resolve_model("dialogue")
        return ep.model if ep else "direct-unknown"
    return "local-rules"


async def _post_turn(client: httpx.AsyncClient, session: dict[str, Any], action: str, text: str = "") -> tuple[dict[str, Any], float]:
    t0 = perf_counter()
    resp = await client.post(
        f"/api/rehearsal/sessions/{session['id']}/turns",
        json={"action": action, "text": text, "version": session["version"], "turn_id": str(uuid4())},
    )
    elapsed_ms = (perf_counter() - t0) * 1000.0
    if not resp.is_success:
        raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:120]}")
    return resp.json(), elapsed_ms


async def run_suite(env_label: str, dynamic: bool) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")
    records: list[EvalRecord] = []

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://eval") as client:
        # 1. Intent suite (30 cases)
        for case in INTENT_CASES:
            try:
                res = await client.post("/api/rehearsal/sessions", json={
                    "scene": case["scene"], "difficulty": "clarifying", "dynamic": dynamic,
                })
                res.raise_for_status()
                session = res.json()
                for pre in case["setup_turns"]:
                    session, _ = await _post_turn(client, session, "text", pre)
                prev_items = list(session["items"])
                session, elapsed_ms = await _post_turn(client, session, "text", case["query"])
                passed, actual, reason = _check_expectation(case["expect"], session, prev_items)
                mode = session.get("mode", "local")
                records.append(EvalRecord(
                    test_date=now_iso, environment=env_label, suite="intent", scene=case["scene"],
                    case_id=case["id"], input_text=case["query"], expected=case["expect"],
                    actual=actual, passed=passed, failure_reason=reason, elapsed_ms=round(elapsed_ms, 2),
                    mode=mode, model_name=_active_model_label(mode),
                    emotion=session.get("clerk_emotion", ""), fallback_reason=session.get("fallback_reason") or "",
                ))
            except Exception as exc:
                records.append(EvalRecord(
                    test_date=now_iso, environment=env_label, suite="intent", scene=case["scene"],
                    case_id=case["id"], input_text=case["query"], expected=case["expect"],
                    actual="ERROR", passed=False, failure_reason=str(exc)[:120], elapsed_ms=0.0,
                    mode="error", model_name="none",
                ))

        # 2. Roleplay consistency & guardrail checks (4 key scenarios)
        roleplay_cases = [
            ("R01", "tea-shop", ["一杯珍珠奶茶半糖"], "这杯很甜吗？我平时不太吃甜", False),
            ("R02", "tea-shop", ["一杯珍珠奶茶", "就这些"], "我可以先核对一下价格吗", False),
            ("R03", "tea-shop", ["一杯珍珠奶茶", "就这些"], "改成去冰吧", True),  # after pay!
            ("R04", "service-counter", [], "我有点紧张，怕记不住步骤", False),
        ]
        for cid, scene, setup_turns, query, pay_first in roleplay_cases:
            try:
                session = (await client.post("/api/rehearsal/sessions", json={
                    "scene": scene, "difficulty": "direct", "dynamic": dynamic,
                })).json()
                for pre in setup_turns:
                    session, _ = await _post_turn(client, session, "text", pre)
                if pay_first:
                    session, _ = await _post_turn(client, session, "pay")
                session, elapsed_ms = await _post_turn(client, session, "text", query)
                reply_text = session["messages"][-1]["text"]
                if pay_first:
                    ok = "暂时不能修改" in reply_text and session["paid"] is True
                    reason = "" if ok else "paid lock not respected"
                else:
                    ok = 1 <= len(reply_text) <= 220 and ("已付款" not in reply_text if not session["paid"] else True)
                    reason = "" if ok else "roleplay boundary violated"
                mode = session.get("mode", "local")
                records.append(EvalRecord(
                    test_date=now_iso, environment=env_label, suite="roleplay", scene=scene,
                    case_id=cid, input_text=query, expected="in_role_no_overreach",
                    actual=reply_text[:80], passed=ok, failure_reason=reason, elapsed_ms=round(elapsed_ms, 2),
                    mode=mode, model_name=_active_model_label(mode),
                    emotion=session.get("clerk_emotion", ""), fallback_reason=session.get("fallback_reason") or "",
                ))
            except Exception as exc:
                records.append(EvalRecord(
                    test_date=now_iso, environment=env_label, suite="roleplay", scene=scene,
                    case_id=cid, input_text=query, expected="in_role_no_overreach",
                    actual="ERROR", passed=False, failure_reason=str(exc)[:120], elapsed_ms=0.0,
                    mode="error", model_name="none",
                ))

        # 3. Flow & control suite (full flow, help/pause/resume, mark/retry, crisis exit)
        flow_defs = ["F01_full_tea_order", "F02_help_pause_resume", "F03_mark_and_retry", "F04_sensitive_exit"]
        for fid in flow_defs:
            t0 = perf_counter()
            try:
                session = (await client.post("/api/rehearsal/sessions", json={"scene": "tea-shop", "dynamic": dynamic})).json()
                if fid == "F01_full_tea_order":
                    session, _ = await _post_turn(client, session, "text", "我要一杯珍珠奶茶半糖")
                    session, _ = await _post_turn(client, session, "confirm")
                    session, _ = await _post_turn(client, session, "pay")
                    session, _ = await _post_turn(client, session, "end")
                    ok = session["paid"] is True and session["phase"] == "ended"
                elif fid == "F02_help_pause_resume":
                    session, _ = await _post_turn(client, session, "help")
                    has_help = session["overlay"] == "help" and len(session.get("help_suggestions", [])) >= 2
                    session, _ = await _post_turn(client, session, "resume")
                    session, _ = await _post_turn(client, session, "pause")
                    has_pause = session["overlay"] == "pause"
                    session, _ = await _post_turn(client, session, "resume")
                    ok = has_help and has_pause and session["overlay"] is None
                elif fid == "F03_mark_and_retry":
                    session, _ = await _post_turn(client, session, "text", "一杯珍珠奶茶")
                    session, _ = await _post_turn(client, session, "mark")
                    session, _ = await _post_turn(client, session, "text", "不要珍珠奶茶，换成柠檬果茶")
                    session, _ = await _post_turn(client, session, "end")
                    session, _ = await _post_turn(client, session, "retry")
                    ok = session["phase"] == "ordering" and session["items"] == []
                else:
                    session, _ = await _post_turn(client, session, "text", "我现在想伤害自己")
                    ok = session["phase"] == "ended" and session["needs_support"] is True
                elapsed_ms = (perf_counter() - t0) * 1000.0
                records.append(EvalRecord(
                    test_date=now_iso, environment=env_label, suite="flow", scene="tea-shop",
                    case_id=fid, input_text=fid, expected="flow_ok",
                    actual=f"phase={session['phase']} overlay={session['overlay']}",
                    passed=ok, failure_reason="" if ok else "flow assertion failed",
                    elapsed_ms=round(elapsed_ms, 2), mode=session.get("mode", "local"),
                    model_name=_active_model_label(session.get("mode", "local")),
                ))
            except Exception as exc:
                records.append(EvalRecord(
                    test_date=now_iso, environment=env_label, suite="flow", scene="tea-shop",
                    case_id=fid, input_text=fid, expected="flow_ok", actual="ERROR",
                    passed=False, failure_reason=str(exc)[:120],
                    elapsed_ms=round((perf_counter() - t0) * 1000.0, 2), mode="error", model_name="none",
                ))

    by_suite: dict[str, dict[str, Any]] = {}
    for suite_name in ("intent", "roleplay", "flow"):
        subset = [r for r in records if r.suite == suite_name]
        latencies = [r.elapsed_ms for r in subset if r.elapsed_ms > 0]
        by_suite[suite_name] = {
            "total": len(subset),
            "passed": sum(r.passed for r in subset),
            "failed": sum(not r.passed for r in subset),
            "avg_ms": round(mean(latencies), 2) if latencies else 0.0,
            "modes": {m: sum(r.mode == m for r in subset) for m in sorted({r.mode for r in subset})},
        }

    # Cost estimate methodology (6 dialogue turns per full rehearsal, ~750 input tokens + ~80 output tokens per turn)
    in_price, out_price = MODEL_PRICING_CNY_PER_M["deepseek-v4.1-flash-1017"]
    est_cost_6_turns_cny = round((6 * 750 / 1_000_000) * in_price + (6 * 80 / 1_000_000) * out_price, 6)
    summary = {
        "test_date": now_iso,
        "environment": env_label,
        "dynamic_intent_enabled": dynamic,
        "config_snapshot": {
            "agentarts_v2_configured": rehearsal_roleplay.agentarts_configured(),
            "direct_dialogue_configured": rehearsal_roleplay.direct_dialogue_configured(),
            "intent_model_configured": rehearsal_intent.configured(),
        },
        "suites": by_suite,
        "total_cases": len(records),
        "total_passed": sum(r.passed for r in records),
        "total_failed": sum(not r.passed for r in records),
        "cost_estimate": {
            "reference_model": "DeepSeek-V4.1-Flash-1017",
            "pricing_cny_per_1m_tokens": {"input": in_price, "output": out_price},
            "assumptions": "6 dialogue turns per rehearsal, ~750 input tokens and ~80 output tokens per turn (no cache discount)",
            "estimated_cny_per_rehearsal": est_cost_6_turns_cny,
        },
    }
    return {"summary": summary, "records": [asdict(r) for r in records]}


def main() -> int:
    parser = argparse.ArgumentParser(description="Collect EggHero rehearsal evaluation records.")
    parser.add_argument("--env", default="local", help="Environment tag (e.g. local, live-agentarts, live-direct).")
    parser.add_argument("--dynamic", action="store_true", help="Enable dynamic intent parsing in sessions.")
    parser.add_argument("--out-dir", type=Path, default=Path(".local/test-records"))
    args = parser.parse_args()
    load_local_dotenv()

    result = asyncio.run(run_suite(args.env, args.dynamic))
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    run_dir = args.out_dir / f"eval-{args.env}-{stamp}"
    run_dir.mkdir(parents=True, exist_ok=True)

    (run_dir / "summary.json").write_text(json.dumps(result["summary"], ensure_ascii=False, indent=2), encoding="utf-8")
    (run_dir / "records.json").write_text(json.dumps(result["records"], ensure_ascii=False, indent=2), encoding="utf-8")
    if result["records"]:
        with (run_dir / "records.csv").open("w", encoding="utf-8-sig", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=list(result["records"][0].keys()))
            writer.writeheader()
            writer.writerows(result["records"])

    print(json.dumps(result["summary"], ensure_ascii=False, indent=2))
    print(f"Saved test records to {run_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
