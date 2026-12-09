import json
import os
import shutil
import subprocess

import pytest

import cli
import pack
import suite
from cli import pick, prompt_size_line
from suite import Task

MODEL = ["--model", "claude-sonnet-5-5"]
UNFETCHED = {"source": "shellbench", "task": "no-such-task", "split": "heldout", "task_digest": "sha256:0",
             "image": None, "image_digest": None}


def test_the_prompt_size_line_shows_both_arms_and_the_signed_difference():
    line = prompt_size_line("shellbench:t1", {"baseline": ("main", 41_210), "candidate": ("worktree", 39_877)})
    assert line == ("shellbench:t1: baseline main 41,210 chars, candidate worktree 39,877 chars, "
                    "candidate - baseline -1,333 chars")


def test_an_arm_that_sent_no_request_shows_a_dash_instead_of_failing_the_report():
    line = prompt_size_line("swe-rebench:t2", {"baseline": ("main", None), "candidate": ("worktree", 39_877)})
    assert line == ("swe-rebench:t2: baseline main - chars, candidate worktree 39,877 chars, "
                    "candidate - baseline - chars")


def test_the_prompt_size_line_shows_every_arm_and_the_candidate_less_each_baseline():
    line = prompt_size_line("shellbench:t1", {"codemode": ("pi:codemode", 12_000), "default": ("pi:default", None),
                                              "candidate": ("worktree", 39_877)})
    assert line == ("shellbench:t1: codemode pi:codemode 12,000 chars, default pi:default - chars, "
                    "candidate worktree 39,877 chars, candidate - codemode +27,877 chars, candidate - default - chars")


def test_ab_picks_one_split_and_only_the_named_sources():
    tasks = [{"task": "a", "split": "heldout", "source": "automationbench"},
             {"task": "b", "split": "heldout", "source": "shellbench"},
             {"task": "c", "split": "dev", "source": "automationbench"}]
    assert [t["task"] for t in pick(tasks, "heldout", ["automationbench"])] == ["a"]
    assert [t["task"] for t in pick(tasks, "heldout", None)] == ["a", "b"]


def ab_argv(tmp_path, monkeypatch, tasks):
    monkeypatch.setattr(cli, "FROZEN", tmp_path / "frozen.json")
    (tmp_path / "frozen.json").write_text(json.dumps({"tasks": tasks}), encoding="utf-8")
    (tmp_path / "prereg.md").write_text("", encoding="utf-8")
    return ["ab", "--baseline", "main", "--split", "heldout", "--prereg", str(tmp_path / "prereg.md"), *MODEL]


@pytest.mark.parametrize("baselines, refusal", [
    (["pi:nope"], "pi:nope: no such preset; known: pi:default, pi:codemode, pi:direct"),
    (["main", "pi:codemode"], "main: with several baselines, name each one as name=spec"),
    (["a=main", "a=pi:codemode"], "a: two baselines have this name"),
    (["candidate=main"], "candidate: an arm name matches [a-z][a-z0-9-]* and is not candidate"),
])
def test_ab_refuses_baselines_it_cannot_name_or_run_before_anything_else(tmp_path, monkeypatch, capsys, baselines,
                                                                          refusal):
    argv = ab_argv(tmp_path, monkeypatch, [UNFETCHED])
    assert cli.main([*argv, "--baseline", *baselines]) == 1
    assert capsys.readouterr().out == f"refusing: {refusal}\n"


def test_a_stock_arm_plans_its_preset_settings_and_exposure_and_packs_nothing(tmp_path):
    planned = cli.plan_arms(tmp_path, {"codemode": "pi:codemode", "default": "pi:default", "direct": "pi:direct"})
    assert planned == {"codemode": {"pi": "codemode", "exposure": None,
                                    "settings": {"defaultTools": ["+codemode"], "codemode": {"mode": "only"}}},
                       "default": {"pi": "default", "settings": {}, "exposure": None},
                       "direct": {"pi": "direct", "settings": {}, "exposure": "direct"}}
    assert list(tmp_path.iterdir()) == []


def test_with_one_baseline_the_arms_take_turns_going_first_as_before():
    orders = [cli.arm_order(["candidate", "baseline"], index, rep) for rep in (1, 2) for index in range(3)]
    assert orders == [["baseline", "candidate"], ["candidate", "baseline"], ["baseline", "candidate"],
                      ["candidate", "baseline"], ["baseline", "candidate"], ["candidate", "baseline"]]


def test_with_two_baselines_each_arm_goes_first_once_in_three_tasks_and_once_in_three_reps():
    arms = ["candidate", "codemode", "default"]
    assert [cli.arm_order(arms, index, 1) for index in range(3)] == [
        ["codemode", "default", "candidate"], ["default", "candidate", "codemode"],
        ["candidate", "codemode", "default"]]
    assert [cli.arm_order(arms, 0, rep)[0] for rep in (1, 2, 3)] == ["codemode", "default", "candidate"]


