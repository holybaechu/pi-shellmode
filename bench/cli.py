"""Shellmode cost A/B on Harbor. Run `uv run --project bench python bench/cli.py -h`."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
from collections import Counter
from dataclasses import asdict, replace
from pathlib import Path

import harbor_io
import pack
import suite
from arms import CANDIDATE, PRESETS, describe, named, preset
from runs import MAX_CONCURRENT
from suite import BENCH, PLAIN, UPSTREAM, Task

JOBS = BENCH / "jobs"
RUNS = BENCH / "runs"
RESULTS = BENCH / "results"
FROZEN = BENCH / "frozen.json"
MODELS = ("claude-sonnet-5-5", "claude-opus-5-5")
JUDGE_MODELS = ("claude-opus-5-5", "claude-sonnet-5-5")
DRY_TASKS = ["swe-rebench:teng-lin__notebooklm-py-826", "shellbench:79115d-make-text-note",
             "automationbench:finance-4060", "terminal-bench:cad-model"]
EST_WALL_MIN_PER_RUN = {"swe-rebench": 15, "shellbench": 12, "automationbench": 6, "terminal-bench": 40}


def stamp() -> str:
    return time.strftime("%Y%m%d-%H%M%S")


def find_task(key: str) -> Task:
    source, _, name = key.partition(":")
    for task in suite.candidates(source):
        if task.name == name:
            return task
    raise SystemExit(f"{key}: not a candidate in suite.toml")


def merge_targets(tasks: list[Task]) -> dict:
    config = suite.load()
    paths, datasets = [], {}
    for task in tasks:
        target = suite.harbor_target(task, config)
        paths += target.get("tasks", [])
        for dataset in target.get("datasets", []):
            entry = datasets.setdefault((dataset["name"], dataset["ref"]), {**dataset, "task_names": []})
            entry["task_names"] += dataset["task_names"]
    return {"tasks": paths, "datasets": list(datasets.values())}


def unfetched(tasks: list[Task]) -> bool:
    """Whether a task's local dir is missing, after naming each such task."""
    missing = [task for task in tasks if task.local_dir is not None and not (task.local_dir / "task.toml").is_file()]
    if missing:
        print(f"not fetched: {', '.join(dict.fromkeys(t.name for t in missing))}. Run `fetch` first.")
    return bool(missing)


def fetch(args: argparse.Namespace) -> int:
    import shellbench

    for path in shellbench.fetch():
        print(f"shellbench: {path.relative_to(BENCH)}")
    section = suite.load()["sources"]["automationbench"]
    command = [os.environ.get("UV", "uv") if part == "uv" else part for part in section["generator"]]
    return subprocess.run(command, cwd=BENCH).returncode


def oracle(args: argparse.Namespace) -> int:
    tasks = suite.candidates(args.source)
    if not tasks:
        print(f"{args.source}: no candidates yet")
        return 1
    if args.only:
        if unknown := [name for name in args.only if name not in {task.name for task in tasks}]:
            print(f"not {args.source} candidates: {', '.join(unknown)}")
            return 1
        tasks = [task for task in tasks if task.name in args.only]
    if unfetched(tasks):
        return 1
    groups = {"verified": [t for t in tasks if not t.judged], "unverified": [t for t in tasks if t.judged]}
    status = 0
    for label, group in groups.items():
        if not group:
            continue
        name = f"oracle-{args.source}-{label}-{stamp()}"
        if args.show:
            job_dir = Path(args.show)
            if not job_dir.name.startswith(f"oracle-{args.source}-{label}-"):
                continue
        else:
            config = {
                "job_name": name,
                "jobs_dir": JOBS.as_posix(),
                "n_concurrent_trials": MAX_CONCURRENT,
                "agents": [{"name": "oracle"}],
                "verifier": {"disable": label == "unverified"},
                **merge_targets(group),
            }
            print(f"{name}: {len(group)} tasks, -n {MAX_CONCURRENT}", flush=True)
            harbor_io.run_job(config, JOBS / f"{name}.json")
            job_dir = JOBS / name
        print(f"{job_dir.name}:")
        status |= print_oracle(job_dir, group, verified=label == "verified")
    return status


