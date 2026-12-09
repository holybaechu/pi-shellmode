import functools
import json
import os
import threading
from dataclasses import asdict
from pathlib import Path
from types import SimpleNamespace

import pytest
from harbor.models.job.config import JobConfig
from harbor.models.trial.error_policy import policy_for
from harbor.trial.trial import Trial

import harbor_io
import runs
import suite
import supervisor
from runs import RunKey, Status, Verdict

KEY = RunKey("shellbench:t1", "baseline", 1, "claude-sonnet-5-5")


class Proc:
    pid = 999_999
    returncode = 1

    def poll(self):
        return self.returncode


class Clock:
    at = 1_000.0

    def __call__(self) -> float:
        return self.at


@pytest.fixture
def clock(monkeypatch):
    clock = Clock()
    monkeypatch.setattr(supervisor, "now", clock)
    return clock


@pytest.fixture
def sup(tmp_path, monkeypatch, clock):
    monkeypatch.setattr(supervisor, "kill_tree", lambda pid: None)
    monkeypatch.setattr(supervisor, "remove_containers", lambda job_dir: None)
    plan = {"model": "claude-sonnet-5-5", "runs": [{"key": asdict(KEY), "source": "shellbench", "name": "t1"}]}
    (tmp_path / "plan.json").write_text(json.dumps(plan))
    return supervisor.Supervisor(tmp_path)


def attempt(sup, n=1, error=None, reward=0.0) -> None:
    jobs_dir = sup.exp / "attempts" / KEY.slug / str(n)
    trial = jobs_dir / "job" / "t1__abc"
    (trial / "agent" / "pi" / "sessions").mkdir(parents=True)
    (trial / "result.json").write_text(json.dumps({"verifier_result": {"rewards": {"reward": reward}}}))
    message = {"role": "assistant", "content": [], "stopReason": "error" if error else "stop", "errorMessage": error}
    (trial / "agent" / "pi" / "sessions" / "s.jsonl").write_text(json.dumps({"type": "message", "message": message}))
    sup.children[KEY] = {"proc": Proc(), "n": n, "job_dir": jobs_dir, "output": (sup.exp / f"out{n}").open("w"),
                         "started": 0.0, "cap": 10.0}


def last_status(sup) -> Status:
    return runs.read_ledger(sup.exp / "ledger.jsonl")[KEY][-1].status


def test_a_limit_with_a_reset_pauses_the_queue_until_a_minute_after_it(sup):
    attempt(sup, error="429 rate_limit_error: Please try again in 10 minutes")
    sup.finish(KEY)
    assert last_status(sup) is Status.LIMITED
    assert sup.state["paused_until"] == 1_000 + 600 + 60


def test_limits_without_a_reset_back_off_longer_each_time_until_a_run_finishes(sup, clock):
    attempt(sup, 1, error="529 overloaded_error")
    sup.finish(KEY)
    assert sup.state["paused_until"] == 1_000 + 300
    clock.at = 1_400.0
    attempt(sup, 2, error="529 overloaded_error")
    sup.finish(KEY)
    assert sup.state["paused_until"] == 1_400 + 600
    attempt(sup, 3, reward=1.0)
    sup.finish(KEY)
    assert last_status(sup) is Status.SOLVED
    assert sup.state["limits_in_a_row"] == 0


def test_runs_in_flight_hitting_the_same_limit_do_not_lengthen_the_pause(sup):
    for n in (1, 2, 3):
        attempt(sup, n, error="529 overloaded_error")
        sup.finish(KEY)
    assert sup.state["limits_in_a_row"] == 1
    assert sup.state["paused_until"] == 1_000 + 300


def test_a_refused_credential_halts_the_queue(sup):
    attempt(sup, error="401 authentication_error: invalid bearer token")
    sup.finish(KEY)
    assert last_status(sup) is Status.FATAL
    assert "credential refused" in sup.state["halted"]


def test_the_watchdog_ends_a_run_past_its_wall_cap_as_errored(sup):
    attempt(sup, reward=1.0)
    sup.children[KEY]["proc"].returncode = None
    sup.watch()
    attempts = runs.read_ledger(sup.exp / "ledger.jsonl")[KEY]
    assert attempts[-1].status is Status.ERRORED
    assert "wall cap" in attempts[-1].reason
    assert KEY not in sup.children


