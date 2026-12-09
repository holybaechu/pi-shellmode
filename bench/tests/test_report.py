import json
import os
import tempfile
from dataclasses import asdict
from pathlib import Path

import pytest

from report import freeze, record, records, report_md
from runs import Attempt, RunKey, Status
from suite import BENCH, Selection

SELECTIONS = {"a": Selection({"heldout": 3, "dev": 2}, max_agent_sec=600),
              "b": Selection({"long": 2}, max_cost_usd=3.0)}


def rec(source, task, status="solved", agent_sec=300, cost_usd=1.0):
    return {"source": source, "task": task, "status": status, "agent_sec": agent_sec, "cost_usd": cost_usd}


def calibration(n=8):
    return [rec(source, f"{source}-{i}") for source in SELECTIONS for i in range(n)]


def picked(chosen, source):
    return {t["task"] for t in chosen if t["source"] == source}


def test_freeze_fills_each_source_quota_split_by_split():
    chosen, problems = freeze(calibration(), {}, SELECTIONS)
    assert problems == []
    counts = {}
    for t in chosen:
        counts[(t["source"], t["split"])] = counts.get((t["source"], t["split"]), 0) + 1
    assert counts == {("a", "heldout"): 3, ("a", "dev"): 2, ("b", "long"): 2}


def test_freezing_one_source_picks_what_freezing_every_source_picks_for_it():
    recs = calibration() + [rec("a", "a-slow", agent_sec=900), rec("b", "b-x", status="unsolved")]
    alone, problems = freeze(recs, {}, {"a": SELECTIONS["a"]})
    assert problems == []
    assert alone == [t for t in freeze(recs, {}, SELECTIONS)[0] if t["source"] == "a"]


def test_freeze_is_seeded():
    assert freeze(calibration(), {}, SELECTIONS) == freeze(calibration(), {}, SELECTIONS)
    assert freeze(calibration(), {}, SELECTIONS, seed=1) != freeze(calibration(), {}, SELECTIONS, seed=2)


def test_freeze_ranks_by_solve_rate_then_prior_with_unknown_last():
    recs = [rec("b", "b-sure"), rec("b", "b-sure"),
            rec("b", "b-prior-0"), rec("b", "b-prior-0", status="unsolved"),
            rec("b", "b-no-prior"), rec("b", "b-no-prior", status="unsolved"),
            rec("b", "b-third"), rec("b", "b-third", status="unsolved"), rec("b", "b-third", status="unsolved")]
    priors = {"b-sure": 0.1, "b-prior-0": 0.0, "b-third": 0.99}
    chosen, problems = freeze(recs + calibration(), priors, {"b": Selection({"long": 2})})
    assert problems == []
    assert "b-sure" in picked(chosen, "b")
    chosen, _ = freeze(recs, priors, {"b": Selection({"long": 2})})
    assert picked(chosen, "b") == {"b-sure", "b-prior-0"}
    chosen, _ = freeze(recs, priors, {"b": Selection({"long": 3})})
    assert picked(chosen, "b") == {"b-sure", "b-prior-0", "b-no-prior"}


def test_freeze_breaks_full_ties_with_the_seeded_draw():
    recs = [rec("b", f"b-{i}") for i in range(6)]
    picks = {frozenset(picked(freeze(recs, {}, {"b": Selection({"long": 2})}, seed=seed)[0], "b"))
             for seed in range(20)}
    assert len(picks) > 1


def test_a_task_is_eligible_only_with_a_solved_run_within_its_source_caps():
    recs = [rec("a", "a-slow", agent_sec=601), rec("a", "a-untimed", agent_sec=None),
            rec("a", "a-unsolved", status="unsolved"), rec("a", "a-errored", status="errored"),
            rec("a", "a-at-cap", agent_sec=600),
            rec("a", "a-once", agent_sec=900), rec("a", "a-once", agent_sec=100),
            rec("b", "b-dear", cost_usd=3.01), rec("b", "b-uncosted", cost_usd=None), rec("b", "b-at-cap", cost_usd=3.0)]
    selections = {"a": Selection({"dev": 2}, max_agent_sec=600), "b": Selection({"long": 1}, max_cost_usd=3.0)}
    chosen, problems = freeze(recs, {}, selections)
    assert problems == []
    assert picked(chosen, "a") == {"a-at-cap", "a-once"}
    assert picked(chosen, "b") == {"b-at-cap"}


def test_the_solve_rate_counts_every_graded_run_and_no_errored_one():
    recs = [rec("b", "b-1"), rec("b", "b-1", status="errored"), rec("b", "b-1", status="incomplete"),
            rec("b", "b-2"), rec("b", "b-2", status="unsolved")]
    chosen, _ = freeze(recs, {}, {"b": Selection({"long": 2})})
    assert {t["task"]: t["solve_rate"] for t in chosen} == {"b-1": 1.0, "b-2": 0.5}


def test_freeze_names_every_source_short_of_its_total_even_one_the_calibration_left_out():
    recs = [rec("a", f"a-{i}") for i in range(4)]
    chosen, problems = freeze(recs, {}, SELECTIONS)
    assert chosen == []
    assert problems == ["a: 4 eligible, need 5", "b: 0 eligible, need 2"]