def by_task_name(job_dir: Path) -> dict[str, dict]:
    """Each trial's result.json by bare task name (Harbor truncates trial dir names)."""
    out = {}
    for trial in harbor_io.trial_dirs(job_dir):
        result = harbor_io.read_json(trial / "result.json") or {}
        out[str(result.get("task_name", "")).split("/")[-1]] = result | {"trial_dir": trial.as_posix()}
    return out


def print_oracle(job_dir: Path, tasks: list[Task], *, verified: bool) -> int:
    by_task = by_task_name(job_dir)
    failed = 0
    for task in tasks:
        result = by_task.get(task.name)
        image = harbor_io.task_image(task)
        size = harbor_io.image_size_mb(image) if image else None
        if result is None:
            outcome, wall = "MISSING", None
        else:
            error = (result.get("exception_info") or {}).get("exception_type")
            reward = ((result.get("verifier_result") or {}).get("rewards") or {}).get("reward")
            if error:
                outcome = f"FAIL {error}"
            elif verified:
                outcome = "PASS" if reward == 1 else f"FAIL reward={reward}"
            else:
                outcome = "RAN (verification off)"
            wall = harbor_io.seconds(result.get("started_at"), result.get("finished_at"))
        failed += not outcome.startswith(("PASS", "RAN"))
        wall_text = "-" if wall is None else f"{round(wall)}s"
        size_text = "-" if size is None else size
        print(f"  {task.name:45} {outcome:24} wall {wall_text}  image {size_text} MB compressed  {image or '-'}")
    return 1 if failed else 0


def dry_cmd(args: argparse.Namespace) -> int:
    import dry

    try:
        specs = named(pack.WORKTREE, args.baseline)
    except ValueError as error:
        print(f"refusing: {error}")
        return 1
    keys = list(dict.fromkeys(args.tasks or [key for key in DRY_TASKS if suite.candidates(key.partition(":")[0])]))
    tasks = [replace(find_task(key), tool_schemas=args.tool_schemas) for key in keys]
    judge_task = find_task(args.judge_task) if args.judge_task else None
    if unfetched([*tasks, *([judge_task] if judge_task else [])]):
        return 1
    root = JOBS / f"dry-{stamp()}"
    planned = plan_arms(root, specs)
    print(f"AutomationBench tool schemas: {args.tool_schemas}")
    for arm, info in planned.items():
        print(arm_line(arm, info))
    outcomes = dry.run(tasks, planned, args.model, root, judge_task, judge_model=args.judge_model)
    failed = 0
    for outcome in outcomes:
        failed += bool(outcome.failures)
        print(f"{'FAIL' if outcome.failures else 'PASS'} {outcome.name}")
        print(f"  job {outcome.job_dir.relative_to(BENCH)}  capture {outcome.capture.relative_to(BENCH)}")
        for line in outcome.failures:
            print(f"  ! {line}")
        for line in outcome.notes:
            print(f"  - {line[:400]}")
    print("first request, system prompt plus tools JSON, in chars (not tokens):")
    for task in tasks:
        size = {outcome.arm: outcome.prompt_chars for outcome in outcomes if outcome.task == task}
        print("  " + prompt_size_line(task.key, {arm: (spec, size.get(arm)) for arm, spec in specs.items()}))
    return 1 if failed else 0


def prompt_size_line(key: str, sizes: dict[str, tuple[str, int | None]]) -> str:
    """Each arm's spec and first-request size, then the candidate's size less each baseline's."""
    candidate = sizes[CANDIDATE][1]
    shown = [f"{arm} {spec} {'-' if chars is None else f'{chars:,}'} chars" for arm, (spec, chars) in sizes.items()]
    differences = [f"{CANDIDATE} - {arm} " + ("-" if chars is None or candidate is None else f"{candidate - chars:+,}")
                   + " chars" for arm, (_, chars) in sizes.items() if arm != CANDIDATE]
    return f"{key}: " + ", ".join(shown + differences)


