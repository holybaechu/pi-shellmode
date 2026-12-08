"""Fetch the ShellBench candidates and apply the overlay.

The overlay changes four things and leaves the scorer's logic alone:
- The judge runs Pi 1.7.0 with the anthropic provider and a Claude model, and gets its token through
  auth.json. The real token stays in the scorer's key proxy; auth.json holds the proxy's own token.
- Paths the agent could see no longer say "shellbench" (the /app snapshot, the setup marker and dir).
- Files git marks executable get their exec bit back, since a Windows checkout drops it.
- run.py keeps the judge's input in judge-input.tar, so `rejudge` can grade it again.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import suite

REPO_DIR = suite.CACHE / "shellbench" / "repo"


class OverlayError(RuntimeError):
    pass


def replace_exact(path: Path, old: str, new: str, count: int = 1) -> None:
    text = path.read_bytes().decode("utf-8")
    if text.count(old) != count:
        raise OverlayError(f"{path}: expected {count} of {old!r}, found {text.count(old)}")
    path.write_bytes(text.replace(old, new).encode("utf-8"))


RUN_PY = [
    ('SNAPSHOT = Path("/opt/shellbench-initial-app.tar")', 'SNAPSHOT = Path("/opt/initial-app.tar")'),
    ('"node_modules", ".shellbench"}', '"node_modules", ".shellbench", ".setup"}'),
    ('PI_VERSION = "1.0.0"', 'PI_VERSION = "1.7.0"'),
    ('DEFAULT_URL = "https://api.openai.com/v1"', 'DEFAULT_URL = "https://api.anthropic.com"'),
    (
        'DEFAULT_MODEL = "gpt-6.1-sol"',
        'DEFAULT_MODEL = "claude-opus-5-5"\nJUDGE_MODELS = {"claude-opus-5-5", "claude-sonnet-5-5"}',
    ),
    ('"api": "openai-responses" if openai else "openai-completions",', '"api": "anthropic-messages",'),
    ('"model": f"judge/{model}",', '"model": f"anthropic/{model}",'),
    (
        '    key = os.environ.get("AGENT_JUDGE_API_KEY")\n',
        "    if model not in JUDGE_MODELS:\n"
        '        raise ValueError(f"AGENT_JUDGE_MODEL must be one of {sorted(JUDGE_MODELS)}")\n'
        '    key = os.environ.get("AGENT_JUDGE_API_KEY")\n',
    ),
    (
        "    token = secrets.token_urlsafe(32)\n",
        "    # Pi sends an sk-ant-oat key as a subscription token (Bearer); the proxy swaps in the real one.\n"
        '    token = "sk-ant-oat01-" + secrets.token_urlsafe(32)\n',
    ),
    (
        "        judged = run_judge(instruction(capture), items)\n",
        "        # Keep what the judge reads, so `rejudge` can grade the same input again. One archive, since\n"
        "        # the agent's file names need not be valid on the host. Best effort: a failure leaves none and\n"
        "        # never changes the grade.\n"
        '        kept = LOG_DIR / "judge-input.tar"\n'
        "        try:\n"
        '            with tarfile.open(kept.with_suffix(".tmp"), "w") as archive:\n'
        '                archive.add(INPUT, arcname=".")\n'
        '            os.replace(kept.with_suffix(".tmp"), kept)\n'
        "        except Exception:\n"
        "            try:\n"
        '                kept.with_suffix(".tmp").unlink(missing_ok=True)\n'
        "            except OSError:\n"
        "                pass\n"
        "        judged = run_judge(instruction(capture), items)\n",
    ),
]

WORKER_PY = [
    ('        "judge-endpoint" if config["base_url"] else provider,\n', "        provider,\n"),
    (
        '    if config["base_url"]:\n        write(\n            root / "models.json",',
        '    if config["api"] == "anthropic-messages":\n'
        "        # Pi's anthropic provider pointed at the key proxy; auth.json holds the proxy token.\n"
        '        provider, model = config["model"].split("/", 1)\n'
        '        write(root / "models.json",\n'
        '              {"providers": {provider: {"baseUrl": config["base_url"], "modelOverrides": {model: metadata}}}})\n'
        '        write(root / "auth.json", {provider: {"type": "api_key", "key": os.environ[config["api_key_env"]]}})\n'
        '        (root / "auth.json").chmod(0o600)\n'
        '    elif config["base_url"]:\n        write(\n            root / "models.json",',
    ),
]


def overlay(task_dir: Path, executable: list[str]) -> None:
    toml = task_dir / "task.toml"
    text = toml.read_text(encoding="utf-8")
    if "/opt/shellbench-initial-app.tar" in text:
        replace_exact(toml, "/opt/shellbench-initial-app.tar", "/opt/initial-app.tar", count=2)
    setup = task_dir / "environment" / ".shellbench"
    if setup.is_dir():
        replace_exact(toml, "/opt/.shellbench-setup-done", "/opt/.setup-done")
        replace_exact(toml, "/app/.shellbench/setup.sh", "/app/.setup/setup.sh")
        replace_exact(setup / "setup.sh", "touch /opt/.shellbench-setup-done", "touch /opt/.setup-done")
        replace_exact(setup / "setup.sh", "rm -rf /app/.shellbench", "rm -rf /app/.setup")
        setup.rename(setup.with_name(".setup"))
    if executable:
        # Harbor copies environment/ into /app before this healthcheck, which runs before the snapshot.
        chmod = "chmod +x " + " ".join(f"/app/{path}" for path in executable) + " && "
        replace_exact(toml, 'command = "{ test -e /opt/initial-app.tar', f'command = "{chmod}{{ test -e /opt/initial-app.tar')
    scorer = task_dir / "tests" / "pi_scorer"
    if scorer.is_dir():
        for old, new in RUN_PY:
            replace_exact(scorer / "run.py", old, new)
        for old, new in WORKER_PY:
            replace_exact(scorer / "worker.py", old, new)


def git(*args: str, cwd: Path | None = None, env: dict | None = None) -> None:
    subprocess.run(["git", "-c", "core.longpaths=true", "-c", "core.autocrlf=false", *args], cwd=cwd, check=True,
                   env={**os.environ, **(env or {})})


def fetch() -> list[Path]:
    config = suite.load()["sources"]["shellbench"]
    names = [task.name for task in suite.candidates("shellbench")]
    if not (REPO_DIR / ".git").is_dir():
        REPO_DIR.parent.mkdir(parents=True, exist_ok=True)
        git("clone", "--no-checkout", config["repo"], str(REPO_DIR), env={"GIT_LFS_SKIP_SMUDGE": "1"})
    git("checkout", "--force", config["commit"], cwd=REPO_DIR, env={"GIT_LFS_SKIP_SMUDGE": "1"})
    git("lfs", "pull", "--include", ",".join(f"tasks/{name}/**" for name in names), cwd=REPO_DIR)
    modes = json.loads((REPO_DIR / "task-modes.json").read_text(encoding="utf-8"))
    out = []
    for name in names:
        target = suite.SHELLBENCH_TASKS / name
        if target.exists():
            shutil.rmtree(target)
        shutil.copytree(REPO_DIR / "tasks" / name, target)
        prefix = f"{name}/environment/"
        overlay(target, [path[len(prefix):] for path, x in modes.items() if x and path.startswith(prefix)])
        out.append(target)
    return out
