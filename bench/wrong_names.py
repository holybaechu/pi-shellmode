"""Runs whose shell calls named a tool that does not exist, per arm, and a one-sided Fisher test across experiments.
Also each arm's calls that Shellmode refused for a missing required flag, or for a flag value that was not JSON.

A call names a missing tool when its output has Shellmode's `unknown tool "<name>"` or `unknown group "<name>"`, or
the shell's `command not found` or `is not recognized` for a tool-shaped word: one with an underscore, one that starts
with `mcp`, or a command that Shellmode's tools hang off in one version or another (`tool`, `pi`, `shellmode`, and
AutomationBench's server `zapier`). Programs that are merely missing, such as `jq`, do not count.

    uv run --project bench python bench/wrong_names.py bench/runs/<experiment> [...]
"""
import json
import re
import sys
from math import comb
from pathlib import Path
from typing import NamedTuple

from report import GRADED

UNKNOWN = re.compile(r'unknown (?:tool|group) "([^"]+)"')
MISSING = re.compile(r"(?:^|[\s:])([\w.-]+): command not found|'([\w.-]+)' is not recognized|The term '([\w.-]+)' is not recognized")
REQUIRED = re.compile(r"^\S+: missing required ", re.M)
NOT_JSON = re.compile(r"^\S+: --\S+ expects JSON, got ", re.M)
COMMANDS = {"tool", "pi", "shellmode", "zapier"}


class Run(NamedTuple):
    task: str
    rep: int
    names: list[str]
    missing_required: int
    not_json: int


def tool_shaped(word: str) -> bool:
    return "_" in word or word.startswith("mcp") or word in COMMANDS


def outputs(trajectory: dict) -> list[str]:
    return [str(result.get("content", "")) for step in trajectory.get("steps", [])
            for result in (step.get("observation") or {}).get("results") or []]


def missing_required(trajectory: dict) -> int:
    """How many of a run's tool calls Shellmode refused for a missing required flag."""
    return sum(len(REQUIRED.findall(text)) for text in outputs(trajectory))


def not_json(trajectory: dict) -> int:
    """How many of a run's tool calls Shellmode refused for a flag value that should have been JSON."""
    return sum(len(NOT_JSON.findall(text)) for text in outputs(trajectory))


def wrong_names(trajectory: dict) -> list[str]:
    """The missing names a run's shell calls used, in order."""
    names = []
    for text in outputs(trajectory):
        names += UNKNOWN.findall(text)
        names += [word for groups in MISSING.findall(text) for word in groups if word and tool_shaped(word)]
    return names


def fisher_one_sided(candidate_hits: int, candidate_n: int, baseline_hits: int, baseline_n: int) -> float:
    """P of the candidate having this few hits or fewer, given the hits of both arms together (hypergeometric)."""
    hits, n = candidate_hits + baseline_hits, candidate_n + baseline_n
    return sum(comb(hits, k) * comb(n - hits, candidate_n - k) for k in range(0, candidate_hits + 1)) / comb(n, candidate_n)


def count(experiment: Path) -> dict[str, list[Run]]:
    """Per arm, every graded AutomationBench run."""
    runs: dict[str, list[Run]] = {"baseline": [], "candidate": []}
    results = experiment.parent.parent / "results" / experiment.name / "runs.jsonl"
    for line in results.open(encoding="utf-8"):
        run = json.loads(line)
        if run["source"] != "automationbench" or run["status"] not in GRADED or not run.get("trial_dir"):
            continue
        trial = experiment / run["trial_dir"].split("/", 2)[2] / "agent" / "trajectory.json"
        trajectory = json.loads(trial.read_text(encoding="utf-8")) if trial.is_file() else {}
        runs[run["arm"]].append(Run(run["task"], run["rep"], wrong_names(trajectory), missing_required(trajectory), not_json(trajectory)))
    return runs


def main(paths: list[str]) -> None:
    totals = {"baseline": [0, 0], "candidate": [0, 0]}
    for path in paths:
        experiment = Path(path)
        for arm, runs in count(experiment).items():
            hits = [run for run in runs if run.names]
            totals[arm][0] += len(hits)
            totals[arm][1] += len(runs)
            required = sum(run.missing_required for run in runs)
            json_values = sum(run.not_json for run in runs)
            print(f"{experiment.name} {arm}: {len(hits)} of {len(runs)} runs; refused calls: {required} missing a required flag, "
                  f"{json_values} with a value that was not JSON")
            for run in hits:
                print(f"  {run.task} r{run.rep}: {', '.join(sorted(set(run.names)))}")
    (ch, cn), (bh, bn) = totals["candidate"], totals["baseline"]
    print(f"all: candidate {ch} of {cn}, baseline {bh} of {bn}; one-sided Fisher p = {fisher_one_sided(ch, cn, bh, bn):.4f}")


if __name__ == "__main__":
    main(sys.argv[1:])
