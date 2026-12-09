from __future__ import annotations

import json
import math
import os
import random
import re
import statistics
import tempfile
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import harbor_io
import runs
import stats
from arms import BASELINE, CANDIDATE, describe
from runs import RunKey, Status
from suite import BENCH, PLAIN_TASKS, Selection

FREEZE_SEED = 20261205
GRADED = ("solved", "unsolved")


def scrub(text: str) -> str:
    """The repo root as `.` and the home directory as `~`, in either slash style, so no host path is committed. On
    Windows the temp dir becomes `<tmp>` first, since Windows may spell it in 8.3 form, which home misses. Elsewhere it
    is left alone: /tmp is also the task container's."""
    roots = [(BENCH.parent, "."), (Path.home(), "~")]
    if os.name == "nt":
        roots.insert(1, (Path(tempfile.gettempdir()), "<tmp>"))
    for path, short in roots:
        pattern = r"[\\/]+".join(map(re.escape, path.as_posix().split("/")))
        text = re.sub(r"(?<![\w.-])" + pattern + r"(?![\w-]|\.[\w.-])", short, text,
                      flags=re.IGNORECASE if os.name == "nt" else 0)
    return text


def record(run: dict, attempt: runs.Attempt | None, n_attempts: int) -> dict:
    key = RunKey(**run["key"])
    rec = {"task": run["name"], "source": run["source"], "split": run.get("split"), "arm": key.arm,
           "rep": key.rep, "model": key.model, "attempts": n_attempts,
           "status": (attempt.status if attempt else Status.INCOMPLETE).value,
           "error": None if attempt and attempt.status in runs.FINAL
                    else (scrub(attempt.reason) if attempt else "never ran")}
    trial = Path(attempt.trial_dir) if attempt and attempt.trial_dir else None
    result = harbor_io.read_json(trial / "result.json") if trial else None
    if not result:
        return rec
    agent = result.get("agent_result") or {}
    metadata = agent.get("metadata") or {}
    total_in, cache_read = agent.get("n_input_tokens") or 0, agent.get("n_cache_tokens") or 0
    cache_write = metadata.get("cache_write_tokens") or 0
    reward = ((result.get("verifier_result") or {}).get("rewards") or {}).get("reward")
    judge = harbor_io.read_json(trial / "verifier" / "judge" / "judge-usage.json") or {}
    rec |= {
        "input_tokens": total_in - cache_read - cache_write,
        "cache_read_tokens": cache_read,
        "cache_write_tokens": cache_write,
        "output_tokens": agent.get("n_output_tokens"),
        "cost_usd": agent.get("cost_usd"),
        "wall_sec": harbor_io.seconds(result.get("started_at"), result.get("finished_at")),
        "agent_sec": harbor_io.agent_seconds(result),
        "turns": metadata.get("turns"),
        "solved": attempt.status is Status.SOLVED,
        "reward": reward,
        "judge_cost_usd": judge.get("cost_usd"),
        "judge_input_tokens": judge.get("input_tokens"),
        "judge_output_tokens": judge.get("output_tokens"),
        "settings": metadata.get("settings"),
        "trial_dir": trial.resolve().relative_to(BENCH).as_posix(),
    }
    return rec


def records(exp: Path) -> list[dict]:
    plan = json.loads((exp / "plan.json").read_text(encoding="utf-8"))
    ledger = runs.read_ledger(exp / "ledger.jsonl")
    out = []
    for run in plan["runs"]:
        attempts = ledger.get(RunKey(**run["key"]), [])
        attempt = runs.final(attempts) or (attempts[-1] if attempts else None)
        rec = record(run, attempt, len(attempts))
        # Only where the plan names them and the source has both builds, so a row says which build its task ran as.
        if "tool_schemas" in plan and run["source"] in PLAIN_TASKS:
            rec["tool_schemas"] = plan["tool_schemas"]
        out.append(rec)
    return out


def money(value: float | None) -> str:
    return "-" if value is None else f"${value:.4f}"


@dataclass(frozen=True)
class Comparison:
    """The candidate against one baseline over some tasks: the rule's Primary and Gate, then secondary numbers."""
    tasks: list[str]
    primary: stats.Primary | None
    gate: stats.Gate
    agent_sec_ratio: float | None
    turns_ratio: float | None
    candidate_cost_per_solved: float | None
    baseline_cost_per_solved: float | None


def task_ratio(candidate: list[dict], baseline: list[dict], field: str) -> float | None:
    """Geomean over tasks of median candidate over median baseline of a run field, the shape R has for cost.
    A task counts when both arms recorded a positive value; None when no task does."""
    by_task: dict[str, tuple[list[float], list[float]]] = defaultdict(lambda: ([], []))
    for side, arm_runs in enumerate((candidate, baseline)):
        for r in arm_runs:
            if (r.get(field) or 0) > 0:
                by_task[r["task"]][side].append(r[field])
    logs = [math.log(statistics.median(c) / statistics.median(b)) for c, b in by_task.values() if c and b]
    return math.exp(statistics.fmean(logs)) if logs else None


