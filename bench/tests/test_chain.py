import json
from dataclasses import asdict

import pytest

import chain
import cli
import runs
import supervisor
from runs import RunKey, Status, Verdict

MODEL = ["--model", "claude-sonnet-5-5"]
CALIBRATE = {"argv": ["calibrate", *MODEL, "--name", "cal", "--yes"], "exp": "cal"}
FREEZE = {"argv": ["freeze", "cal"], "exp": None}
AA = {"argv": ["ab", "--baseline", "main", "--candidate", "main", "--split", "heldout", "--prereg", "p.md",
               *MODEL, "--name", "aa", "--yes"], "exp": "aa"}
STEPS = [CALIBRATE, FREEZE, AA]


class Killed(BaseException):
    pass


class World:
    def __init__(self, root):
        self.root, self.polls = root, 1
        self.calls, self.launches = [], []
        self.sleeps_left: dict[str, int] = {}
        self.codes = {"freeze": 0}
        self.events, self.kill_after = 0, None

    def tick(self):
        self.events += 1
        if self.kill_after is not None and self.events > self.kill_after:
            raise Killed

    def run(self, argv):
        self.tick()
        self.calls.append(argv)
        args = cli.parser().parse_args(argv)
        if args.command not in ("calibrate", "ab"):
            return self.codes[args.command]
        exp = cli.new_experiment(args.name)
        keys = [RunKey(f"s:{args.name}-{i}", "baseline", 1, "m") for i in range(2)]
        supervisor.write(exp / "plan.json", {"model": "m", "runs": [{"key": asdict(key)} for key in keys]})
        self.sleeps_left[args.name] = self.polls
        return 0

    def launch(self, exp):
        self.tick()
        self.launches.append(exp.name)
        self.sleeps_left[exp.name] = self.polls
        return 4242

    def is_running(self, exp):
        return exp.name in self.sleeps_left

    def sleep(self, seconds):
        self.tick()
        for name in list(self.sleeps_left):
            self.sleeps_left[name] -= 1
            if not self.sleeps_left[name]:
                del self.sleeps_left[name]
                self.finish(self.root / name)

    def finish(self, exp):
        with (exp / "ledger.jsonl").open("a", encoding="utf-8") as ledger:
            for key in supervisor.keys(supervisor.read(exp / "plan.json")):
                ledger.write(json.dumps(runs.end_line(key, 1, 0.0, Verdict(Status.SOLVED, "reward 1.0"), None)) + "\n")

    def end_state(self, directory):
        finals = {}
        for exp in sorted(path for path in self.root.iterdir() if (path / "plan.json").is_file()):
            finals[exp.name] = [run.status for attempts in runs.read_ledger(exp / "ledger.jsonl").values()
                                for run in attempts]
        launched = [argv[0] for argv in self.calls if argv[0] in ("calibrate", "ab")]
        return sorted(chain.done(directory)), finals, launched


def install(world, monkeypatch):
    monkeypatch.setattr(chain, "RUNS", world.root)
    monkeypatch.setattr(cli, "RUNS", world.root)
    monkeypatch.setattr(chain, "sleep", world.sleep)
    monkeypatch.setattr(supervisor, "is_running", world.is_running)
    monkeypatch.setattr(supervisor, "launch_detached", world.launch)
    monkeypatch.setattr(supervisor, "log", lambda message: None)
    return world


@pytest.fixture
def world(tmp_path, monkeypatch):
    return install(World(tmp_path), monkeypatch)


def make(name="night", steps=STEPS):
    assert chain.problems(name, steps, cli.parser().parse_args) == []
    chain.create(name, steps)
    return chain.chain_dir(name)


def test_a_chain_runs_each_step_in_order_and_records_it_done(world):
    directory = make()
    assert chain.drive(directory, world.run) == 0
    assert [argv[0] for argv in world.calls] == ["calibrate", "freeze", "ab"]
    assert chain.done(directory) == {0, 1, 2}
    assert world.launches == []


def test_the_chain_waits_out_a_long_pause_without_starting_a_second_supervisor(world):
    world.polls = 5
    directory = make()
    assert chain.drive(directory, world.run) == 0
    assert world.launches == []
    assert chain.done(directory) == {0, 1, 2}


def test_a_state_file_the_supervisor_is_replacing_is_read_again_on_the_next_poll(world, monkeypatch):
    real_read, refusals = supervisor.read, [2]

    def read(path):
        if path.name == "state.json" and refusals[0]:
            refusals[0] -= 1
            raise PermissionError(13, "The process cannot access the file", str(path))
        return real_read(path)

    monkeypatch.setattr(supervisor, "read", read)
    directory = make()
    assert chain.drive(directory, world.run) == 0
    assert refusals == [0]
    assert chain.done(directory) == {0, 1, 2}


def test_a_supervisor_that_died_with_runs_pending_is_resumed_once(world):
    directory = make(steps=[CALIBRATE])
    world.run(CALIBRATE["argv"])
    world.sleeps_left.clear()
    assert chain.drive(directory, world.run) == 0
    assert world.launches == ["cal"]
    assert [argv[0] for argv in world.calls] == ["calibrate"]
    assert chain.done(directory) == {0}