def arm_line(arm: str, info: dict) -> str:
    return f"{arm}: {describe(info)}" + (f" package {info['sha256'][:16]}" if "sha256" in info else "")


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def plan_arms(exp: Path, specs: dict[str, str]) -> dict[str, dict]:
    """plan["arms"]: a stock arm's preset, settings and exposure, or the package a Shellmode arm's ref packs to."""
    out = {}
    for arm, spec in specs.items():
        if (name := preset(spec)) is not None:
            out[arm] = {"pi": name, **asdict(PRESETS[name])}
            continue
        package = pack.pack(spec, exp / "packages")
        out[arm] = {"shellmode": spec, "commit": package.commit, "package": package.path.as_posix(),
                    "sha256": package.sha256}
        if spec == pack.WORKTREE:
            files = ["package.json", *json.loads((pack.REPO / "package.json").read_text(encoding="utf-8"))["files"]]
            diff = subprocess.run(["git", "diff", "--stat", package.commit, package.tree, "--", *files],
                                  cwd=pack.REPO, capture_output=True, text=True).stdout.strip()
            out[arm]["diff_stat"] = diff or "(no uncommitted changes to the package)"
    return out


def token_file(args: argparse.Namespace) -> Path:
    from shellmode_agent import TokenError, read_token, token_path

    path = Path(args.token_file).expanduser() if args.token_file else token_path()
    try:
        read_token(path)
    except TokenError as error:
        raise SystemExit(str(error)) from None
    return path.resolve()


def estimate(runs_by_source: dict[str, int], concurrent: int) -> str:
    minutes = sum(EST_WALL_MIN_PER_RUN[source] * n for source, n in runs_by_source.items()) / concurrent
    return f"about {minutes / 60:.1f} h at -n {concurrent} (rough: " + ", ".join(
        f"{n} {source} x ~{EST_WALL_MIN_PER_RUN[source]} min" for source, n in runs_by_source.items()) + ")"


def start(exp: Path, plan: dict) -> int:
    import supervisor

    (exp / "plan.json").write_text(json.dumps(plan, indent=2), encoding="utf-8")
    pid = supervisor.launch_detached(exp)
    if pid is None:
        print("could not start the supervisor in the background")
        return 1
    print(f"started the supervisor (pid {pid}); log {(exp / 'supervisor.log').relative_to(BENCH)}")
    print(f"  status: uv run --project bench python bench/cli.py status {exp.name}")
    print(f"  resume: uv run --project bench python bench/cli.py resume {exp.name}")
    print(f"  stop:   uv run --project bench python bench/cli.py stop {exp.name}")
    return 0


def new_experiment(name: str) -> Path:
    exp = RUNS / name
    if (exp / "plan.json").is_file():
        raise SystemExit(f"{name}: already launched; `resume {name}` continues it")
    exp.mkdir(parents=True, exist_ok=True)
    return exp


def confirm(runs: list[dict], concurrent: int, yes: bool) -> bool:
    counts = Counter(run["source"] for run in runs)
    print(f"{len(runs)} runs: " + ", ".join(f"{n} {source}" for source, n in counts.items()))
    print(f"duration: {estimate(counts, concurrent)}")
    if not yes:
        print("Nothing started. Add --yes to launch.")
    return yes


def calibrate(args: argparse.Namespace) -> int:
    if args.tasks:
        tasks = [find_task(key) for key in dict.fromkeys(args.tasks)]
    else:
        tasks = []
        for source in dict.fromkeys(args.sources or suite.SOURCES):
            found = suite.candidates(source)
            print(f"{source}: {len(found)} candidates" + ("" if found else " (none yet; skipped)"))
            tasks += found
    if unfetched(tasks):
        return 1
    runs = [{"key": {"task": t.key, "arm": "baseline", "rep": rep, "model": args.model},
             "source": t.source, "name": t.name, "split": None}
            for rep in range(1, args.reps + 1) for t in tasks]
    if not confirm(runs, args.n, args.yes):
        return 0
    path = token_file(args)
    exp = new_experiment(args.name or f"calibrate-{args.model.removeprefix('claude-')}-{stamp()}")
    plan = {"name": exp.name, "kind": "calibrate", "created": stamp(), "model": args.model,
            "judge_model": args.judge_model, "arms": plan_arms(exp, {"baseline": args.baseline}),
            "runs": runs, "max_concurrent": args.n, "token_file": path.as_posix()}
    if args.endpoint:
        plan["endpoint"] = args.endpoint
    return start(exp, plan)


def arm_order(arms: list[str], index: int, rep: int) -> list[str]:
    """The arms rotated so each goes first equally often, over consecutive tasks and over reps."""
    start = (index + rep) % len(arms)
    return arms[start:] + arms[:start]