def test_ab_refuses_a_pick_with_no_frozen_tasks(tmp_path, monkeypatch, capsys):
    argv = ab_argv(tmp_path, monkeypatch, [UNFETCHED])
    assert cli.main([*argv, "--sources", "automationbench"]) == 1
    assert capsys.readouterr().out == "no heldout tasks from automationbench in bench/frozen.json\n"


def test_ab_refuses_frozen_tasks_that_are_not_fetched(tmp_path, monkeypatch, capsys):
    assert cli.main(ab_argv(tmp_path, monkeypatch, [UNFETCHED])) == 1
    assert capsys.readouterr().out == "not fetched: no-such-task. Run `fetch` first.\n"


def test_calibrate_plans_a_task_or_source_named_twice_once(capsys):
    swe = suite.candidates("swe-rebench")
    assert cli.main(["calibrate", *MODEL, "--tasks", swe[0].key, swe[0].key]) == 0
    assert capsys.readouterr().out.startswith("1 runs: 1 swe-rebench\n")
    assert cli.main(["calibrate", *MODEL, "--sources", "swe-rebench", "swe-rebench"]) == 0
    assert capsys.readouterr().out.startswith(f"swe-rebench: {len(swe)} candidates\n{len(swe)} runs: ")


def test_a_missing_token_file_ends_the_launch_with_a_message(tmp_path, monkeypatch):
    monkeypatch.setattr(cli, "RUNS", tmp_path / "runs")
    key = suite.candidates("swe-rebench")[0].key
    with pytest.raises(SystemExit, match="cannot read the token file"):
        cli.main(["calibrate", *MODEL, "--tasks", key, "--yes", "--token-file", str(tmp_path / "missing")])
    assert not (tmp_path / "runs").exists()


def test_oracle_names_only_names_that_match_no_candidate(capsys):
    assert cli.main(["oracle", "shellbench", "--only", "no-such-task"]) == 1
    assert capsys.readouterr().out == "not shellbench candidates: no-such-task\n"


def test_oracle_prints_a_dash_for_a_missing_result_and_an_unknown_image(tmp_path, capsys):
    assert cli.print_oracle(tmp_path, [Task("swe-rebench", "no-such-task")], verified=True) == 1
    assert capsys.readouterr().out == f"  {'no-such-task':45} {'MISSING':24} wall -  image - MB compressed  -\n"


def test_a_named_experiment_that_does_not_exist_exits_with_a_message(tmp_path, monkeypatch):
    monkeypatch.setattr(cli, "RUNS", tmp_path)
    (tmp_path / "night").mkdir()
    for name in ("night", "nope"):
        with pytest.raises(SystemExit, match=f"^{name}: no such experiment under bench/runs$"):
            cli.main(["stop", name])
    assert list(tmp_path.rglob("*")) == [tmp_path / "night"]


def test_the_default_experiment_is_the_newest_launched_not_the_last_touched(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(cli, "RUNS", tmp_path)
    for name, launched in (("c1", 1000), ("c2", 2000)):
        (tmp_path / name).mkdir()
        (tmp_path / name / "plan.json").write_text("{}", encoding="utf-8")
        os.utime(tmp_path / name / "plan.json", (launched, launched))
        os.utime(tmp_path / name, (launched, launched))
    os.utime(tmp_path / "c1", (3000, 3000))  # a first report written in c1
    assert cli.main(["stop"]) == 0
    assert capsys.readouterr().out.startswith("c2: asked the supervisor to stop")


def test_the_worktree_diff_stat_covers_every_shipped_file_untracked_ones_too(tmp_path, monkeypatch):
    repo = tmp_path / "repo"
    (repo / "src").mkdir(parents=True)
    (repo / "docs").mkdir()
    (tmp_path / "gitconfig").write_text("")
    isolated = {**os.environ, "GIT_CONFIG_GLOBAL": str(tmp_path / "gitconfig"), "GIT_CONFIG_NOSYSTEM": "1"}

    def git(*args):
        subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, env=isolated)

    git("init", "-q")
    files = {"package.json": json.dumps({"name": "pi-shellmode", "files": ["src", "README.md"]}) + "\n",
             "src/index.ts": "export {};\n", "README.md": "# a\n", "docs/notes.md": "a\n"}
    for path, text in files.items():
        (repo / path).write_bytes(text.encode())
    git("add", "-A")
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base")
    (repo / "README.md").write_bytes(b"# readme changed\n")
    (repo / "docs" / "notes.md").write_bytes(b"notes changed\n")
    (repo / "src" / "new.ts").write_bytes(b"export {};\n")

    monkeypatch.setattr(pack, "REPO", repo)
    stat = cli.plan_arms(tmp_path / "exp", {"candidate": pack.WORKTREE})["candidate"]["diff_stat"]
    assert "README.md" in stat and "src/new.ts" in stat and "docs" not in stat