def test_a_run_whose_files_sit_unchanged_for_45_min_keeps_running_inside_its_wall_cap(tmp_path, monkeypatch, clock):
    # Harbor copies the agent's logs to the host only when the agent ends, so a working agent
    # changes nothing in its attempt dir until then.
    key = RunKey("terminal-bench:layout-config-recreation2", "baseline", 1, "claude-sonnet-5-5")
    plan = {"model": "claude-sonnet-5-5",
            "runs": [{"key": asdict(key), "source": "terminal-bench", "name": "layout-config-recreation2"}]}
    (tmp_path / "plan.json").write_text(json.dumps(plan))
    monkeypatch.setattr(supervisor, "job_config", lambda plan, run, jobs_dir: ({}, {}))
    monkeypatch.setattr(supervisor.subprocess, "Popen", lambda *args, **kwargs: SimpleNamespace(pid=1, poll=lambda: None))
    monkeypatch.setattr(supervisor, "kill_tree", lambda pid: None)
    monkeypatch.setattr(supervisor, "remove_containers", lambda job_dir: None)
    sup = supervisor.Supervisor(tmp_path)
    sup.launch(key, 1)
    for path in (tmp_path / "attempts").rglob("*"):
        os.utime(path, (clock.at, clock.at))
    clock.at += 45 * 60
    sup.watch()
    assert key in sup.children
    assert runs.read_ledger(tmp_path / "ledger.jsonl")[key][-1].status is Status.INCOMPLETE
    sup.children[key]["output"].close()


def test_a_stopped_attempt_reruns_without_using_a_retry(sup):
    attempt(sup, reward=1.0)
    sup.append(runs.start_line(KEY, 1, 1_000.0))
    sup.abandon(KEY)
    ledger = sup.ledger()
    assert ledger[KEY][-1].status is Status.INCOMPLETE
    assert runs.pending([KEY], ledger) == [KEY]
    assert runs.errors(ledger[KEY]) == 0


def test_harbor_dying_before_a_trial_is_errored(sup):
    jobs_dir = sup.exp / "attempts" / KEY.slug / "1"
    jobs_dir.mkdir(parents=True)
    sup.children[KEY] = {"proc": Proc(), "n": 1, "job_dir": jobs_dir, "output": (sup.exp / "out").open("w"),
                         "started": 0.0, "cap": 10.0}
    sup.finish(KEY)
    assert last_status(sup) is Status.ERRORED


def test_status_reports_counts_and_the_pause(sup, monkeypatch):
    attempt(sup, error="429 rate limit. Please try again in 10 minutes")
    sup.finish(KEY)
    sup.save()
    monkeypatch.setattr(supervisor, "alive", lambda pid: False)
    text = supervisor.status(sup.exp)
    assert "done      0" in text
    assert "remaining 1" in text
    assert "paused until" in text


def test_only_one_supervisor_holds_an_experiment(tmp_path):
    first = supervisor.take_lock(tmp_path)
    assert first is not None
    assert supervisor.take_lock(tmp_path) is None
    first.close()
    assert supervisor.take_lock(tmp_path) is not None


def test_a_reader_holding_state_json_open_only_delays_the_write(tmp_path):
    path = tmp_path / "state.json"
    supervisor.write(path, {"n": 1})
    reader = path.open("rb")  # on Windows, an open file cannot be replaced
    threading.Timer(0.3, reader.close).start()
    supervisor.write(path, {"n": 2})
    assert supervisor.read(path) == {"n": 2}


def test_state_json_lists_each_attempt_before_the_next_one_starts(tmp_path, monkeypatch, clock):
    keys = [RunKey(f"shellbench:t{i}", "baseline", 1, "claude-sonnet-5-5") for i in (1, 2)]
    plan = {"model": "claude-sonnet-5-5", "runs": [{"key": asdict(k), "source": "shellbench", "name": k.task[11:]}
                                                   for k in keys]}
    (tmp_path / "plan.json").write_text(json.dumps(plan))
    seen = []

    class Popen:
        def __init__(self, *args, **kwargs):
            seen.append(sorted(supervisor.read(tmp_path / "state.json").get("running") or {}))
            self.pid = 1000 + len(seen)

    monkeypatch.setattr(supervisor, "job_config", lambda plan, run, jobs_dir: ({}, {}))
    monkeypatch.setattr(supervisor.subprocess, "Popen", Popen)
    sup = supervisor.Supervisor(tmp_path)
    for key in keys:
        sup.launch(key, 1)
    assert seen == [[], [keys[0].slug]]
    assert sorted(supervisor.read(tmp_path / "state.json")["running"]) == [k.slug for k in keys]
    for child in sup.children.values():
        child["output"].close()


