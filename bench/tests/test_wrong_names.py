import json

from wrong_names import fisher_one_sided, main, missing_required, not_json, wrong_names


def step(text: str) -> dict:
    return {"observation": {"results": [{"content": text}]}}


def test_unknown_tools_and_missing_tool_shaped_commands_count():
    trajectory = {"steps": [step('unknown tool "mcp__zapier". Run tool --list'),
                            step("bash: line 1: google_drive_find_multiple_files: command not found"),
                            step("bash: line 1: jq: command not found")]}
    assert wrong_names(trajectory) == ["mcp__zapier", "google_drive_find_multiple_files"]


def test_powershell_wording_counts_too():
    text = "salesforce_query: The term 'salesforce_query' is not recognized as a name of a cmdlet"
    assert wrong_names({"steps": [step(text)]}) == ["salesforce_query"]


def test_fisher_is_the_chance_of_this_few_candidate_hits():
    assert abs(fisher_one_sided(0, 2, 2, 2) - 1 / 6) < 1e-12
    assert fisher_one_sided(2, 2, 0, 2) == 1.0


def test_the_commands_tools_hang_off_count_when_missing():
    trajectory = {"steps": [step("bash: line 1: zapier: command not found"), step("bash: line 1: pi: command not found")]}
    assert wrong_names(trajectory) == ["zapier", "pi"]


def test_refused_calls_count_each_missing_required_line():
    text = "find_files: missing required --info, --title\nget_rows: missing required --range\n\nCommand exited with code 2"
    assert missing_required({"steps": [step(text), step("missing required in prose does not count")]}) == 2


def test_an_unknown_group_counts():
    text = 'unknown group "google_drive_find_multiple_files"\nGroups: tools, zapier'
    assert wrong_names({"steps": [step(text)]}) == ["google_drive_find_multiple_files"]


def test_refused_calls_count_each_flag_value_that_was_not_json():
    text = "find_files: --title expects JSON, got cash\nfind_files: --title expects JSON, got cash\n\nCommand exited with code 2"
    assert not_json({"steps": [step(text), step("it expects JSON, got nothing")]}) == 2


def experiment(tmp_path, rows: list[dict]) -> str:
    (tmp_path / "results" / "ab").mkdir(parents=True)
    (tmp_path / "results" / "ab" / "runs.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    for r in rows:
        if r.get("trial_dir"):
            agent = tmp_path / r["trial_dir"] / "agent"
            agent.mkdir(parents=True)
            (agent / "trajectory.json").write_text(json.dumps({"steps": [step('unknown tool "mcp__zapier"')]}), encoding="utf-8")
    return str(tmp_path / "runs" / "ab")


def run(task: str, status: str, **extra) -> dict:
    return {"task": task, "source": "automationbench", "arm": "candidate", "rep": 0, "status": status} | extra


def test_only_graded_runs_count(tmp_path, capsys):
    main([experiment(tmp_path, [run("t1", "unsolved", trial_dir="runs/ab/job/t1"),
                                run("t2", "limited", trial_dir="runs/ab/job/t2")])])
    assert "ab candidate: 1 of 1 runs;" in capsys.readouterr().out


def test_a_run_without_a_trial_dir_is_skipped(tmp_path, capsys):
    main([experiment(tmp_path, [run("t1", "solved", trial_dir="runs/ab/job/t1"), run("t2", "solved")])])
    assert "ab candidate: 1 of 1 runs;" in capsys.readouterr().out
