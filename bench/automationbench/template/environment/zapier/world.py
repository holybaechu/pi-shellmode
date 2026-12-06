"""One task's app world, held in memory: load it, call tools on it, grade it.

Mirrors automationbench.runner.AutomationBenchEnv (setup_state, update_tool_args)
and verifiers' StatefulToolEnv.call_tool, without importing either.
"""

from __future__ import annotations

import copy
import inspect
from typing import Any

from automationbench.rubric import partial_credit, task_completed_correctly
from automationbench.schema.world import WorldState
from automationbench.tools import ALL_TOOLS

TOOLS = {tool.__name__: tool for tool in ALL_TOOLS}


def strip_none_values(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {k: strip_none_values(v) for k, v in obj.items() if v is not None}
    if isinstance(obj, list):
        return [strip_none_values(item) for item in obj if item is not None]
    return obj


class World:
    def __init__(self, initial_state: dict, allowed_services: list[str]) -> None:
        self.initial_state = strip_none_values(initial_state)
        self.state = WorldState(**copy.deepcopy(self.initial_state))
        self.state.meta.allowed_services = allowed_services

    def call(self, name: str, arguments: dict | None) -> tuple[str, bool]:
        """Run a tool the way upstream does. Returns (text, raised)."""
        tool = TOOLS[name]
        args = {k: v for k, v in (arguments or {}).items() if not (isinstance(v, dict) and not v)}
        if "world" in inspect.signature(tool).parameters:
            args["world"] = self.state
        try:
            result = tool(**args)
        except Exception as e:
            return f"{e}", True
        return str(result), False

    def grade(self, assertions: list[dict]) -> dict:
        state = {
            "info": {"assertions": [strip_none_values(a) for a in assertions]},
            "world": copy.deepcopy(self.state),
            "initial_state": copy.deepcopy(self.initial_state),
        }
        score = partial_credit(state)
        return {
            "partial_credit": score,
            "task_completed_correctly": task_completed_correctly(state),
            "assertion_results": state.get("_assertion_results", []),
        }

    def dump(self) -> dict:
        return self.state.model_dump(mode="json")