def test_resume_removes_the_containers_of_an_attempt_state_json_never_listed(sup, monkeypatch):
    removed = []
    monkeypatch.setattr(supervisor, "remove_containers", removed.append)
    sup.append(runs.start_line(KEY, 1, 1_000.0))
    sup.recover()
    assert removed == [sup.exp / "attempts" / KEY.slug / "1" / "job"]


@pytest.mark.parametrize(("cut", "first"), [(40, Status.INCOMPLETE), (None, Status.SOLVED)])
def test_a_supervisor_picks_up_a_ledger_whose_last_line_a_kill_cut_off(sup, cut, first):
    sup.append(runs.start_line(KEY, 1, 1_000.0))
    end = json.dumps(runs.end_line(KEY, 1, 1_000.0, Verdict(Status.SOLVED, "reward 1.0"), None))
    with (sup.exp / "ledger.jsonl").open("a", encoding="utf-8") as ledger:
        ledger.write(end[:cut])
    sup.recover()
    sup.append(runs.start_line(KEY, 2, 1_000.0))
    assert [attempt.status for attempt in sup.ledger()[KEY]] == [first, Status.INCOMPLETE]


PLAN = {"model": "claude-sonnet-5-5", "arms": {"baseline": {"shellmode": "main", "package": "x.tar"}},
        "token_file": "unused: no task here is judged"}


def config_for(source: str, name: str, jobs_dir: Path) -> dict:
    run = {"key": {"task": f"{source}:{name}", "arm": "baseline", "rep": 1, "model": "m"}, "source": source, "name": name}
    return supervisor.job_config(PLAN, run, jobs_dir)[0]


CODEMODE = {"defaultTools": ["+codemode"], "codemode": {"mode": "only"}}


@pytest.mark.parametrize("arm, kwargs", [
    ({"pi": "direct", "settings": {}, "exposure": "direct"}, {"pi": "direct", "settings": {}, "exposure": "direct"}),
    # A plan written before presets had an exposure runs as it did: Pi's default.
    ({"pi": "codemode", "settings": CODEMODE}, {"pi": "codemode", "settings": CODEMODE, "exposure": None}),
])
def test_a_stock_arm_runs_stock_pi_with_its_presets_settings_and_exposure_and_no_package(tmp_path, local_tasks, arm,
                                                                                       kwargs):
    plan = PLAN | {"arms": {"stock": arm}}
    run = {"key": {"task": "shellbench:t1", "arm": "stock", "rep": 1, "model": "m"}, "source": "shellbench",
           "name": local_tasks("t1", None)}
    config = supervisor.job_config(plan, run, tmp_path)[0]
    assert config["agents"][0]["kwargs"] == kwargs


def harbor_agent_timeout(config: dict, own: float | None) -> float | None:
    """The agent timeout Harbor's trial resolves for a task whose task.toml sets `own`."""
    agent = JobConfig.model_validate(config).agents[0]
    trial = SimpleNamespace(config=SimpleNamespace(agent=agent, agent_timeout_multiplier=None, timeout_multiplier=1.0),
                            task=SimpleNamespace(config=SimpleNamespace(agent=SimpleNamespace(timeout_sec=own))))
    trial._resolve_timeout_sec = functools.partial(Trial._resolve_timeout_sec, trial)
    return Trial._compute_agent_timeout_sec(trial)


@pytest.fixture
def local_tasks(tmp_path, monkeypatch):
    monkeypatch.setitem(suite.LOCAL_TASKS, "shellbench", tmp_path / "tasks")

    def make(name: str, own: float | None) -> str:
        (tmp_path / "tasks" / name).mkdir(parents=True)
        (tmp_path / "tasks" / name / "task.toml").write_text(f"[agent]\ntimeout_sec = {own}\n" if own else "")
        return name

    return make


def test_a_shellbench_task_without_a_timeout_gets_the_source_cap(tmp_path, local_tasks):
    config = config_for("shellbench", local_tasks("t1", None), tmp_path)
    assert harbor_agent_timeout(config, None) == 1800