def test_freeze_counts_a_task_solved_in_several_reps_once():
    chosen, _ = freeze(calibration(5) + [rec("a", "a-0")], {}, SELECTIONS)
    names = [t["task"] for t in chosen]
    assert len(names) == len(set(names)) == 7


PLAN = {"name": "x", "kind": "ab", "model": "m", "judge_model": "j",
        "arms": {"baseline": {"shellmode": "abc", "commit": "0" * 40},
                 "candidate": {"shellmode": "worktree", "commit": "1" * 40}}}


def run(task, arm, rep, solved=True, cost=1.0, status=None):
    status = status or ("solved" if solved else "unsolved")
    return {"task": task, "arm": arm, "rep": rep, "status": status, "solved": solved, "cost_usd": cost,
            "error": "boom" if status == "errored" else None}


def gate_line(candidate, baseline, pairs, p, verdict):
    return (f"Candidate solved {candidate}, baseline {baseline} over {pairs} (task, rep) pairs graded in both arms; "
            f"one-sided exact sign test p = {p} that the candidate solves fewer: {verdict}.")


def test_the_gate_counts_only_reps_graded_in_both_arms():
    recs = [run("t1", arm, 1) for arm in ("candidate", "baseline")]
    recs += [run("t2", "candidate", 1), run("t2", "baseline", 1, status="errored")]
    text = report_md(PLAN, recs)
    assert "over 1 tasks" in text
    assert gate_line(1, 1, 1, "1.0000", "PASS") in text


def test_an_error_in_one_arm_drops_that_rep_from_both_sides_of_the_gate():
    recs = [run("t", "baseline", rep) for rep in (1, 2, 3)]
    recs += [run("t", "candidate", 1), run("t", "candidate", 2, status="errored"),
             run("t", "candidate", 3, status="errored")]
    assert gate_line(1, 1, 1, "1.0000", "PASS") in report_md(PLAN, recs)


def test_a_timeout_that_recorded_no_cost_still_counts_as_unsolved_in_the_gate():
    recs = [run(task, "baseline", 1) for task in ("t1", "t2", "t3")]
    recs += [run("t1", "candidate", 1), run("t2", "candidate", 1, solved=False, cost=None),
             run("t3", "candidate", 1, solved=False, cost=0.0)]
    text = report_md(PLAN, recs)
    assert gate_line(1, 3, 3, "0.2500", "PASS") in text
    assert "left out of R for lack of a graded run with a cost in both arms: t2, t3" in text


def test_the_gate_fails_when_five_reps_lose_a_solve():
    recs = []
    for task in ("t1", "t2", "t3", "t4", "t5"):
        for rep in (1, 2):
            recs += [run(task, "baseline", rep), run(task, "candidate", rep, solved=rep == 1)]
    assert gate_line(5, 10, 10, "0.0312", "FAIL") in report_md(PLAN, recs)


def test_the_gate_fails_when_two_tasks_go_from_three_of_three_to_none():
    recs = []
    for task in ("t1", "t2", "t3"):
        for rep in (1, 2, 3):
            recs += [run(task, "baseline", rep), run(task, "candidate", rep, solved=task == "t3")]
    assert gate_line(3, 9, 9, "0.0156", "FAIL") in report_md(PLAN, recs)


def test_a_win_and_a_loss_in_one_task_both_count_in_the_gate():
    recs = [run("t", "baseline", 1), run("t", "candidate", 1, solved=False),
            run("t", "baseline", 2, solved=False), run("t", "candidate", 2)]
    assert gate_line(1, 1, 2, "0.7500", "PASS") in report_md(PLAN, recs)


def test_ab_report_states_the_primary_statistic_and_the_gate():
    recs = []
    for task, (cand, base) in {"t1": (1.0, 2.0), "t2": (2.0, 1.0), "t3": (1.0, 4.0)}.items():
        recs += [run(task, "candidate", 1, cost=cand), run(task, "baseline", 1, cost=base)]
    recs.append({"task": "t4", "arm": "candidate", "rep": 1, "status": "errored", "error": "boom"})
    text = report_md(PLAN, recs)
    assert f"R = {2 ** (-2 / 3):.3f} over 3 tasks" in text
    assert "p = 0.7500 (exact)" in text
    assert gate_line(3, 3, 3, "1.0000", "PASS") in text
    assert "t4 candidate rep 1: errored, boom" in text