def test_a_restarted_chain_skips_the_steps_it_recorded(world):
    directory = make()
    world.codes["freeze"] = 1
    assert chain.drive(directory, world.run) == 1
    assert chain.done(directory) == {0}
    world.codes["freeze"] = 0
    assert chain.drive(directory, world.run) == 0
    assert [argv[0] for argv in world.calls] == ["calibrate", "freeze", "freeze", "ab"]
    assert chain.done(directory) == {0, 1, 2}


def test_killing_the_driver_at_any_point_and_starting_it_again_ends_the_same(tmp_path, monkeypatch):
    def fresh(name):
        (tmp_path / name).mkdir()
        world = install(World(tmp_path / name), monkeypatch)
        return world, make()

    reference, directory = fresh("reference")
    assert chain.drive(directory, reference.run) == 0
    want = reference.end_state(directory)
    assert reference.events == 5

    for kill_after in range(reference.events):
        world, directory = fresh(f"kill-{kill_after}")
        world.kill_after = kill_after
        with pytest.raises(Killed):
            chain.drive(directory, world.run)
        world.kill_after = None
        assert chain.drive(directory, world.run) == 0
        assert world.end_state(directory) == want, kill_after


def test_a_record_cut_off_mid_line_counts_as_not_done_and_the_step_is_checked_again(world):
    directory = make(steps=[CALIBRATE])
    world.run(CALIBRATE["argv"])
    world.sleep(0)
    (directory / "chain.jsonl").write_text('{"step": 0, "ar', encoding="utf-8")
    assert chain.done(directory) == set()
    assert chain.drive(directory, world.run) == 0
    assert chain.done(directory) == {0}
    assert len(world.calls) == 1


def test_a_halted_experiment_ends_the_chain_without_recording_it(world):
    directory = make()
    world.run(CALIBRATE["argv"])
    world.sleeps_left.clear()
    supervisor.write(world.root / "cal" / "state.json", {"halted": "credential refused: 401"})
    assert chain.drive(directory, world.run) == 1
    assert chain.done(directory) == set()
    assert world.launches == []


def test_a_stopped_experiment_ends_the_chain_instead_of_being_restarted(world):
    directory = make()
    world.run(CALIBRATE["argv"])
    world.sleeps_left.clear()
    (world.root / "cal" / "STOP").touch()
    assert chain.drive(directory, world.run) == 1
    assert world.launches == []


def test_a_step_that_exits_with_a_message_ends_the_chain_and_logs_the_message(world, monkeypatch):
    logged = []
    monkeypatch.setattr(supervisor, "log", logged.append)

    def run(argv):
        raise SystemExit("cannot read the token file t: No such file or directory")

    assert chain.drive(make(), run) == 1
    assert any("cannot read the token file t: No such file or directory" in line for line in logged), logged


def test_a_failed_plain_step_ends_the_chain_before_the_next_step(world):
    world.codes["freeze"] = 2
    directory = make()
    assert chain.drive(directory, world.run) == 1
    assert chain.done(directory) == {0}
    assert "ab" not in [argv[0] for argv in world.calls]


def test_only_one_driver_runs_a_chain(world):
    directory = make()
    held = supervisor.take_lock(directory, "chain.lock")
    try:
        assert chain.driver_running(directory)
        assert chain.drive(directory, world.run) == 0
        assert world.calls == []
    finally:
        held.close()
    assert not chain.driver_running(directory)


def test_create_refuses_other_steps_under_an_existing_name(world):
    make()
    chain.create("night", STEPS)
    with pytest.raises(chain.Refused, match="other steps"):
        chain.create("night", [CALIBRATE])
    (world.root / "cal").mkdir()
    (world.root / "cal" / "plan.json").write_text("{}")
    with pytest.raises(chain.Refused, match="experiment"):
        chain.create("cal", [FREEZE])


@pytest.mark.parametrize(("steps", "problem"), [
    ([{"argv": ["calibrate", *MODEL, "--name", "cal"], "exp": "cal"}], "with --yes and --name cal"),
    ([{"argv": ["calibrate", *MODEL, "--name", "other", "--yes"], "exp": "cal"}], "with --yes and --name cal"),
    ([{"argv": ["freeze", "cal"], "exp": "cal"}], "with --yes and --name cal"),
    ([{"argv": ["calibrate", *MODEL, "--name", "cal", "--yes"], "exp": None}], "set exp to its --name"),
    ([{"argv": ["ab", "--split", "nightly"], "exp": None}], "does not accept"),
    ([CALIBRATE, CALIBRATE], "must differ"),
    ([{"argv": ["calibrate", *MODEL, "--name", "night", "--yes"], "exp": "night"}], "must differ"),
    ([], "non-empty"),
])
def test_problems_name_each_bad_step(steps, problem):
    found = chain.problems("night", steps, cli.parser().parse_args)
    assert any(problem in line for line in found), found


def test_status_shows_each_step_and_the_running_experiment(world):
    make()
    world.run(CALIBRATE["argv"])
    text = chain.status("night")
    assert "night: 0 of 3 steps done; driver not running" in text
    assert "0 current cli.py calibrate" in text
    assert "1 waiting cli.py freeze cal" in text
    assert "remaining 2" in text
