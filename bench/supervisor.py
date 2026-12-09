from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
import tomllib
from dataclasses import asdict
from pathlib import Path

from harbor.agents.installed.base import NonZeroAgentExitCodeError

import harbor_io
import runs
import suite
from arms import agent_kwargs
from runs import RunKey, Status, Verdict
from shellmode_agent import AGENT_IMPORT, ANTHROPIC_URL, TOKEN_FILE_ENV, PiRunError, TokenError, read_token
from suite import BENCH, Task

POLL_SEC = 5
SLACK_SEC = 60 * 60
HEARTBEAT_STALE_SEC = 120


def now() -> float:
    return time.time()


def log(message: str) -> None:
    print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {message}", flush=True)


def read(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def write(path: Path, data: dict) -> None:
    """Replace the file whole. Windows refuses the rename while another process, such as `status` or a
    virus scan, has the file open, so the rename is retried for a few seconds."""
    temporary = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    temporary.write_text(json.dumps(data, indent=2), encoding="utf-8")
    for delay in (0.05, 0.1, 0.2, 0.4, 0.8, 1.6, None):
        try:
            temporary.replace(path)
            return
        except PermissionError:
            if delay is None:
                raise
            time.sleep(delay)


def keys(plan: dict) -> list[RunKey]:
    return [RunKey(**run["key"]) for run in plan["runs"]]


def source_cap(source: str) -> float:
    return suite.agent_timeout_sec(source) or 3600


def agent_timeouts(task: Task) -> dict[str, float]:
    """Harbor's agent timeout fields: the task's own timeout capped by its source's, the cap when it has none.

    Harbor takes override_timeout_sec, else the task's own timeout, then the smaller of that and
    max_timeout_sec; with neither there is no timeout. A registry task's own timeout reaches Harbor
    with the task, so only a local task, always on disk, is read here: whether a registry task happens
    to be cached never changes its cap. A registry task without a timeout of its own gets none.
    """
    cap = source_cap(task.source)
    if task.local_dir is None:
        return {"max_timeout_sec": cap}
    own = tomllib.loads((task.local_dir / "task.toml").read_text(encoding="utf-8")).get("agent", {}).get("timeout_sec")
    return {"max_timeout_sec": cap} if own else {"override_timeout_sec": cap, "max_timeout_sec": cap}


def _family(cls: type) -> list[type]:
    return [cls, *(sub for child in cls.__subclasses__() for sub in _family(child))]


# Harbor grades after an agent timeout or a failed agent run by default. Those runs are unsolved or go
# again whatever the grade says, and on ShellBench the grade is a paid judge, so Harbor skips it.
UNGRADED = sorted({"AgentTimeoutError", PiRunError.__name__,
                   *(cls.__name__ for cls in _family(NonZeroAgentExitCodeError))})


def job_config(plan: dict, run: dict, jobs_dir: Path) -> tuple[dict, dict[str, str]]:
    task = Task(run["source"], run["name"], tool_schemas=plan.get("tool_schemas", suite.UPSTREAM))
    config = {
        "job_name": "job",
        "jobs_dir": jobs_dir.as_posix(),
        "n_concurrent_trials": 1,
        "agents": [{
            "import_path": AGENT_IMPORT,
            "model_name": f"anthropic/{plan['model']}",
            "kwargs": agent_kwargs(plan["arms"][run["key"]["arm"]]),
            **agent_timeouts(task),
        }],
        "override_error_policy": {name: {"should_grade": False} for name in UNGRADED},
        **suite.harbor_target(task),
    }
    env = {TOKEN_FILE_ENV: plan["token_file"]}
    if endpoint := plan.get("endpoint"):
        config["agents"][0]["kwargs"]["endpoint"] = endpoint
    if task.judged:
        # The judge's credential reaches only the verifier, through the variables its task.toml reads.
        env |= {"AGENT_JUDGE_API_URL": plan.get("endpoint") or ANTHROPIC_URL, "AGENT_JUDGE_MODEL": plan["judge_model"],
                "AGENT_JUDGE_API_KEY": read_token(Path(plan["token_file"]))}
    return config, env


def alive(pid: int | None) -> bool:
    if not pid:
        return False
    if os.name == "nt":
        # Bytes: when nothing matches, tasklist answers in the console's code page, which may not be UTF-8.
        out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"], capture_output=True)
        return f'"{pid}"'.encode() in out.stdout
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def command_line(pid: int) -> str:
    if os.name == "nt":
        query = f"(Get-CimInstance Win32_Process -Filter 'ProcessId={int(pid)}').CommandLine"
        out = subprocess.run(["powershell", "-NoProfile", "-Command", query], capture_output=True, text=True,
                             errors="replace").stdout
    else:
        try:
            out = Path(f"/proc/{pid}/cmdline").read_bytes().replace(b"\0", b" ").decode(errors="replace")
        except OSError:
            out = ""
    return out.strip().replace("\\", "/")


def kill_tree(pid: int) -> None:
    if os.name == "nt":
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(pid)], capture_output=True)
    else:
        try:
            os.killpg(pid, 9)
        except OSError:
            pass