@pytest.fixture
def plain_heldout(tmp_path, monkeypatch):
    """One frozen held-out AutomationBench task, built with upstream's schemas and plain ones."""
    from harbor.publisher.packager import Packager

    monkeypatch.setitem(suite.LOCAL_TASKS, "automationbench", tmp_path / "tasks")
    monkeypatch.setitem(suite.PLAIN_TASKS, "automationbench", tmp_path / "tasks-plain")
    monkeypatch.setattr(cli, "RUNS", tmp_path / "runs")
    tools = {"tools": [{"name": "find", "parameters": {"properties": {"q": {}, "n": {"default": 5}},
                                                       "required": ["q", "n"]}}]}
    for root, required in (("tasks", ["q", "n"]), ("tasks-plain", ["q"])):
        tools["tools"][0]["parameters"]["required"] = required
        (tmp_path / root / "t" / suite.TOOLS_FILE).parent.mkdir(parents=True)
        (tmp_path / root / "t" / suite.TOOLS_FILE).write_text(json.dumps(tools), encoding="utf-8")
        (tmp_path / root / "t" / "task.toml").write_text("", encoding="utf-8")
    digest = "sha256:" + Packager.compute_content_hash(tmp_path / "tasks" / "t")[0]
    (tmp_path / "token").write_text("sk-ant-oat01-test", encoding="utf-8")
    task = {"source": "automationbench", "task": "t", "split": "heldout", "task_digest": digest, "image": None,
            "image_digest": None}
    return [*ab_argv(tmp_path, monkeypatch, [task]), "--baseline", "pi:default", "--candidate", "pi:direct",
            "--token-file", str(tmp_path / "token"), "--tool-schemas", "plain"]


def test_ab_on_the_plain_build_plans_the_frozen_tasks_and_records_the_tool_schemas(tmp_path, monkeypatch, capsys,
                                                                                   plain_heldout):
    started = []
    monkeypatch.setattr(cli, "start", lambda exp, plan: started.append(plan) or 0)
    assert cli.main([*plain_heldout, "--yes"]) == 0
    assert "AutomationBench tool schemas: plain\n" in capsys.readouterr().out
    [plan] = started
    assert plan["tool_schemas"] == "plain"
    assert {run["name"] for run in plan["runs"]} == {"t"}


def test_ab_on_the_plain_build_refuses_one_that_is_not_the_frozen_task_with_fewer_parameters_required(
        tmp_path, monkeypatch, capsys, plain_heldout):
    (tmp_path / "tasks-plain" / "t" / "task.toml").write_text("[agent]", encoding="utf-8")
    assert cli.main(plain_heldout) == 1
    assert capsys.readouterr().out == ("refusing: tasks changed since the freeze\n"
                                       "  t: task.toml differs beyond the required parameters\n")


def test_ab_on_upstreams_build_records_it_and_needs_no_plain_build(tmp_path, monkeypatch, plain_heldout):
    started = []
    monkeypatch.setattr(cli, "start", lambda exp, plan: started.append(plan) or 0)
    shutil.rmtree(tmp_path / "tasks-plain")
    assert cli.main([*plain_heldout, "--tool-schemas", "upstream", "--yes"]) == 0
    assert started[0]["tool_schemas"] == "upstream"


def test_ab_on_the_plain_build_needs_the_upstream_build_it_is_checked_against(tmp_path, capsys, plain_heldout):
    shutil.rmtree(tmp_path / "tasks")
    assert cli.main(plain_heldout) == 1
    assert capsys.readouterr().out == "not fetched: t. Run `fetch` first.\n"


def test_ab_refuses_plain_tool_schemas_when_no_picked_task_has_a_plain_build(tmp_path, monkeypatch, capsys):
    assert cli.main([*ab_argv(tmp_path, monkeypatch, [UNFETCHED]), "--tool-schemas", "plain"]) == 1
    assert capsys.readouterr().out == "refusing: --tool-schemas plain, and no picked task has a plain build\n"


def test_dry_runs_the_build_that_tool_schemas_names(tmp_path, monkeypatch):
    import dry

    monkeypatch.setitem(suite.LOCAL_TASKS, "automationbench", tmp_path / "tasks")
    monkeypatch.setitem(suite.PLAIN_TASKS, "automationbench", tmp_path / "tasks-plain")
    for root in ("tasks", "tasks-plain"):
        (tmp_path / root / "finance-4060").mkdir(parents=True)
        (tmp_path / root / "finance-4060" / "task.toml").write_text("", encoding="utf-8")
    ran = []
    monkeypatch.setattr(cli, "plan_arms", lambda root, specs: {})
    monkeypatch.setattr(dry, "run", lambda tasks, *args, **kwargs: ran.extend(tasks) or [])
    argv = ["dry", "--baseline", "pi:default", "--tasks", "automationbench:finance-4060", "--judge-task", ""]
    assert cli.main([*argv, "--tool-schemas", "plain"]) == 0
    assert cli.main(argv) == 0
    assert [task.local_dir.parent.name for task in ran] == ["tasks-plain", "tasks"]


def test_ab_on_the_plain_build_refuses_frozen_tasks_built_only_with_upstreams_schemas(tmp_path, capsys,
                                                                                     plain_heldout):
    shutil.rmtree(tmp_path / "tasks-plain")
    assert cli.main(plain_heldout) == 1
    assert capsys.readouterr().out == "not fetched: t. Run `fetch` first.\n"
