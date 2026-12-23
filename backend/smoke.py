"""Opt-in live checks. Output contains statuses only, never provider payloads."""

import argparse
import asyncio
import json
from collections.abc import AsyncGenerator, AsyncIterator
from contextlib import aclosing
from dataclasses import replace
from pathlib import Path
from typing import Literal
from uuid import uuid4

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from backend.adapter import public_events
from backend.agentarts import AgentArtsClient, AgentArtsError, Event, Runtime, Target
from backend.model_config import load_local_dotenv


class Node(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1)
    parent_id: str | None = None
    node_type: Literal["QA", "Questioner", "Input"] = "QA"


class NodeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1)
    key: str = Field(min_length=1)
    value: str


class Step(BaseModel):
    model_config = ConfigDict(extra="forbid")
    inputs: Event
    outcome: Literal["await_input", "completed", "error"]
    expected_text: str | None = Field(default=None, min_length=1)
    wait: Node | None = None
    expected_node_input: NodeInput | None = None
    excludes_text: str | None = Field(default=None, min_length=1)
    error_code: str | None = None
    new_session: bool = False


class Scenario(BaseModel):
    steps: list[Step] = Field(min_length=1, max_length=12)

    @model_validator(mode="after")
    def check_plan(self) -> "Scenario":
        for index, step in enumerate(self.steps):
            if step.outcome == "error":
                if not step.error_code or index != len(self.steps) - 1:
                    raise ValueError("expected error must be the last step")
            elif not step.expected_text:
                raise ValueError("expected_text is required for successful calls")
            if step.outcome == "await_input" and (
                step.wait is None or index + 1 == len(self.steps) or self.steps[index + 1].new_session
            ):
                raise ValueError("require wait node and its same-session follow-up")
        return self


def observed_nodes(
    events: list[Event], name: str, node: Node, *, node_status: str,
) -> list[str]:
    matches = []
    for event in events:
        data = event.get("data")
        if event["event"] != name or not isinstance(data, dict):
            continue
        status = data.get("status")
        if (
            data.get("node_id") == node.id
            and data.get("parent_node_id") == node.parent_id
            and data.get("node_type") == node.node_type
            and isinstance(status, dict) and status.get("desc") == node_status
        ):
            execution_id = data.get("execution_id") or event.get("executionId")
            matches.append(execution_id if isinstance(execution_id, str) else "")
    return matches


def has_node_input(events: list[Event], expected: NodeInput) -> bool:
    for event in events:
        if event["event"] != "node_started":
            continue
        data = event.get("data")
        if not isinstance(data, dict) or data.get("node_id") != expected.id:
            continue
        inputs = data.get("inputs")
        if isinstance(inputs, dict) and inputs.get(expected.key) == expected.value:
            return True
    return False


async def verify(runtime: Runtime, scenario: Scenario, client: httpx.AsyncClient) -> bool:
    adapter = AgentArtsClient(runtime, client)
    session = uuid4().hex
    previous_wait: Node | None = None
    previous_execution_ids: set[str] = set()
    for index, step in enumerate(scenario.steps, 1):
        if step.new_session:
            session = uuid4().hex
        traces: list[Event] = []

        async def observe(source: AsyncIterator[Event]) -> AsyncGenerator[Event, None]:
            async for event in source:
                if len(traces) >= 5000:
                    raise AgentArtsError("event_limit_exceeded")
                traces.append(event)
                yield event

        stream = adapter.invoke(session, step.inputs)
        async with aclosing(stream), aclosing(observe(stream)) as observed:
            events = [event async for event in public_events(observed, runtime.target)]
        last = events[-1]
        problem = None
        if last["type"] != step.outcome:
            problem = last["code"] if last["type"] == "error" else "unexpected_outcome"
        elif last["type"] == "error" and last["code"] != step.error_code:
            problem = last["code"]
        replies = [event["text"] for event in events if event["type"] == "message_complete"]
        if not problem and step.expected_text:
            matches = sum(text.count(step.expected_text) for text in replies)
            if matches != 1:
                problem = "expected_text_missing" if matches == 0 else "expected_text_duplicated"
        if not problem and step.excludes_text and any(step.excludes_text in text for text in replies):
            problem = "unexpected_text_present"
        if not problem and step.expected_node_input and not has_node_input(traces, step.expected_node_input):
            problem = "expected_node_input_unverified"
        if not problem and previous_wait:
            resumed = observed_nodes(traces, "node_finished", previous_wait, node_status="succeeded")
            if not resumed:
                problem = "wait_node_did_not_finish"
            elif not previous_execution_ids.intersection(resumed):
                problem = "same_execution_unverified"
        if not problem and step.outcome == "await_input" and step.wait:
            wait_ids = observed_nodes(traces, "node_wait", step.wait, node_status="waiting")
            if not wait_ids:
                problem = "expected_wait_node_missing"
            previous_wait = step.wait
            previous_execution_ids = set(filter(None, wait_ids))
        else:
            previous_wait = None
        if problem:
            print(f"LIVE {runtime.target} step {index} FAIL {problem}")
            return False
        print(f"LIVE {runtime.target} step {index} PASS {step.outcome}")
    return True


async def run(target: Target, path: Path, invalid_key: bool) -> int:
    try:
        runtime = Runtime.from_env(target)
        scenario = Scenario.model_validate_json(path.read_bytes())
        if target == "agent" and any(
            set(step.inputs) != {"query"} or not isinstance(step.inputs.get("query"), str)
            for step in scenario.steps
        ):
            raise AgentArtsError("invalid_agent_inputs")
        if invalid_key:
            if len(scenario.steps) != 1 or scenario.steps[0].error_code != "runtime_auth_failed":
                raise AgentArtsError("invalid_key_requires_single_auth_failure_step")
            runtime = replace(runtime, api_key="invalid-smoke-test-key")
        async with httpx.AsyncClient(trust_env=False) as client:
            return 0 if await verify(runtime, scenario, client) else 1
    except AgentArtsError as error:
        print(f"LIVE {target} NOT RUN {error.code}")
    except (OSError, ValidationError):
        print(f"LIVE {target} NOT RUN invalid_scenario_file")
    return 2


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=("workflow", "agent", "rehearsal", "rehearsal_v2"))
    parser.add_argument("scenario", type=Path)
    parser.add_argument("--live", action="store_true", help="Use an approved published runtime and call budget.")
    parser.add_argument("--invalid-key", action="store_true", help="Send a deliberate invalid key for an auth check.")
    args = parser.parse_args()
    if not args.live:
        print("LIVE NOT RUN explicit --live required")
        return 2
    load_local_dotenv()
    return asyncio.run(run(args.target, args.scenario, args.invalid_key))


if __name__ == "__main__":
    raise SystemExit(main())