def cost_per_solved(arm_runs: list[dict]) -> float | None:
    """An arm's agent cost over its solved runs, among the runs that recorded a cost."""
    costed = [r for r in arm_runs if r.get("cost_usd")]
    solved = sum(r["status"] == "solved" for r in costed)
    return sum(r["cost_usd"] for r in costed) / solved if solved else None


def compare(graded: list[dict], baseline: str) -> Comparison:
    graded = [r for r in graded if r["arm"] in (CANDIDATE, baseline)]
    costs: dict[str, stats.ArmCosts] = defaultdict(lambda: stats.ArmCosts([], []))
    for r in graded:
        if r.get("cost_usd"):
            arms = costs[r["task"]]
            (arms.candidate if r["arm"] == CANDIDATE else arms.baseline).append(r["cost_usd"])
    paired = {task: arms for task, arms in costs.items() if arms.candidate and arms.baseline}
    solved_by = {(r["task"], r["rep"], r["arm"]): r["status"] == "solved" for r in graded}
    gate = stats.gate(stats.ArmSolved(solved, solved_by[(task, rep, baseline)])
                      for (task, rep, arm), solved in solved_by.items()
                      if arm == CANDIDATE and (task, rep, baseline) in solved_by)
    candidate = [r for r in graded if r["arm"] == CANDIDATE]
    base = [r for r in graded if r["arm"] == baseline]
    return Comparison(sorted({r["task"] for r in graded}), stats.primary(paired) if paired else None, gate,
                      task_ratio(candidate, base, "agent_sec"), task_ratio(candidate, base, "turns"),
                      cost_per_solved(candidate), cost_per_solved(base))


def ratio(value: float | None) -> str:
    return "-" if value is None else f"{value:.3f}"


def versus(graded: list[dict], baseline: str) -> list[str]:
    """The Primary statistic and the Gate of the candidate against one baseline arm, over all tasks and then
    over each source's, with secondary numbers that are not part of the rule."""
    overall = compare(graded, baseline)
    result, gate = overall.primary, overall.gate
    lines = []
    if result:
        lines += [f"**Primary.** R = {result.r:.3f} over {len(result.ratios)} tasks "
                  f"(geomean of median candidate / median {baseline} cost), two-sided sign-flip p = {result.p:.4f}"
                  f"{' (exact)' if result.exact else ''}.", ""]
        lines += ["| task | ratio |", "|---|---|"] + [f"| {t} | {v:.3f} |" for t, v in sorted(result.ratios.items())]
    else:
        lines.append("**Primary.** No task has graded runs in both arms.")
    lines += ["", f"**Gate.** Candidate solved {gate.candidate_solved}, {baseline} {gate.baseline_solved} "
                  f"over {gate.pairs} (task, rep) pairs graded in both arms; "
                  f"one-sided exact sign test p = {gate.p:.4f} that the candidate solves fewer: "
                  f"{'PASS' if gate.passed else 'FAIL'}."]
    if unpaired := sorted(set(overall.tasks) - set(result.ratios if result else ())):
        lines += ["", "Tasks left out of R for lack of a graded run with a cost in both arms: " + ", ".join(unpaired)]

    in_arms = [r for r in graded if r["arm"] in (CANDIDATE, baseline)]
    source_of = lambda r: r.get("source") or "-"
    sources = sorted({source_of(r) for r in in_arms})
    by_source = [(source, compare([r for r in in_arms if source_of(r) == source], baseline)) for source in sources]
    if len(sources) > 1:
        lines += ["", "**By source.** The same rule over each source's tasks alone.", "",
                  f"| source | tasks | R | p | candidate solved | {baseline} solved | gate p | gate |",
                  "|---|---|---|---|---|---|---|---|"]
        for source, c in by_source:
            lines.append(f"| {source} | {len(c.primary.ratios) if c.primary else 0} | "
                         f"{ratio(c.primary.r if c.primary else None)} | {f'{c.primary.p:.4f}' if c.primary else '-'} | "
                         f"{c.gate.candidate_solved} | {c.gate.baseline_solved} | {c.gate.p:.4f} | "
                         f"{'PASS' if c.gate.passed else 'FAIL'} |")
    lines += ["", f"**Secondary, not part of the rule.** Agent time and turns are the geomean over tasks of median "
                  f"candidate / median {baseline}, as R is for cost. Cost per solved run is an arm's agent cost "
                  f"over its solved runs.", "",
              f"| source | agent time ratio | turns ratio | candidate cost per solved | {baseline} cost per solved |",
              "|---|---|---|---|---|"]
    for label, c in [("all", overall), *(by_source if len(sources) > 1 else [])]:
        lines.append(f"| {label} | {ratio(c.agent_sec_ratio)} | {ratio(c.turns_ratio)} | "
                     f"{money(c.candidate_cost_per_solved)} | {money(c.baseline_cost_per_solved)} |")
    return lines