def test_a_shellbench_task_keeps_its_own_shorter_timeout(tmp_path, local_tasks):
    config = config_for("shellbench", local_tasks("t1", 900), tmp_path)
    assert harbor_agent_timeout(config, 900) == 900


def test_a_registry_task_gets_the_same_timeout_with_or_without_a_cached_copy(tmp_path, monkeypatch):
    monkeypatch.setattr(harbor_io, "HARBOR_TASK_PACKAGES", tmp_path / "packages")
    cold = config_for("swe-rebench", "mozilla-ai__any-llm-1121", tmp_path)
    cached = tmp_path / "packages" / "ibragim-badertdinov" / "mozilla-ai__any-llm-1121" / ("0" * 64)
    cached.mkdir(parents=True)
    (cached / "task.toml").write_text("[agent]\ntimeout_sec = 3000\n")
    assert harbor_io.task_dir(suite.Task("swe-rebench", "mozilla-ai__any-llm-1121")) == cached
    warm = config_for("swe-rebench", "mozilla-ai__any-llm-1121", tmp_path)
    assert cold == warm
    assert harbor_agent_timeout(warm, 3000) == 3000


@pytest.mark.parametrize("exception", ["AgentTimeoutError", "PiRunError", "NonZeroAgentExitCodeError", "ApiRateLimitError"])
def test_harbor_skips_grading_after_a_failed_or_timed_out_agent(tmp_path, local_tasks, exception):
    job = JobConfig.model_validate(config_for("shellbench", local_tasks("t1", None), tmp_path))
    assert not policy_for(exception, job.override_error_policy.get(exception)).should_grade
    assert job.retry.max_retries == 0


def test_harbor_still_grades_after_a_verifier_error(tmp_path, local_tasks):
    job = JobConfig.model_validate(config_for("shellbench", local_tasks("t1", None), tmp_path))
    assert policy_for("RewardFileNotFoundError", job.override_error_policy.get("RewardFileNotFoundError")).should_grade


@pytest.mark.parametrize("gone", ["token file", "task dir"])
def test_a_run_that_cannot_start_halts_the_queue(tmp_path, monkeypatch, local_tasks, gone):
    keys = [RunKey(f"shellbench:t{i}", "baseline", 1, "claude-sonnet-5-5") for i in (1, 2)]
    plan = PLAN | {"judge_model": "j", "token_file": (tmp_path / "token").as_posix(),
                   "runs": [{"key": asdict(k), "source": "shellbench", "name": k.task[11:]} for k in keys]}
    (tmp_path / "plan.json").write_text(json.dumps(plan))
    if gone == "token file":
        (tmp_path / "tasks" / local_tasks("t1", None) / "tests" / "pi_scorer").mkdir(parents=True)
    local_tasks("t2", None)
    launched = []
    monkeypatch.setattr(supervisor.subprocess, "Popen", lambda *args, **kwargs: launched.append(args) or Proc())
    monkeypatch.setattr(supervisor, "POLL_SEC", 0)
    monkeypatch.setattr(supervisor, "alive", lambda pid: False)
    sup = supervisor.Supervisor(tmp_path)
    assert sup.run() == 0
    sup.lock.close()
    assert launched == []
    assert f"HALTED: cannot start {keys[0].slug}: " in supervisor.status(tmp_path)


@pytest.mark.parametrize("plan, built", [(PLAN | {"tool_schemas": "plain"}, "tasks-plain"),
                                         # A plan written before the plain build: upstream's schemas.
                                         (PLAN, "tasks")])
def test_an_automationbench_run_uses_the_build_of_its_plans_tool_schemas(tmp_path, monkeypatch, plan, built):
    monkeypatch.setitem(suite.LOCAL_TASKS, "automationbench", tmp_path / "tasks")
    monkeypatch.setitem(suite.PLAIN_TASKS, "automationbench", tmp_path / "tasks-plain")
    for root in ("tasks", "tasks-plain"):
        (tmp_path / root / "sales-503").mkdir(parents=True)
        (tmp_path / root / "sales-503" / "task.toml").write_text("")
    run = {"key": {"task": "automationbench:sales-503", "arm": "baseline", "rep": 1, "model": "m"},
           "source": "automationbench", "name": "sales-503"}
    config = supervisor.job_config(plan, run, tmp_path)[0]
    assert config["tasks"] == [{"path": (tmp_path / built / "sales-503").as_posix()}]