def compose_project(name: str) -> str:
    """Harbor's Docker Compose project name for a session (environments/docker/docker.py)."""
    name = name.lower()
    if not re.match(r"^[a-z0-9]", name):
        name = "0" + name
    return re.sub(r"[^a-z0-9_-]", "-", name)


def remove_containers(job_dir: Path) -> None:
    if not job_dir.is_dir():
        return
    for trial in (path for path in job_dir.iterdir() if path.is_dir()):
        project = compose_project(f"{trial.name}__env")
        label = f"label=com.docker.compose.project={project}"
        if ids := harbor_io.docker("ps", "-aq", "--filter", label):
            harbor_io.docker("rm", "-f", *ids.split())
        if networks := harbor_io.docker("network", "ls", "-q", "--filter", label):
            harbor_io.docker("network", "rm", *networks.split())


def take_lock(exp: Path, name: str = "supervisor.lock"):
    """An exclusive lock on the experiment for this process's lifetime; None if another process holds it.

    The OS drops the lock when its holder dies, so a crash never leaves a stale lock.
    """
    handle = (exp / name).open("a+")
    try:
        if os.name == "nt":
            import msvcrt

            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        return None
    return handle


class Supervisor:
    def __init__(self, exp: Path) -> None:
        self.exp = exp
        self.plan = read(exp / "plan.json")
        self.runs = {RunKey(**run["key"]): run for run in self.plan["runs"]}
        self.state = read(exp / "state.json")
        self.children: dict[RunKey, dict] = {}

    def save(self) -> None:
        self.state |= {"pid": os.getpid(), "heartbeat": now(),
                       "running": {key.slug: {"pid": c["proc"].pid, "job_dir": c["job_dir"].as_posix(),
                                              "key": asdict(key), "attempt": c["n"]}
                                   for key, c in self.children.items()}}
        write(self.exp / "state.json", self.state)

    def append(self, line: dict) -> None:
        with (self.exp / "ledger.jsonl").open("a", encoding="utf-8") as ledger:
            ledger.write(json.dumps(line) + "\n")

    def ledger(self) -> dict[RunKey, list[runs.Attempt]]:
        return runs.read_ledger(self.exp / "ledger.jsonl")

    def recover(self) -> None:
        path = self.exp / "ledger.jsonl"
        data = path.read_bytes() if path.is_file() else b""
        if data and not data.endswith(b"\n"):
            # A supervisor killed mid-write cut the last line off: end it if whole, else drop it, so the
            # next line never lands in the middle of it. The lines before it are never rewritten.
            end = data.rfind(b"\n") + 1
            try:
                json.loads(data[end:])
            except ValueError:
                with path.open("r+b") as ledger:
                    ledger.truncate(end)
            else:
                with path.open("a", encoding="utf-8") as ledger:
                    ledger.write("\n")
        running = self.state.get("running") or {}
        for slug, child in running.items():
            # Windows reuses PIDs: kill only a process that is still this attempt's Harbor run.
            if alive(child.get("pid")) and child["job_dir"] in command_line(child["pid"]):
                log(f"stopping orphaned attempt {slug} (pid {child['pid']})")
                kill_tree(child["pid"])
        job_dirs = {Path(child["job_dir"]) for child in running.values()}
        for key, attempts in self.ledger().items():
            if attempts[-1].status is Status.INCOMPLETE:
                job_dirs.add(self.exp / "attempts" / key.slug / str(attempts[-1].n))
        for job_dir in sorted(job_dirs):
            remove_containers(job_dir / "job")
        self.state["running"] = {}

    def record_start(self, key: RunKey, attempt: int) -> None:
        """Ledger the attempt before Harbor starts, so recover() finds it if state.json never lists it."""
        self.append(runs.start_line(key, attempt, now()))

    def launch(self, key: RunKey, attempt: int) -> None:
        jobs_dir = self.exp / "attempts" / key.slug / str(attempt)
        jobs_dir.mkdir(parents=True, exist_ok=True)
        try:
            config, env = job_config(self.plan, self.runs[key], jobs_dir)
        except (TokenError, OSError) as error:
            self.state["halted"] = f"cannot start {key.slug}: {error}"[:300]
            log(f"queue halted: {self.state['halted']}. Fix it, then run `resume`.")
            self.save()
            return
        config_path = harbor_io.write_job(config, jobs_dir / "config.json")
        output = (jobs_dir / "harbor.log").open("w", encoding="utf-8")
        flags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
        self.record_start(key, attempt)
        proc = subprocess.Popen(harbor_io.job_command(config_path), cwd=BENCH, env=harbor_io.harbor_env(env),
                                stdout=output, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                creationflags=flags, start_new_session=os.name != "nt")
        self.children[key] = {"proc": proc, "n": attempt, "job_dir": jobs_dir, "output": output,
                              "started": now(), "cap": source_cap(self.runs[key]["source"]) + SLACK_SEC}
        self.save()
        log(f"start {key.slug} attempt {attempt}")

    def finish(self, key: RunKey, killed: str | None = None) -> None:
        child = self.children.pop(key)
        child["output"].close()
        job_dir = child["job_dir"] / "job"
        if killed:
            kill_tree(child["proc"].pid)
            remove_containers(job_dir)
        trials = [path for path in job_dir.iterdir() if path.is_dir()] if job_dir.is_dir() else []
        if trials:
            verdict = runs.classify(runs.evidence(trials[0], killed), now())
        else:
            verdict = Verdict(Status.ERRORED, killed or f"Harbor exited {child['proc'].returncode} before a trial")
        self.append(runs.end_line(key, child["n"], now(), verdict, trials[0] if trials else None))
        log(f"end {key.slug} attempt {child['n']}: {verdict.status} ({verdict.reason[:160]})")
        if verdict.status is Status.LIMITED:
            new_limit = now() >= self.state.get("paused_until", 0)
            if new_limit:
                self.state["limits_in_a_row"] = self.state.get("limits_in_a_row", 0) + 1
            until = (verdict.reset_at + 60) if verdict.reset_at else now() + runs.backoff(self.state["limits_in_a_row"])
            if until > self.state.get("paused_until", 0):
                self.state |= {"paused_until": until, "pause_reason": verdict.reason[:300]}
                log(f"queue paused until {time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(until))}")
        elif verdict.status in runs.FINAL:
            self.state["limits_in_a_row"] = 0
        elif verdict.status is Status.FATAL:
            self.state["halted"] = verdict.reason[:300]
            log("queue halted: the credential was refused. Fix it, then run `resume`.")

    def abandon(self, key: RunKey) -> None:
        child = self.children.pop(key)
        kill_tree(child["proc"].pid)
        child["output"].close()
        remove_containers(child["job_dir"] / "job")
        log(f"stopped {key.slug} attempt {child['n']}; it runs again on resume")

    def watch(self) -> None:
        for key, child in list(self.children.items()):
            if child["proc"].poll() is not None:
                self.finish(key)
                continue
            # Harbor copies the agent's logs to the host only when the agent ends, so the attempt dir
            # cannot tell a working run from a stuck one. Harbor's agent timeout ends a stuck agent.
            if now() - child["started"] > child["cap"]:
                self.finish(key, killed=f"past the {round(child['cap'] / 60)} min wall cap")

    def stop_requested(self) -> bool:
        return (self.exp / "STOP").exists()

    def run(self) -> int:
        self.lock = take_lock(self.exp)
        if self.lock is None:
            log("another supervisor holds this experiment; leaving it be")
            return 0
        self.state = read(self.exp / "state.json")
        self.recover()
        self.state |= {"started": now(), "finished": None}
        log(f"supervising {self.exp.name}: {len(self.runs)} runs, model {self.plan['model']}")
        plan = keys(self.plan)
        while True:
            self.watch()
            if self.stop_requested():
                for key in list(self.children):
                    self.abandon(key)
                log("stopped by request")
                break
            ledger = self.ledger()
            todo = [key for key in runs.pending(plan, ledger) if key not in self.children]
            if not todo and not self.children:
                self.state["finished"] = now()
                log("all runs have a final outcome or were given up")
                break
            if self.state.get("halted") and not self.children:
                break
            ready = not self.state.get("halted") and now() >= self.state.get("paused_until", 0)
            while ready and todo and len(self.children) < self.plan.get("max_concurrent", runs.MAX_CONCURRENT):
                key = todo.pop(0)
                self.launch(key, len(ledger.get(key, [])) + 1)
                ready = not self.state.get("halted")
            self.save()
            time.sleep(POLL_SEC)
        self.save()
        return 0