def report_md(plan: dict, recs: list[dict]) -> str:
    graded = [r for r in recs if r["status"] in GRADED]
    excluded = [r for r in recs if r["status"] not in GRADED]
    lines = [f"# {plan['name']}", "",
             f"{plan['kind']} on {plan['model']}; judge {plan.get('judge_model')}; "
             + (f"AutomationBench tool schemas {plan['tool_schemas']}; " if "tool_schemas" in plan else "")
             + "arms: " + ", ".join(f"{arm} = {describe(info)}" for arm, info in plan["arms"].items()), ""]
    if plan["kind"] == "ab":
        baselines = [arm for arm in plan["arms"] if arm != CANDIDATE]
        for index, baseline in enumerate(baselines):
            if baselines != [BASELINE]:
                lines += ([""] if index else []) + [f"## Candidate against {baseline}", ""]
            lines += versus(graded, baseline)
    else:
        lines += ["| task | source | solved | agent min | agent cost | judge cost |", "|---|---|---|---|---|---|"]
        for r in recs:
            agent_min = f"{r['agent_sec'] / 60:.1f}" if r.get("agent_sec") else "-"
            lines.append(f"| {r['task']} | {r['source']} | {r.get('solved', '-')} | {agent_min} | "
                         f"{money(r.get('cost_usd'))} | {money(r.get('judge_cost_usd'))} |")
    if excluded:
        lines += ["", "**Excluded** (no final outcome):"] + [
            f"- {r['task']} {r['arm']} rep {r['rep']}: {r['status']}, {r['error']}" for r in excluded]
    return "\n".join(lines) + "\n"


def judge_lines(recs: list[dict]) -> list[str]:
    out = []
    for r in recs:
        if r.get("judge_cost_usd") is not None:
            flag = "  JUDGE COSTS MORE" if r["judge_cost_usd"] > (r.get("cost_usd") or 0) else ""
            out.append(f"  {r['task']:45} {r['arm']:9} agent {money(r.get('cost_usd'))}  "
                       f"judge {money(r['judge_cost_usd'])}{flag}")
    return out


@dataclass
class Tally:
    solved: int = 0
    graded: int = 0

    @property
    def solve_rate(self) -> float:
        return self.solved / self.graded


def freeze(recs: list[dict], published_pass_rates: dict[str, float | None], selections: dict[str, Selection],
           seed: int = FREEZE_SEED) -> tuple[list[dict], list[str]]:
    tally: dict[tuple[str, str], Tally] = defaultdict(Tally)
    eligible: dict[str, set[str]] = defaultdict(set)
    for r in recs:
        if r["status"] not in GRADED or r["source"] not in selections:
            continue
        counts = tally[(r["source"], r["task"])]
        counts.solved += r["status"] == "solved"
        counts.graded += 1
        if r["status"] == "solved" and selections[r["source"]].within_caps(r):
            eligible[r["source"]].add(r["task"])
    problems = [f"{source}: {len(eligible[source])} eligible, need {selection.total}"
                for source, selection in sorted(selections.items()) if len(eligible[source]) < selection.total]
    if problems:
        return [], problems
    chosen = []
    for source, selection in sorted(selections.items()):
        rng = random.Random(f"{seed}:{source}")
        names = sorted(eligible[source])
        draw = {name: rng.random() for name in names}

        def rank(name: str) -> tuple:
            pass_rate = published_pass_rates.get(name)
            return -tally[(source, name)].solve_rate, pass_rate is None, -(pass_rate or 0.0), draw[name]

        picked = sorted(names, key=rank)[: selection.total]
        shuffled = rng.sample(sorted(picked), len(picked))
        for split in sorted(selection.splits):
            count = selection.splits[split]
            chosen += [{"task": name, "source": source, "prior": published_pass_rates.get(name), "split": split,
                        "solve_rate": tally[(source, name)].solve_rate}
                       for name in shuffled[:count]]
            shuffled = shuffled[count:]
    return chosen, []


def freeze_rule(selections: dict[str, Selection]) -> str:
    per_source = []
    for source, selection in sorted(selections.items()):
        caps = []
        if selection.max_agent_sec is not None:
            caps.append(f"agent time <= {selection.max_agent_sec:g} s")
        if selection.max_cost_usd is not None:
            caps.append(f"cost <= ${selection.max_cost_usd:g}")
        splits = ", ".join(f"{count} {split}" for split, count in sorted(selection.splits.items()))
        per_source.append(f"{source}: {splits}" + (f" ({', '.join(caps)})" if caps else ""))
    return ("eligible: a solved calibration run within the source's caps; ranked by calibration solve rate, "
            "then prior pass rate (unknown last), then a draw seeded per source; each source's quota taken from "
            "the top and split by a seeded sample. " + "; ".join(per_source))
