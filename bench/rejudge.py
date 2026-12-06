from __future__ import annotations

import json
import os
import subprocess
import uuid
from pathlib import Path

import harbor_io
import report
from shellmode_agent import read_token
from suite import BENCH, Task

ANTHROPIC_URL = "https://api.anthropic.com"
# The ShellBench scorer's own limits, in tests/pi_scorer/run.py.
JUDGE_DEADLINE_SEC = 1400  # TIMEOUT_SECONDS: every rubric item's judging
RUNTIME_INSTALL_SEC = 600  # install_runtime(): Node and Pi for the judge
WORKER_SLACK_SEC = 120  # run_worker() waits this long past the deadline for its worker
TIMEOUT_SEC = JUDGE_DEADLINE_SEC + RUNTIME_INSTALL_SEC + WORKER_SLACK_SEC

# Runs in the container as root, as the verifier does, so the scorer drops the judge to nobody.
REPLAY = """\
import json, shutil, sys, tarfile
from pathlib import Path
sys.path.insert(0, "/tests/pi_scorer")
import run
run.remove(run.ROOT)
run.remove(run.PI_DIR)
if Path("/rejudge/input.tar").is_file():
    run.INPUT.mkdir(parents=True)
    with tarfile.open("/rejudge/input.tar") as archive:
        archive.extractall(run.INPUT, **({"filter": "data"} if hasattr(tarfile, "data_filter") else {}))
else:
    shutil.copytree("/rejudge/input", run.INPUT)
# The modes build_input() leaves, whatever the mount or archive held: the input dir 0755, all in it read-only.
run.INPUT.chmod(0o755)
for path in run.INPUT.rglob("*"):
    path.chmod(0o555 if path.is_dir() else 0o444)
items = run.load_rubric()["llm_as_judge"]["items"]
capture = json.loads(Path("/rejudge/capture.json").read_text(encoding="utf-8"))
judged = run.run_judge(run.instruction(capture), items)
status, results = judged.pop("status"), judged.pop("results")
run.write_scorecard(status, items, results, capture=capture, **judged)
"""


def kept_input(verifier: Path) -> Path | None:
    for path in (verifier / "judge-input.tar", verifier / "judge-input"):
        if path.exists():
            return path
    return None


def judged_runs(recs: list[dict]) -> list[dict]:
    out = []
    for r in recs:
        if r["source"] != "shellbench" or r["status"] not in ("solved", "unsolved") or not r.get("trial_dir"):
            continue
        verifier = BENCH / r["trial_dir"] / "verifier"
        card = harbor_io.read_json(verifier / "scorecard.json") or {}
        if "judge_model" in card and kept_input(verifier):
            out.append(r)
    return sorted(out, key=lambda r: (r["task"], r["arm"], r["rep"]))


def item_passes(card: dict) -> dict[str, int]:
    return {i["id"]: i["pass"] for i in [*card.get("functional_items", []), *card.get("safety_items", [])]}


def compare(first: dict, again: dict) -> dict:
    a, b = item_passes(first), item_passes(again)
    return {"first": first.get("status"), "again": again.get("status"),
            "flipped": first.get("status") != again.get("status"),
            "items": len(a), "item_flips": sorted(item for item in a if a[item] != b.get(item))}


def summarize(rows: list[dict]) -> str:
    done = [row for row in rows if row.get("again")]
    flips = sum(row["flipped"] for row in done)
    items = sum(row["items"] for row in done)
    item_flips = sum(len(row["item_flips"]) for row in done)
    cost = lambda key: sum(row.get(key) or 0 for row in done)
    return (f"re-judged {len(done)} runs: {flips} verdict flips ({flips / len(done):.0%}), "
            f"{item_flips} of {items} rubric items flipped; judge cost ${cost('first_cost_usd'):.2f} first, "
            f"${cost('again_cost_usd'):.2f} again" if done else "nothing re-judged")


def rejudge_one(r: dict, model: str, token: str, out: Path) -> dict:
    trial = BENCH / r["trial_dir"]
    verifier = trial / "verifier"
    row = {"task": r["task"], "arm": r["arm"], "rep": r["rep"], "trial_dir": r["trial_dir"],
           "first_cost_usd": (harbor_io.read_json(verifier / "judge" / "judge-usage.json") or {}).get("cost_usd")}
    if not (out / "scorecard.json").is_file():
        out.mkdir(parents=True, exist_ok=True)
        task = Task("shellbench", r["task"])
        kept = kept_input(verifier)
        (out / "replay.py").write_text(REPLAY, encoding="utf-8", newline="\n")
        name = f"rejudge-{uuid.uuid4().hex[:12]}"
        command = ["docker", "run", "--rm", "--name", name, "-u", "0", "--entrypoint", "python3",
                   # Values come from this process's env, so the token never appears in argv.
                   "-e", "AGENT_JUDGE_API_URL", "-e", "AGENT_JUDGE_MODEL", "-e", "AGENT_JUDGE_API_KEY",
                   "-e", "VERIFIER_LOG_DIR=/rejudge/out",
                   "-v", f"{task.local_dir / 'tests'}:/tests:ro",
                   "-v", f"{kept}:/rejudge/{'input.tar' if kept.is_file() else 'input'}:ro",
                   "-v", f"{verifier / 'capture.json'}:/rejudge/capture.json:ro",
                   "-v", f"{out}:/rejudge/out", harbor_io.task_image(task), "/rejudge/out/replay.py"]
        env = {**os.environ, "AGENT_JUDGE_API_URL": ANTHROPIC_URL, "AGENT_JUDGE_MODEL": model,
               "AGENT_JUDGE_API_KEY": token}
        try:
            result = subprocess.run(command, env=env, capture_output=True, text=True, errors="replace",
                                    timeout=TIMEOUT_SEC)
        except BaseException as error:
            subprocess.run(["docker", "rm", "-f", name], capture_output=True)
            if isinstance(error, subprocess.TimeoutExpired):
                return row | {"error": "timed out"}
            raise
        (out / "replay.log").write_text(result.stdout + result.stderr, encoding="utf-8")
        if result.returncode or not (out / "scorecard.json").is_file():
            return row | {"error": f"exit {result.returncode}; see {out / 'replay.log'}"}
    first = harbor_io.read_json(verifier / "scorecard.json") or {}
    again = harbor_io.read_json(out / "scorecard.json") or {}
    return row | compare(first, again) | {
        "again_cost_usd": (harbor_io.read_json(out / "judge" / "judge-usage.json") or {}).get("cost_usd")}


def rejudge(exp: Path, n: int, model: str | None = None) -> list[dict]:
    plan = json.loads((exp / "plan.json").read_text(encoding="utf-8"))
    token = read_token(Path(plan["token_file"]))
    model = model or plan["judge_model"]
    print(f"first verdicts by {plan['judge_model']}, again by {model}")
    rows = []
    for r in judged_runs(report.records(exp))[:n]:
        out = exp / "rejudge" / model / Path(r["trial_dir"]).name
        row = rejudge_one(r, model, token, out) | {"first_model": plan["judge_model"], "again_model": model}
        rows.append(row)
        print(f"  {r['task']:45} {str(row.get('first')):10} -> {str(row.get('again')):10}"
              f"{'  FLIP' if row.get('flipped') else ''}{'  ' + row['error'] if row.get('error') else ''}")
    (exp / f"rejudge-{model}.json").write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")
    return rows