def launch_detached(exp: Path) -> int | None:
    (exp / "STOP").unlink(missing_ok=True)
    return detach(["supervise", str(exp), "--log", str(exp / "supervisor.log")])


def detach(cli_args: list[str]) -> int | None:
    command = [sys.executable, str(BENCH / "cli.py"), *cli_args]
    if os.name == "nt":
        # Win32_Process.Create starts the process from the WMI service, outside the caller's job
        # object, so closing the terminal or the agent session does not take it down.
        line = subprocess.list2cmdline(command).replace("'", "''")
        script = (f"$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments "
                  f"@{{CommandLine='{line}'; CurrentDirectory='{str(BENCH).replace(chr(39), chr(39) * 2)}'}}; "
                  "if ($r.ReturnValue -ne 0) { exit $r.ReturnValue }; $r.ProcessId")
        out = subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True, text=True,
                             errors="replace")
        return int(out.stdout.strip()) if out.returncode == 0 and out.stdout.strip().isdigit() else None
    proc = subprocess.Popen(command, cwd=BENCH, start_new_session=True, stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return proc.pid


def is_running(exp: Path) -> bool:
    state = read(exp / "state.json")
    return alive(state.get("pid")) and now() - state.get("heartbeat", 0) < HEARTBEAT_STALE_SEC


def status(exp: Path) -> str:
    plan, state = read(exp / "plan.json"), read(exp / "state.json")
    plan_keys = keys(plan)
    ledger = runs.read_ledger(exp / "ledger.jsonl")
    finals = [runs.final(ledger.get(key, [])) for key in plan_keys]
    done = [attempt for attempt in finals if attempt]
    pending = runs.pending(plan_keys, ledger)
    retrying = [key for key in pending if runs.errors(ledger.get(key, []))]
    lines = [
        f"{exp.name}: {plan.get('kind')} on {plan.get('model')}, {len(plan_keys)} runs",
        f"  done      {len(done)} (solved {sum(a.status is Status.SOLVED for a in done)}, "
        f"unsolved {sum(a.status is Status.UNSOLVED for a in done)})",
        f"  errored   {len(retrying)} waiting to retry, {len(runs.given_up(plan_keys, ledger))} given up",
        f"  remaining {len(pending)}, running {len(state.get('running') or {})}",
    ]
    if is_running(exp):
        lines.append(f"  supervisor running (pid {state.get('pid')})")
    elif state.get("finished"):
        lines.append("  supervisor finished")
    else:
        lines.append("  supervisor not running; `resume` starts it")
    if state.get("halted"):
        lines.append(f"  HALTED: {state['halted']}")
    paused_until = state.get("paused_until", 0)
    if paused_until > now():
        lines.append(f"  paused until {time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(paused_until))}: "
                     f"{state.get('pause_reason', '')[:160]}")
    return "\n".join(lines)