def pick(tasks: list[dict], split: str, sources: list[str] | None) -> list[dict]:
    """The frozen tasks of one split, of the given sources only when some are given."""
    return [entry for entry in tasks if entry["split"] == split and (not sources or entry["source"] in sources)]


def ab(args: argparse.Namespace) -> int:
    try:
        specs = named(args.candidate, args.baseline)
    except ValueError as error:
        print(f"refusing: {error}")
        return 1
    frozen = harbor_io.read_json(FROZEN)
    if not frozen:
        print("no bench/frozen.json; run `freeze` on a calibration first")
        return 1
    prereg = Path(args.prereg)
    if not prereg.is_file():
        print(f"{prereg}: no pre-registration. Fill in bench/preregistration.md first, as a copy.")
        return 1
    picked = pick(frozen["tasks"], args.split, args.sources)
    if not picked:
        print(f"no {args.split} tasks" + (f" from {', '.join(args.sources)}" if args.sources else "")
              + " in bench/frozen.json")
        return 1
    # Only a source built both ways has tool schemas to choose, and the plain build is checked against the upstream one.
    variant = ({"tool_schemas": args.tool_schemas} if any(entry["source"] in suite.PLAIN_TASKS for entry in picked)
               else {})
    if args.tool_schemas == PLAIN and not variant:
        print("refusing: --tool-schemas plain, and no picked task has a plain build")
        return 1
    if unfetched([Task(entry["source"], entry["task"], tool_schemas=build) for entry in picked
                  for build in dict.fromkeys((UPSTREAM, args.tool_schemas))]):
        return 1
    drift = []
    for entry in picked:
        task = Task(entry["source"], entry["task"])
        digest = harbor_io.task_digest(task, entry["task_digest"])
        image = harbor_io.image_digest(entry["image"]) if entry["image"] else None
        if digest != entry["task_digest"]:
            drift.append(f"{entry['task']}: task {digest} != frozen {entry['task_digest']}")
        if image != entry["image_digest"]:
            drift.append(f"{entry['task']}: image {entry['image']} now {image}, frozen {entry['image_digest']}")
        if args.tool_schemas == PLAIN:
            # The plain build has no frozen digest: it is the frozen task requiring only the parameters with no default.
            drift += suite.plain_drift(task)
    if drift:
        print("refusing: tasks changed since the freeze\n  " + "\n  ".join(drift))
        return 1
    order = [CANDIDATE, *(arm for arm in specs if arm != CANDIDATE)]
    runs = []
    for rep in range(1, args.reps + 1):
        for index, entry in enumerate(picked):
            runs += [{"key": {"task": f"{entry['source']}:{entry['task']}", "arm": arm, "rep": rep,
                              "model": args.model}, "source": entry["source"], "name": entry["task"],
                      "split": entry["split"]} for arm in arm_order(order, index, rep)]
    print("arms: " + ", ".join(f"{arm} = {spec}" for arm, spec in specs.items()))
    if variant:
        print(f"AutomationBench tool schemas: {args.tool_schemas}")
    if not confirm(runs, args.n, args.yes):
        return 0
    path = token_file(args)
    exp = new_experiment(args.name or f"ab-{args.split}-{args.model.removeprefix('claude-')}-{stamp()}")
    shutil.copyfile(prereg, exp / "preregistration.md")
    plan = {"name": exp.name, "kind": "ab", "created": stamp(), "model": args.model, "judge_model": args.judge_model,
            "split": args.split, "sources": args.sources, **variant, "reps": args.reps,
            "frozen_sha256": sha256_file(FROZEN), "prereg_sha256": sha256_file(prereg),
            "arms": plan_arms(exp, specs),
            "runs": runs, "max_concurrent": args.n, "token_file": path.as_posix()}
    if args.endpoint:
        plan["endpoint"] = args.endpoint
    for arm, info in plan["arms"].items():
        print(arm_line(arm, info))
    return start(exp, plan)


def experiment(name: str | None) -> Path:
    if name and Path(name).is_dir():
        return Path(name).resolve()
    if name:
        if not (RUNS / name / "plan.json").is_file():
            raise SystemExit(f"{name}: no such experiment under bench/runs")
        return RUNS / name
    dirs = sorted((path for path in RUNS.glob("*") if (path / "plan.json").is_file()),
                  key=lambda p: (p / "plan.json").stat().st_mtime)
    if not dirs:
        raise SystemExit("no experiments under bench/runs")
    return dirs[-1]


