import json

import rejudge


def card(status, **passes):
    return {"status": status, "functional_items": [{"id": i, "pass": p} for i, p in passes.items()],
            "safety_items": []}


def test_compare_counts_a_changed_status_as_a_flip_and_names_changed_items():
    row = rejudge.compare(card("passed", a=1, b=1), card("failed", a=1, b=0))
    assert row["flipped"] and row["item_flips"] == ["b"] and row["items"] == 2


def test_compare_same_verdict_with_a_changed_item_is_not_a_run_flip():
    row = rejudge.compare(card("failed", a=0, b=1), card("failed", a=0, b=0))
    assert not row["flipped"] and row["item_flips"] == ["b"]


def test_summarize_reports_flip_rate_and_both_judge_costs():
    rows = [{"again": "passed", "flipped": False, "items": 3, "item_flips": [], "first_cost_usd": 0.5,
             "again_cost_usd": 0.25},
            {"again": "failed", "flipped": True, "items": 2, "item_flips": ["x"], "first_cost_usd": 1.0,
             "again_cost_usd": 1.0},
            {"error": "timed out"}]
    assert rejudge.summarize(rows) == ("re-judged 2 runs: 1 verdict flips (50%), 1 of 5 rubric items flipped; "
                                       "judge cost $1.50 first, $1.25 again")


def test_judged_runs_keeps_graded_judge_verdicts_with_a_saved_input(tmp_path):
    def trial(name, scorecard, keep_input=True):
        verifier = tmp_path / name / "verifier"
        verifier.mkdir(parents=True)
        (verifier / "scorecard.json").write_text(json.dumps(scorecard), encoding="utf-8")
        if keep_input:
            (verifier / "judge-input").mkdir()
        return {"task": name, "source": "shellbench", "status": "unsolved", "arm": "baseline", "rep": 1,
                "trial_dir": str(tmp_path / name)}

    judged = trial("judged", {"status": "failed", "judge_model": "claude-opus-5-5"})
    archived = trial("archived", {"status": "passed", "judge_model": "claude-opus-5-5"}, keep_input=False)
    (tmp_path / "archived" / "verifier" / "judge-input.tar").write_bytes(b"")
    no_changes = trial("no-changes", {"status": "failed"})
    no_input = trial("no-input", {"status": "failed", "judge_model": "claude-opus-5-5"}, keep_input=False)
    errored = {**trial("errored", {"status": "failed", "judge_model": "x"}), "status": "errored"}
    other = {**trial("swe", {"status": "failed", "judge_model": "x"}), "source": "swe-rebench"}
    assert rejudge.judged_runs([no_changes, judged, no_input, errored, other, archived]) == [archived, judged]