def test_with_two_baselines_the_report_compares_the_candidate_with_each_under_its_own_heading():
    plan = {"name": "x", "kind": "ab", "model": "m", "judge_model": "j",
            "arms": {"codemode": {"pi": "codemode", "settings": {"defaultTools": ["+codemode"]}},
                     "default": {"pi": "default", "settings": {}},
                     "candidate": {"shellmode": "main", "commit": "1" * 40}}}
    recs = []
    for task, (cand, codemode, default) in {"t1": (1.0, 2.0, 4.0), "t2": (2.0, 1.0, 4.0)}.items():
        recs += [run(task, "candidate", 1, cost=cand), run(task, "codemode", 1, solved=False, cost=codemode),
                 run(task, "default", 1, cost=default)]
    text = report_md(plan, recs)
    assert "arms: codemode = pi:codemode, default = pi:default, candidate = main (111111111111)\n" in text
    codemode, default = text.split("\n## Candidate against codemode\n")[1].split("\n## Candidate against default\n")
    assert "R = 1.000 over 2 tasks (geomean of median candidate / median codemode cost)" in codemode
    assert "Candidate solved 2, codemode 0 over 2 (task, rep) pairs graded in both arms" in codemode
    assert f"R = {(1 / 4 * 2 / 4) ** 0.5:.3f} over 2 tasks (geomean of median candidate / median default cost)" in default
    assert "Candidate solved 2, default 2 over 2 (task, rep) pairs graded in both arms" in default


def error_of(reason: str) -> str:
    key = RunKey("shellbench:t1", "candidate", 1, "m")
    return record({"key": asdict(key), "name": "t1", "source": "shellbench"},
                  Attempt(key, 1, Status.ERRORED, reason), 1)["error"]


def test_a_run_error_names_no_host_path():
    home, repo = Path.home(), str(BENCH.parent)
    reason = (f"FileNotFoundError: [Errno 2] No such file or directory: {os.path.join(repo, 'bench', 'runs')!r}; "
              f"{home.as_posix()}/.pi/token, {repo[0].swapcase()}{repo[1:]}\\bench")
    assert error_of(reason) == (f"FileNotFoundError: [Errno 2] No such file or directory: "
                                f"{os.path.join('.', 'bench', 'runs')!r}; ~/.pi/token, .\\bench")
    assert error_of(f"cwd is {home}.") == "cwd is ~."


@pytest.mark.skipif(os.name != "nt", reason="Windows may spell the temp dir in 8.3 form, which home misses")
def test_a_run_error_names_no_temp_dir_however_windows_spells_it():
    reason = f"OSError: cannot open {os.path.join(tempfile.gettempdir(), 'harbor', 'job.log')}"
    assert error_of(reason) == f"OSError: cannot open {os.path.join('<tmp>', 'harbor', 'job.log')}"


def test_a_temp_path_inside_a_task_container_stays_as_it_is():
    assert error_of("tar: /tmp/3f2a9c.tar: Cannot open") == "tar: /tmp/3f2a9c.tar: Cannot open"


def shellmode_arm(ref: str) -> dict:
    return {"shellmode": ref, "commit": ref}


COMMITTED = {
    "ab-heldout-sonnet-5-5-shorter-section": {
        "kind": "ab", "model": "claude-sonnet-5-5", "judge_model": "claude-sonnet-5-5",
        "arms": {"baseline": shellmode_arm("ed91335c0d72594ff3abccec333a7dbc393a6a24"),
                 "candidate": shellmode_arm("d2dd43d3f1d61b939e20a1d7a038bc9468654371")}},
    "aa-heldout-sonnet-5-5-20261206": {
        "kind": "ab", "model": "claude-sonnet-5-5", "judge_model": "claude-sonnet-5-5",
        "arms": {"baseline": shellmode_arm("cb96996ee773b4de0bcb6b44e83315c1117361c7"),
                 "candidate": shellmode_arm("cb96996ee773b4de0bcb6b44e83315c1117361c7")}},
    "calibrate-sonnet-5-5-20261206-long": {
        "kind": "calibrate", "model": "claude-sonnet-5-5", "judge_model": "claude-sonnet-5-5",
        "arms": {"baseline": {"shellmode": "main", "commit": "cb96996ee773"}}},
}


@pytest.mark.parametrize("name", COMMITTED)
def test_a_one_baseline_report_reads_as_the_committed_one(name):
    results = BENCH / "results" / name
    recs = [json.loads(line) for line in (results / "runs.jsonl").read_text(encoding="utf-8").splitlines()]
    plan = {"name": name, **COMMITTED[name]}
    assert report_md(plan, recs) == (results / "report.md").read_text(encoding="utf-8")


def test_the_report_header_names_the_plans_tool_schemas():
    text = report_md(PLAN | {"tool_schemas": "plain"}, [])
    assert text.splitlines()[2].startswith("ab on m; judge j; AutomationBench tool schemas plain; arms: baseline = ")


def test_a_record_names_the_plans_tool_schemas_only_for_a_source_built_both_ways(tmp_path):
    planned = [{"key": {"task": f"{source}:t", "arm": "candidate", "rep": 1, "model": "m"}, "source": source,
                "name": "t", "split": "heldout"} for source in ("automationbench", "shellbench")]
    for name, plan in (("plain", {"runs": planned, "tool_schemas": "plain"}), ("old", {"runs": planned})):
        (tmp_path / name).mkdir()
        (tmp_path / name / "plan.json").write_text(json.dumps(plan), encoding="utf-8")
    assert [rec.get("tool_schemas") for rec in records(tmp_path / "plain")] == ["plain", None]
    assert all("tool_schemas" not in rec for rec in records(tmp_path / "old"))