def supervise(args: argparse.Namespace) -> int:
    import supervisor

    log = open(args.log, "a", encoding="utf-8", buffering=1)
    sys.stdout = sys.stderr = log
    return supervisor.Supervisor(experiment(args.exp)).run()


def status_cmd(args: argparse.Namespace) -> int:
    import supervisor

    print(supervisor.status(experiment(args.exp)))
    return 0


def resume(args: argparse.Namespace) -> int:
    import supervisor

    exp = experiment(args.exp)
    if supervisor.is_running(exp):
        print(f"{exp.name}: the supervisor is already running")
        return 0
    state = supervisor.read(exp / "state.json")
    state.pop("halted", None)
    if args.now:
        state.pop("paused_until", None)
    if state:
        supervisor.write(exp / "state.json", state)
    pid = supervisor.launch_detached(exp)
    print(f"{exp.name}: supervisor started (pid {pid})" if pid else "could not start the supervisor")
    return 0 if pid else 1


def stop(args: argparse.Namespace) -> int:
    exp = experiment(args.exp)
    (exp / "STOP").touch()
    print(f"{exp.name}: asked the supervisor to stop; running attempts end now and rerun on resume")
    return 0


def report_cmd(args: argparse.Namespace) -> int:
    import report

    exp = experiment(args.exp)
    plan = json.loads((exp / "plan.json").read_text(encoding="utf-8"))
    recs = report.records(exp)
    text = report.report_md(plan, recs)
    (exp / "runs.jsonl").write_text("".join(json.dumps(r) + "\n" for r in recs), encoding="utf-8")
    (exp / "report.md").write_text(text, encoding="utf-8")
    print(text)
    if lines := report.judge_lines(recs):
        print("judge cost next to agent cost, per ShellBench run:\n" + "\n".join(lines))
    if args.out:
        out = RESULTS / args.out
        out.mkdir(parents=True, exist_ok=True)
        for name in ("runs.jsonl", "report.md", "preregistration.md"):
            if (exp / name).is_file():
                shutil.copyfile(exp / name, out / name)
        print(f"copied to {out.relative_to(BENCH)}")
    return 0


def pinned_digest(task: Task, trial_of: dict[str, str]) -> str | None:
    """A local task's digest hashes its files. A registry task's is the version its calibration run used."""
    if task.local_dir is not None:
        return harbor_io.task_digest(task)
    return harbor_io.trial_task_digest(BENCH / trial_of[task.name]) or harbor_io.task_digest(task)


def freeze_cmd(args: argparse.Namespace) -> int:
    import report

    exps = [experiment(name) for name in args.exp] if args.exp else [experiment(None)]
    plans = [json.loads((exp / "plan.json").read_text(encoding="utf-8")) for exp in exps]
    if not_calibrations := [plan["name"] for plan in plans if plan["kind"] != "calibrate"]:
        print(f"not calibrations: {', '.join(not_calibrations)}")
        return 1
    config = suite.load()
    selections = {source: selection for source, selection in suite.selections(config).items()
                  if not args.sources or source in args.sources}
    published_pass_rates = {task.name: task.published_pass_rate
                            for source in suite.SOURCES for task in suite.candidates(source, config)}
    recs = [r for exp in exps for r in report.records(exp) if r["task"] in published_pass_rates]
    chosen, problems = report.freeze(recs, published_pass_rates, selections)
    if lines := report.judge_lines(recs):
        print("judge cost next to agent cost, per ShellBench run:\n" + "\n".join(lines))
    if problems:
        print("cannot freeze; too few tasks with a solved run within their source's caps:\n  "
              + "\n  ".join(problems))
        return 1
    trial_of = {r["task"]: r.get("trial_dir") for r in recs if r.get("trial_dir")}
    tasks, unpinned = [], []
    for entry in chosen:
        task = Task(entry["source"], entry["task"])
        digest = pinned_digest(task, trial_of)
        image = harbor_io.task_image(task, digest)
        image_digest = harbor_io.image_digest(image) if image else None
        if digest is None or (image and image_digest is None):
            unpinned.append(f"{entry['task']}: task digest {digest}, image {image} digest {image_digest}")
        tasks.append({**entry, "task_digest": digest, "image": image, "image_digest": image_digest})
    if unpinned:
        print("cannot freeze; could not pin these tasks (is Docker running and the registry reachable?):\n  "
              + "\n  ".join(unpinned))
        return 1
    frozen = {"created": stamp(), "calibrations": [plan["name"] for plan in plans], "model": plans[0]["model"],
              "rule": report.freeze_rule(selections), "seed": report.FREEZE_SEED, "tasks": tasks}
    FROZEN.write_text(json.dumps(frozen, indent=2) + "\n", encoding="utf-8")
    for entry in tasks:
        print(f"  {entry['split']:8} {entry['source']:16} {entry['task']}  solve rate {entry['solve_rate']:.2f}")
    print(f"wrote {FROZEN.relative_to(BENCH)}: {len(tasks)} tasks")
    return 0


