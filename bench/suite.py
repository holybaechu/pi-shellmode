from __future__ import annotations

import json
import random
import tomllib
from dataclasses import dataclass, replace
from pathlib import Path
from typing import NamedTuple

BENCH = Path(__file__).resolve().parent
CACHE = BENCH / "cache"
SHELLBENCH_TASKS = CACHE / "shellbench" / "tasks"
AUTOMATIONBENCH_TASKS = BENCH / "automationbench" / "cache" / "tasks"
LOCAL_TASKS = {"shellbench": SHELLBENCH_TASKS, "automationbench": AUTOMATIONBENCH_TASKS}
# AutomationBench's tool schemas: upstream's mark every parameter required, plain only those with no default.
# generate.py writes each task in both; other sources have one kind.
UPSTREAM, PLAIN = "upstream", "plain"
PLAIN_TASKS = {"automationbench": AUTOMATIONBENCH_TASKS.with_name("tasks-plain")}
TOOLS_FILE = "environment/zapier/task.json"
SOURCES = ("swe-rebench", "shellbench", "automationbench", "terminal-bench")
SPLITS = ("dev", "heldout", "long")


@dataclass(frozen=True)
class Task:
    source: str
    name: str
    published_pass_rate: float | None = None
    tool_schemas: str = UPSTREAM

    @property
    def key(self) -> str:
        return f"{self.source}:{self.name}"

    @property
    def local_dir(self) -> Path | None:
        root = PLAIN_TASKS.get(self.source) if self.tool_schemas == PLAIN else None
        root = root or LOCAL_TASKS.get(self.source)
        return root / self.name if root else None

    @property
    def judged(self) -> bool:
        directory = self.local_dir
        return directory is not None and (directory / "tests" / "pi_scorer").is_dir()


def plain_required(parameters: dict) -> list[str]:
    """The parameters a plain schema requires, read off upstream's schema: those it gives no default and no null type."""
    properties = parameters.get("properties") or {}
    return [name for name in parameters.get("required") or []
            if "default" not in properties.get(name, {})
            and not any(branch.get("type") == "null" for branch in properties.get(name, {}).get("anyOf") or [])]


def plain_drift(task: Task) -> list[str]:
    """How a task's plain build differs from its upstream one other than in requiring only the parameters with no
    default."""
    if task.source not in PLAIN_TASKS:
        return []
    upstream, plain = replace(task, tool_schemas=UPSTREAM).local_dir, replace(task, tool_schemas=PLAIN).local_dir
    files = {root: {path.relative_to(root).as_posix() for path in root.rglob("*") if path.is_file()}
             for root in (upstream, plain)}
    problems = [f"{task.name}: {name} is in one build only" for name in sorted(files[upstream] ^ files[plain])]
    for name in sorted(files[upstream] & files[plain]):
        ours, theirs = (upstream / name).read_bytes(), (plain / name).read_bytes()
        if name == TOOLS_FILE:
            ours, theirs = json.loads(ours), json.loads(theirs)
            # generate.py reads the defaults off each tool's signature, so this checks it against upstream's schema.
            expected = [plain_required(tool["parameters"]) for tool in ours["tools"]]
            required = [[tool["parameters"].pop("required", None) or [] for tool in config["tools"]]
                        for config in (ours, theirs)]
            if required[1] != expected:
                problems.append(f"{task.name}: {name} does not require exactly the parameters upstream gives no "
                                "default")
            # As text, so the order the model reads the tools and their parameters in counts too.
            ours, theirs = json.dumps(ours), json.dumps(theirs)
        if ours != theirs:
            problems.append(f"{task.name}: {name} differs beyond the required parameters")
    return problems


@dataclass(frozen=True)
class Selection:
    splits: dict[str, int]
    max_agent_sec: float | None = None
    max_cost_usd: float | None = None

    @property
    def total(self) -> int:
        return sum(self.splits.values())

    def within_caps(self, rec: dict) -> bool:
        return all(cap is None or (rec.get(field) is not None and rec[field] <= cap)
                   for field, cap in (("agent_sec", self.max_agent_sec), ("cost_usd", self.max_cost_usd)))


def load() -> dict:
    return tomllib.loads((BENCH / "suite.toml").read_text(encoding="utf-8"))


def selections(config: dict | None = None) -> dict[str, Selection]:
    sections = (config or load())["sources"]
    return {source: Selection(dict(sections[source]["splits"]), sections[source].get("max_agent_sec"),
                              sections[source].get("max_cost_usd")) for source in SOURCES}


def swe_rebench_order(config: dict | None = None) -> list[str]:
    source = (config or load())["sources"]["swe-rebench"]
    pool = (BENCH / source["pool"]).read_text(encoding="utf-8").split()
    return random.Random(source["seed"]).sample(sorted(pool), len(pool))


def candidates(source: str, config: dict | None = None) -> list[Task]:
    section = (config or load())["sources"][source]
    if source == "shellbench":
        return [Task(source, name, pass_rate) for name, pass_rate in section["candidates"].items()]
    if source == "automationbench":
        lines = (BENCH / section["candidates_file"]).read_text(encoding="utf-8").splitlines()
        return [Task(source, line.strip()) for line in lines if line.strip() and not line.startswith("#")]
    return [Task(source, name) for name in section["candidates"]]


class RegistryName(NamedTuple):
    dataset: str
    ref: str
    task_name: str


def registry_name(task: Task, config: dict | None = None) -> RegistryName:
    section = (config or load())["sources"][task.source]
    org = section["dataset"].split("/", 1)[0]
    return RegistryName(section["dataset"], section["ref"], f"{org}/{task.name}")


def harbor_target(task: Task, config: dict | None = None) -> dict:
    if task.local_dir is not None:
        if not task.local_dir.is_dir():
            raise FileNotFoundError(f"{task.key}: run `fetch` first ({task.local_dir})")
        return {"tasks": [{"path": task.local_dir.as_posix()}]}
    dataset, ref, name = registry_name(task, config)
    return {"datasets": [{"name": dataset, "ref": ref, "task_names": [name]}]}


def agent_timeout_sec(source: str, config: dict | None = None) -> float | None:
    return (config or load())["sources"][source].get("agent_timeout_sec")
