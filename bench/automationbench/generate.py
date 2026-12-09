# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Harbor 0.28 task dirs for AutomationBench tasks, with the task's tools served over MCP.

  uv run bench/automationbench/generate.py [NAME ...]
      Write cache/tasks/<NAME>/ for each name (default: every name in candidates.txt), and cache/tasks-plain/<NAME>/,
      the same task with plain tool schemas (plain_defs()).
      Run them with `harbor run -p bench/automationbench/cache/tasks ...`.
  uv run bench/automationbench/generate.py candidates
      Rewrite candidates.txt from SEED and the rule in pick_candidates().
  uv run bench/automationbench/generate.py check [NAME ...]
      Replay each oracle/<NAME>.json in-process and grade it; also grade the untouched world, and replay the oracle
      twice more, with every defaulted argument sent and with each one left out.

Interface for the agent side:
  - Task names (dir names, and Harbor's task_name) are <domain>-<example_id>, e.g. sales-528.
  - task.toml declares [[environment.mcp_servers]] name="zapier", transport="streamable-http",
    url="http://zapier:8000/mcp". The `zapier` compose service serves the task's tools there.
  - The agent's container (`main`) holds no task state, grading data or upstream code.

The first run clones upstream at UPSTREAM_COMMIT into cache/upstream, then re-runs this script
inside upstream's own locked environment (uv run --project cache/upstream --frozen), so tool
schemas, task rows and allowed_services come from upstream's code at its pinned dependencies.
"""

from __future__ import annotations

import hashlib
import inspect
import json
import os
import random
import re
import shutil
import subprocess
import sys
from pathlib import Path

UPSTREAM_URL = "https://github.com/zapier/AutomationBench.git"
UPSTREAM_COMMIT = "4a8e1061254004d9dac807054eed33fad7d1ff14"
HERE = Path(__file__).resolve().parent
CACHE = HERE / "cache"
UPSTREAM = CACHE / "upstream"
OUT = CACHE / "tasks"
PLAIN_OUT = CACHE / "tasks-plain"
TEMPLATE = HERE / "template"
ORACLE = HERE / "oracle"
CANDIDATES = HERE / "candidates.txt"

SEED = 20261205
DOMAINS = ("sales", "marketing", "operations", "support", "finance", "hr")
TELLTALE = re.compile(r"bench|harbor|eval|grader|judge|rubric|candidate|arena|experiment|score", re.I)
NETWORK_TOOLS = {"salesforce_sosl_query"}  # asks an OpenAI model at call time
NO_FIXED_ORACLE = {
    "support-1446": "tags Intercom leads it creates, and Intercom gives a new lead a random id",
}

GROUND_RULES = """\
Ground rules:
- Don't ask me clarifying questions. Use the information provided and make reasonable assumptions when needed.
- Use the tools available to you. You have about 50 tool-using turns, so favor parallel tool calls and avoid duplicate searches.
- When summarizing your work in messages or records, list only items you acted on. Do not name, enumerate, or explain items you skipped, excluded, or rejected unless this request or an authoritative workflow explicitly requires an exclusion or rejection notice or record. When it does, provide only the required explanation in the specified destination; do not add a general exclusions summary.
"""


def git(*args: str) -> str:
    return subprocess.run(["git", "-c", "core.autocrlf=false", *args], cwd=UPSTREAM, check=True,
                          capture_output=True, text=True).stdout.strip()


def ensure_upstream() -> None:
    if (UPSTREAM / ".git").exists() and git("rev-parse", "HEAD") == UPSTREAM_COMMIT:
        return
    shutil.rmtree(UPSTREAM, ignore_errors=True)
    UPSTREAM.mkdir(parents=True)
    git("init", "-q")
    git("fetch", "-q", "--depth", "1", UPSTREAM_URL, UPSTREAM_COMMIT)
    git("checkout", "-q", "FETCH_HEAD")


class Task:
    def __init__(self, row: dict) -> None:
        self.example_id = int(row["example_id"])
        self.info = json.loads(row["info"])
        # Upstream's world clock, meta.current_time, defaults to now(). Pin it to the day the oracle passed, so a
        # task means the same thing on every run.
        meta = self.info["initial_state"].setdefault("meta", {})
        if not meta.get("current_time"):
            meta["current_time"] = "2026-12-05T00:00:00Z"
        self.upstream_id = self.info["task_name"]
        self.domain = self.upstream_id.split(".", 1)[0]
        self.name = f"{self.domain}-{self.example_id}"
        self.request = next(m["content"] for m in row["prompt"] if m["role"] == "user").strip()
        self.tools = self.info["zapier_tools"]
        self.assertions = self.info["assertions"]

    def instruction(self) -> str:
        return f"{self.request}\n\n{GROUND_RULES}"


def load_tasks() -> dict[str, Task]:
    from automationbench.domains import get_combined_dataset

    tasks = [Task(row) for row in get_combined_dataset(list(DOMAINS))]
    by_name = {t.name: t for t in tasks}
    assert len(by_name) == len(tasks), "task names collide"
    return by_name


def tool_defs() -> dict[str, dict]:
    """Tool schemas exactly as verifiers' StatefulToolEnv.add_tool builds them for the runner."""
    from automationbench.tools import ALL_TOOLS
    from verifiers.envs.stateful_tool_env import filter_signature
    from verifiers.utils.tool_utils import convert_func_to_tool_def

    defs = {}
    for tool in ALL_TOOLS:
        skip = ["world"] if "world" in inspect.signature(tool).parameters else []
        d = convert_func_to_tool_def(filter_signature(tool, skip))
        params = d.parameters
        for arg in skip:
            prop = params.get("properties", {}).pop(arg, None)
            if prop and "$ref" in prop:
                params.get("$defs", {}).pop(prop["$ref"].split("/")[-1], None)
            if arg in params.get("required", []):
                params["required"].remove(arg)
        if "$defs" in params and not params["$defs"]:
            params.pop("$defs")
        defs[d.name] = {"name": d.name, "description": d.description, "parameters": params}
    return defs


def plain_defs(defs: dict[str, dict], tools: list) -> dict[str, dict]:
    """The same schemas with only the parameters that have no default in the tool's signature required, as FastMCP's
    pydantic model of the function marks them. Upstream's strict schemas mark every parameter required."""
    out = {}
    for tool in tools:
        signature = inspect.signature(tool).parameters
        params = dict(defs[tool.__name__]["parameters"])
        # In place, so the schema's text changes only there. With none, no key, as pydantic writes it.
        params["required"] = [name for name in params.get("required", [])
                              if signature[name].default is inspect.Parameter.empty]
        if not params["required"]:
            del params["required"]
        out[tool.__name__] = {**defs[tool.__name__], "parameters": params}
    return out


def visible_text(task: Task, defs: dict[str, dict]) -> str:
    tools = [defs[t] for t in task.tools if t in defs]
    return "\n".join([task.instruction(), json.dumps(tools), json.dumps(task.info["initial_state"])])


def exclusion(task: Task, defs: dict[str, dict]) -> str | None:
    state = task.info["initial_state"]
    if "chatgpt" in state or any(t.startswith("chatgpt") for t in task.tools):
        return "uses chatgpt"
    if NETWORK_TOOLS & set(task.tools):
        return "needs network"
    if any(t not in defs for t in task.tools):
        return "unknown tool"
    if hit := TELLTALE.search(visible_text(task, defs)):
        return f"telltale {hit.group(0)!r}"
    return None


def pick_candidates(tasks: dict[str, Task], defs: dict[str, dict]) -> list[Task]:
    drawn = set(random.Random(SEED).sample(sorted(DOMAINS), 3))
    picked = []
    for domain in sorted(DOMAINS):
        pool = sorted((t for t in tasks.values() if t.domain == domain and not exclusion(t, defs)),
                      key=lambda t: t.example_id)
        random.Random(f"{SEED}:{domain}").shuffle(pool)
        picked += [t for t in pool if t.name not in NO_FIXED_ORACLE][: 5 if domain in drawn else 3]
    return picked


def write_candidates(tasks: dict[str, Task], defs: dict[str, dict]) -> None:
    lines = [
        f"# 24 AutomationBench tasks from zapier/AutomationBench@{UPSTREAM_COMMIT[:7]}, one Harbor task name per line.",
        f"# Seed {SEED}. Rule: generate.py pick_candidates(); 5 tasks from 3 domains drawn by the seed, 3 from the rest.",
        "# Excluded before drawing: chatgpt, salesforce_sosl_query (network), telltale words in anything",
        "# the model can see (request, tool surface, world data). Skipped after the shuffle: tasks no fixed call",
        "# list can solve (NO_FIXED_ORACLE). Each pick has an oracle/<name>.json that",
        "# `generate.py check` replays through the task's own tools to full credit.",
    ]
    lines += [t.name for t in pick_candidates(tasks, defs)]
    CANDIDATES.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")


def read_candidates() -> list[str]:
    lines = CANDIDATES.read_text(encoding="utf-8").splitlines()
    return [line.strip() for line in lines if line.strip() and not line.startswith("#")]


def oracle_calls(name: str) -> list[dict]:
    return json.loads((ORACLE / f"{name}.json").read_text(encoding="utf-8"))


def write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


def render(rel: str, **values: str) -> str:
    text = (TEMPLATE / rel).read_text(encoding="utf-8")
    for key, value in values.items():
        text = text.replace("{{" + key + "}}", value)
    return text


def write_task(task: Task, defs: dict[str, dict], out: Path = OUT) -> Path:
    from automationbench.runner import compute_allowed_services, strip_none_values

    if why := exclusion(task, defs):
        raise SystemExit(f"{task.name}: {why}")
    dest = out / task.name
    shutil.rmtree(dest, ignore_errors=True)
    initial_state = strip_none_values(task.info["initial_state"])
    assertions = [strip_none_values(a) for a in task.assertions]
    token = hashlib.sha256(f"{UPSTREAM_COMMIT}:{task.name}:{json.dumps(assertions, sort_keys=True)}".encode()).hexdigest()

    for rel in ["environment/Dockerfile", "environment/docker-compose.yaml", "environment/zapier/Dockerfile",
                "environment/zapier/requirements.txt", "environment/zapier/server.py",
                "environment/zapier/world.py", "solution/solve.sh"]:
        write_text(dest / rel, render(rel))
    write_text(dest / "task.toml", render("task.toml", upstream=f"zapier/AutomationBench@{UPSTREAM_COMMIT}",
                                          upstream_task=task.upstream_id, example_id=str(task.example_id),
                                          domain=task.domain))
    write_text(dest / "instruction.md", task.instruction())
    write_text(dest / "tests/test.sh", render("tests/test.sh", token=token))
    write_text(dest / "tests/assertions.json", json.dumps({"assertions": assertions}, indent=1) + "\n")

    sidecar = {
        "initial_state": initial_state,
        "allowed_services": compute_allowed_services(initial_state, assertions, task.tools),
        "tools": [defs[t] for t in task.tools],
        "token_sha256": hashlib.sha256(token.encode()).hexdigest(),
    }
    write_text(dest / "environment/zapier/task.json", json.dumps(sidecar, indent=1) + "\n")
    shutil.copytree(UPSTREAM / "automationbench", dest / "environment/zapier/automationbench",
                    ignore=shutil.ignore_patterns("domains", "scripts", "__pycache__", "*.pyc"))

    requests = [{"jsonrpc": "2.0", "id": i, "method": "tools/call",
                 "params": {"name": c["tool"], "arguments": c["args"]}}
                for i, c in enumerate(oracle_calls(task.name), start=1)]
    write_text(dest / "solution/calls.jsonl", "".join(json.dumps(r) + "\n" for r in requests))
    return dest


# A tool's reply that reports its own failure.
FAILED = re.compile(r'"success": ?false|"error": ?["{]')


def check(tasks: list[Task]) -> bool:
    from automationbench.runner import compute_allowed_services, strip_none_values

    sys.path.insert(0, str(TEMPLATE / "environment/zapier"))
    from world import TOOLS, World

    ok = True
    for task in tasks:
        initial = strip_none_values(task.info["initial_state"])
        allowed = compute_allowed_services(initial, task.assertions, task.tools)
        idle = World(initial, allowed).grade(task.assertions)
        world = World(initial, allowed)
        errors = []
        calls = oracle_calls(task.name)
        for i, c in enumerate(calls, start=1):
            if c["tool"] not in task.tools:
                errors.append(f"call {i}: {c['tool']} is not in the task's tools")
                continue
            text, raised = world.call(c["tool"], c["args"])
            if raised or FAILED.search(text):
                errors.append(f"call {i} {c['tool']}: {text[:300]}")
        done = world.grade(task.assertions)
        # A plain schema lets the model leave out an argument that has a default: the call must act as if it sent it.
        # The world stamps new records with the clock and random ids, so two worlds compare by their grades.
        worlds, left_out = {"sent": World(initial, allowed), "left out": World(initial, allowed)}, 0
        for i, c in enumerate(calls, start=1):
            if c["tool"] not in task.tools:
                continue  # named above
            parameters = inspect.signature(TOOLS[c["tool"]]).parameters.items()
            defaults = {name: p.default for name, p in parameters if p.default is not inspect.Parameter.empty}
            given = {name: value for name, value in c["args"].items()
                     if name not in defaults or defaults[name] != value}
            left_out += len(defaults.keys() - given.keys())
            for label, args in (("sent", defaults | c["args"]), ("left out", given)):
                text, raised = worlds[label].call(c["tool"], args)
                if raised or FAILED.search(text):
                    errors.append(f"call {i} {c['tool']} with its defaults {label}: {text[:300]}")
        verdicts = lambda grade: (grade["partial_credit"], [r["passed"] for r in grade["assertion_results"]])
        for label, other in worlds.items():
            if verdicts(other.grade(task.assertions)) != verdicts(done):
                errors.append(f"with defaults {label}, the world grades unlike the oracle's")
        good = done["task_completed_correctly"] == 1.0 and idle["task_completed_correctly"] == 0.0 and not errors
        ok &= good
        print(f"{'ok  ' if good else 'FAIL'} {task.name:<16} oracle {done['partial_credit']:.3f} "
              f"idle {idle['partial_credit']:.3f} ({len(calls)} calls, {left_out} defaulted args sent or left out)")
        for e in errors:
            print("     ", e)
        for r in done["assertion_results"]:
            if not r["passed"]:
                print("      failed:", r["type"], json.dumps(r["params"])[:300])
    return ok


def inner(argv: list[str]) -> int:
    tasks = load_tasks()
    defs = tool_defs()
    command = argv[0] if argv and argv[0] in ("candidates", "check") else "generate"
    names = argv[1:] if command != "generate" else argv
    if command == "candidates":
        write_candidates(tasks, defs)
        print(CANDIDATES.read_text(encoding="utf-8"), end="")
        return 0
    selected = [tasks[n] for n in (names or read_candidates())]
    if command == "check":
        return 0 if check(selected) else 1
    from automationbench.tools import ALL_TOOLS

    plain = plain_defs(defs, ALL_TOOLS)
    for task in selected:
        print(write_task(task, defs))
        print(write_task(task, plain, PLAIN_OUT))
    return 0


def main() -> int:
    if os.environ.get("AB_UPSTREAM_ENV") == "1":
        return inner(sys.argv[1:])
    ensure_upstream()
    uv = os.environ.get("UV", "uv")
    cmd = [uv, "run", "--quiet", "--project", str(UPSTREAM), "--frozen", "--no-dev",
           "python", "-X", "utf8", str(Path(__file__).resolve()), *sys.argv[1:]]
    return subprocess.call(cmd, env={**os.environ, "AB_UPSTREAM_ENV": "1"})


if __name__ == "__main__":
    raise SystemExit(main())