def rejudge_cmd(args: argparse.Namespace) -> int:
    import rejudge

    rows = rejudge.rejudge(experiment(args.exp), args.n, args.judge_model)
    print(rejudge.summarize(rows))
    return 1 if any(row.get("error") for row in rows) else 0


def chain_cmd(args: argparse.Namespace) -> int:
    import chain

    directory = chain.chain_dir(args.name)
    if args.status:
        if not (directory / "chain.json").is_file():
            print(f"{args.name}: no chain")
            return 1
        print(chain.status(args.name))
        return 0
    if args.steps:
        steps = json.loads(Path(args.steps).read_text(encoding="utf-8"))
        if problems := chain.problems(args.name, steps, parser().parse_args):
            print("refusing:\n  " + "\n  ".join(problems))
            return 1
        try:
            chain.create(args.name, steps)
        except chain.Refused as refusal:
            print(f"refusing: {refusal}")
            return 1
    elif not (directory / "chain.json").is_file():
        print(f"{args.name}: no chain; create it with --steps <file>")
        return 1
    if chain.driver_running(directory):
        print(f"{args.name}: the driver is already running")
        return 0
    pid = chain.launch(args.name)
    if pid is None:
        print("could not start the driver in the background")
        return 1
    print(f"started the driver (pid {pid}); log {(directory / 'chain.log').relative_to(BENCH)}")
    print(f"  status: uv run --project bench python bench/cli.py chain {args.name} --status")
    return 0


def drive(args: argparse.Namespace) -> int:
    import chain

    log = open(args.log, "a", encoding="utf-8", buffering=1)
    sys.stdout = sys.stderr = log
    return chain.drive(Path(args.dir), main)


def tool_schemas_arg(command: argparse.ArgumentParser) -> None:
    command.add_argument("--tool-schemas", choices=(UPSTREAM, PLAIN), default=UPSTREAM,
                         help="AutomationBench's: upstream marks every parameter required, plain only those with no "
                              "default")


def parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="cli.py", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)

    command = commands.add_parser("fetch", help="build the ShellBench and AutomationBench task dirs")
    command.set_defaults(run=fetch)

    command = commands.add_parser("oracle", help="oracle job over one source's candidates; no model calls")
    command.add_argument("source", choices=suite.SOURCES)
    command.add_argument("--only", nargs="*", help="limit to these task names")
    command.add_argument("--show", help="print an earlier oracle job instead of running one")
    command.set_defaults(run=oracle)

    command = commands.add_parser("dry", help="every arm against a local stub with a fake token; no model calls")
    command.add_argument("--baseline", nargs="+", default=["main"],
                         help="git ref or pi:<preset>; name each of several as name=spec")
    command.add_argument("--model", default="claude-sonnet-5-5", choices=MODELS)
    command.add_argument("--judge-model", default="claude-sonnet-5-5", choices=JUDGE_MODELS)
    command.add_argument("--tasks", nargs="*", help="source:name keys; default one task per source with candidates")
    command.add_argument("--judge-task", default="shellbench:79115d-make-text-note")
    tool_schemas_arg(command)
    command.set_defaults(run=dry_cmd)

    def experiment_args(command: argparse.ArgumentParser) -> None:
        command.add_argument("--model", required=True, choices=MODELS)
        command.add_argument("--judge-model", default="claude-sonnet-5-5", choices=JUDGE_MODELS,
                             help="the ShellBench judge, as preregistration.md fixes it")
        command.add_argument("-n", type=int, default=MAX_CONCURRENT, choices=range(1, MAX_CONCURRENT + 1))
        command.add_argument("--name", help="experiment dir name under bench/runs")
        command.add_argument("--token-file", help="default: $SHELLMODE_BENCH_TOKEN_FILE or "
                                                  "~/.config/shellmode-bench/anthropic-token")
        command.add_argument("--endpoint", help=argparse.SUPPRESS)
        command.add_argument("--yes", action="store_true", help="launch; without it, only print the plan")

    command = commands.add_parser("calibrate", help="baseline arm once per candidate, in the background")
    command.add_argument("--baseline", default="main", help="git ref of the released extension")
    command.add_argument("--sources", nargs="*", choices=suite.SOURCES)
    command.add_argument("--tasks", nargs="*", help="source:name keys instead of every candidate")
    command.add_argument("--reps", type=int, default=1)
    experiment_args(command)
    command.set_defaults(run=calibrate)

    command = commands.add_parser("freeze", help="pick each source's quota from calibrations into bench/frozen.json")
    command.add_argument("exp", nargs="*", help="calibration names; default the newest")
    command.add_argument("--sources", nargs="*", choices=suite.SOURCES,
                         help="freeze only these sources; frozen.json then lists only their tasks")
    command.set_defaults(run=freeze_cmd)

    command = commands.add_parser("ab", help="baseline arms against a candidate arm, in the background")
    command.add_argument("--baseline", required=True, nargs="+",
                         help="git ref or pi:<preset>; name each of several as name=spec")
    command.add_argument("--candidate", default=pack.WORKTREE, help="git ref or pi:<preset>; default the working tree")
    command.add_argument("--split", required=True, choices=suite.SPLITS)
    command.add_argument("--sources", nargs="*", choices=suite.SOURCES, help="only these sources' tasks; default all")
    command.add_argument("--reps", type=int, default=3)
    command.add_argument("--prereg", required=True, help="the filled-in pre-registration")
    tool_schemas_arg(command)
    experiment_args(command)
    command.set_defaults(run=ab)

    for name, run, help_text in (("status", status_cmd, "done, errored and remaining runs; pause state"),
                                 ("resume", resume, "start the supervisor again; safe to repeat"),
                                 ("stop", stop, "stop the supervisor and its running attempts")):
        command = commands.add_parser(name, help=help_text)
        command.add_argument("exp", nargs="?", help="experiment name; default the newest")
        if name == "resume":
            command.add_argument("--now", action="store_true", help="drop a limit pause instead of waiting it out")
        command.set_defaults(run=run)

    command = commands.add_parser("chain", help="cli.py steps run one after another in the background, "
                                                "through limit pauses; safe to start again")
    command.add_argument("name", help="the chain's dir name under bench/runs")
    command.add_argument("--steps", help='JSON file: [{"argv": [cli args], "exp": experiment name or null}]')
    command.add_argument("--status", action="store_true", help="each step's state; experiments' run counts")
    command.set_defaults(run=chain_cmd)

    command = commands.add_parser("report", help="runs.jsonl and report.md for an experiment")
    command.add_argument("exp", nargs="?")
    command.add_argument("--out", help="also copy the committed files to bench/results/<out>")
    command.set_defaults(run=report_cmd)

    command = commands.add_parser("rejudge", help="judge saved ShellBench inputs again; reports the flip rate")
    command.add_argument("exp", nargs="?")
    command.add_argument("-n", type=int, default=10, help="how many judged runs, in task order")
    command.add_argument("--judge-model", choices=JUDGE_MODELS, help="default: the experiment's judge")
    command.set_defaults(run=rejudge_cmd)

    command = commands.add_parser("supervise")
    command.add_argument("exp")
    command.add_argument("--log", required=True)
    command.set_defaults(run=supervise)

    command = commands.add_parser("drive")
    command.add_argument("dir")
    command.add_argument("--log", required=True)
    command.set_defaults(run=drive)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = parser().parse_args(argv)
    return args.run(args)


if __name__ == "__main__":
    sys.exit(main())
