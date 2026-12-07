from __future__ import annotations

import json
import time
from collections.abc import Callable
from pathlib import Path
from time import sleep

import runs
import supervisor
from suite import BENCH

RUNS = BENCH / "runs"
POLL_SEC = 60
# Until a new supervisor writes its first heartbeat, is_running reads it as dead and a poll would start another.
FIRST_HEARTBEAT_SEC = 60
EXPERIMENT_COMMANDS = ("calibrate", "ab")

Parse = Callable[[list[str]], object]
Run = Callable[[list[str]], int]


def chain_dir(name: str) -> Path:
    return RUNS / name


def problems(name: str, steps: object, parse: Parse) -> list[str]:
    if not isinstance(steps, list) or not steps:
        return ["steps must be a non-empty list"]
    out, exps = [], []
    for index, step in enumerate(steps):
        where = f"step {index}"
        if not isinstance(step, dict) or set(step) != {"argv", "exp"}:
            out.append(f"{where}: needs exactly argv and exp")
            continue
        argv, exp = step["argv"], step["exp"]
        if not isinstance(argv, list) or not argv or not all(isinstance(arg, str) for arg in argv):
            out.append(f"{where}: argv must be a non-empty list of strings")
            continue
        try:
            args = parse(argv)
        except SystemExit:
            out.append(f"{where}: cli.py does not accept {argv}")
            continue
        launches = getattr(args, "command", None) in EXPERIMENT_COMMANDS and getattr(args, "yes", False)
        if exp is None:
            if launches:
                out.append(f"{where}: {argv[0]} --yes starts an experiment; set exp to its --name")
            continue
        if not launches or getattr(args, "name", None) != exp:
            out.append(f"{where}: an experiment step is calibrate or ab with --yes and --name {exp}")
        if exp == name or exp in exps:
            out.append(f"{where}: experiment {exp} must differ from the chain and every other step")
        exps.append(exp)
    return out


class Refused(Exception):
    pass


def create(name: str, steps: list[dict]) -> None:
    directory = chain_dir(name)
    existing = supervisor.read(directory / "chain.json")
    if existing:
        if existing["steps"] != steps:
            raise Refused(f"{name}: a chain with other steps exists")
        return
    if (directory / "plan.json").is_file():
        raise Refused(f"{name}: an experiment has this name")
    directory.mkdir(parents=True, exist_ok=True)
    supervisor.write(directory / "chain.json",
                     {"name": name, "created": time.strftime("%Y%m%d-%H%M%S"), "steps": steps})


def done(directory: Path) -> set[int]:
    path = directory / "chain.jsonl"
    out = set()
    for line in path.read_text(encoding="utf-8").splitlines() if path.is_file() else []:
        try:
            out.add(json.loads(line)["step"])
        except (ValueError, KeyError, TypeError):
            continue
    return out


def record(directory: Path, entry: dict) -> None:
    path = directory / "chain.jsonl"
    cut = path.is_file() and path.stat().st_size > 0 and not path.read_bytes().endswith(b"\n")
    with path.open("a", encoding="utf-8") as out:
        out.write(("\n" if cut else "") + json.dumps(entry) + "\n")


def pending(exp: Path) -> list[runs.RunKey]:
    return runs.pending(supervisor.keys(supervisor.read(exp / "plan.json")), runs.read_ledger(exp / "ledger.jsonl"))


class Stopped(Exception):
    pass


def run_step(run: Run, argv: list[str]) -> int:
    try:
        return run(argv)
    except SystemExit as exit_:
        if isinstance(exit_.code, str):
            supervisor.log(f"{argv[0]}: {exit_.code}")
        return exit_.code if isinstance(exit_.code, int) else 1
    except Exception as error:
        supervisor.log(f"{argv[0]} raised {type(error).__name__}: {error}")
        return 1


def experiment_step(run: Run, argv: list[str], exp: Path) -> None:
    if not (exp / "plan.json").is_file():
        supervisor.log(f"start {exp.name}: cli.py {' '.join(argv)}")
        code = run_step(run, argv)
        if not (exp / "plan.json").is_file():
            raise Stopped(f"{exp.name}: `{argv[0]}` exited {code} without starting the experiment")
        sleep(FIRST_HEARTBEAT_SEC)
    while True:
        try:
            state = supervisor.read(exp / "state.json")
            running = supervisor.is_running(exp)
            left = pending(exp)
        except (OSError, ValueError) as error:  # Windows refuses a read while the supervisor replaces the file
            supervisor.log(f"{exp.name}: could not read its files ({type(error).__name__}: {error}); "
                           f"trying again in {POLL_SEC} s")
            sleep(POLL_SEC)
            continue
        if state.get("halted"):
            raise Stopped(f"{exp.name} halted: {state['halted']}. Fix it, run `resume {exp.name}`, "
                          "then start the chain again.")
        if not running and not left:
            return
        if not running:
            if (exp / "STOP").exists():
                raise Stopped(f"{exp.name} was stopped. Run `resume {exp.name}`, then start the chain again.")
            pid = supervisor.launch_detached(exp)
            supervisor.log(f"{exp.name}: supervisor started (pid {pid})" if pid
                           else f"{exp.name}: could not start the supervisor; trying again in {POLL_SEC} s")
        sleep(POLL_SEC)


def drive(directory: Path, run: Run) -> int:
    lock = supervisor.take_lock(directory, "chain.lock")
    if lock is None:
        supervisor.log("another driver holds this chain; leaving it be")
        return 0
    try:
        steps = supervisor.read(directory / "chain.json")["steps"]
        finished = done(directory)
        for index, step in enumerate(steps):
            if index in finished:
                continue
            if step["exp"]:
                experiment_step(run, step["argv"], RUNS / step["exp"])
            else:
                supervisor.log(f"step {index}: cli.py {' '.join(step['argv'])}")
                if code := run_step(run, step["argv"]):
                    raise Stopped(f"step {index} `{step['argv'][0]}` exited {code}")
            record(directory, {"step": index, **step, "at": time.time()})
            supervisor.log(f"step {index} done")
        supervisor.log("chain finished")
        return 0
    except Stopped as stop:
        supervisor.log(f"chain stopped: {stop}")
        return 1
    finally:
        lock.close()


def launch(name: str) -> int | None:
    directory = chain_dir(name)
    return supervisor.detach(["drive", str(directory), "--log", str(directory / "chain.log")])


def driver_running(directory: Path) -> bool:
    lock = supervisor.take_lock(directory, "chain.lock")
    if lock is None:
        return True
    lock.close()
    return False


def status(name: str) -> str:
    directory = chain_dir(name)
    steps = supervisor.read(directory / "chain.json")["steps"]
    finished = done(directory)
    current = next((index for index in range(len(steps)) if index not in finished), None)
    lines = [f"{name}: {len(finished)} of {len(steps)} steps done; driver "
             + ("running" if driver_running(directory) else f"not running; `chain {name}` starts it")]
    for index, step in enumerate(steps):
        state = "done" if index in finished else "current" if index == current else "waiting"
        lines.append(f"  {index} {state:7} cli.py {' '.join(step['argv'])}")
        exp = RUNS / step["exp"] if step["exp"] else None
        if exp and (exp / "plan.json").is_file():
            lines += ["      " + line for line in supervisor.status(exp).splitlines()]
    return "\n".join(lines)
