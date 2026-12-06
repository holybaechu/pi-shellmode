from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tomllib
from datetime import datetime
from pathlib import Path

import suite
from suite import BENCH, Task

HARBOR_TASK_PACKAGES = Path("~/.cache/harbor/tasks/packages").expanduser()
# Host env names that must never reach Harbor: its Pi agent forwards provider keys into the container.
SECRET_ENV = re.compile(r"^(ANTHROPIC_|CLAUDE_|OPENAI_|AGENT_JUDGE_)")


def harbor_exe() -> str:
    scripts = Path(sys.executable).parent
    return str(scripts / ("harbor.exe" if os.name == "nt" else "harbor"))


def harbor_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    env = {name: value for name, value in os.environ.items() if not SECRET_ENV.match(name)}
    env["PYTHONUTF8"] = "1"
    env["PYTHONPATH"] = str(BENCH)
    env.update(extra or {})
    return env


def write_job(config: dict, path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(config, indent=2), encoding="utf-8")
    return path


def job_command(config_path: Path) -> list[str]:
    return [harbor_exe(), "run", "-c", str(config_path), "-y", "-q"]


def run_job(config: dict, config_path: Path, env: dict[str, str] | None = None) -> int:
    write_job(config, config_path)
    return subprocess.run(job_command(config_path), env=harbor_env(env), cwd=BENCH).returncode


def trial_dirs(job_dir: Path) -> list[Path]:
    return sorted(path.parent for path in job_dir.glob("*/result.json") if path.parent.name != job_dir.name)


def read_json(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def seconds(start: str | None, end: str | None) -> float | None:
    if not start or not end:
        return None
    parse = lambda value: datetime.fromisoformat(value.replace("Z", "+00:00"))
    return (parse(end) - parse(start)).total_seconds()


def agent_seconds(result: dict) -> float | None:
    execution = result.get("agent_execution") or {}
    return seconds(execution.get("started_at"), execution.get("finished_at"))


def trial_task_digest(trial: Path) -> str | None:
    return ((read_json(trial / "lock.json") or {}).get("task") or {}).get("digest")


def task_dir(task: Task, digest: str | None = None) -> Path | None:
    """The task's files: the fetched copy, or Harbor's download of the registry task with this digest.

    Harbor keeps each version of a registry task under its digest. With no digest, the only version
    cached; None when there is none or more than one.
    """
    if task.local_dir is not None:
        return task.local_dir
    versions = HARBOR_TASK_PACKAGES / suite.registry_name(task).task_name
    if digest is not None:
        directory = versions / digest.removeprefix("sha256:")
        return directory if (directory / "task.toml").is_file() else None
    matches = list(versions.glob("*/task.toml"))
    return matches[0].parent if len(matches) == 1 else None


def task_digest(task: Task, digest: str | None = None) -> str | None:
    """The digest Harbor writes for the task in lock.json: a hash of the task dir's content."""
    from harbor.publisher.packager import Packager

    directory = task_dir(task, digest)
    return "sha256:" + Packager.compute_content_hash(directory)[0] if directory else None


def dockerfile_image(text: str) -> str | None:
    for line in text.splitlines():
        words = line.split()
        if words and words[0].upper() == "FROM":
            return next((word for word in words[1:] if not word.startswith("--")), None)
    return None


def task_image(task: Task, digest: str | None = None) -> str | None:
    directory = task_dir(task, digest)
    if directory is None:
        return None
    config = tomllib.loads((directory / "task.toml").read_text(encoding="utf-8"))
    if image := config.get("environment", {}).get("docker_image"):
        return image
    dockerfile = directory / "environment" / "Dockerfile"
    return dockerfile_image(dockerfile.read_text(encoding="utf-8")) if dockerfile.is_file() else None


def repository(image: str) -> str:
    name = image.split("@", 1)[0]
    slash = name.rfind("/")
    colon = name.rfind(":")
    return name[:colon] if colon > slash else name


def docker(*args: str) -> str | None:
    result = subprocess.run(["docker", *args], capture_output=True, text=True, errors="replace")
    return result.stdout.strip() if result.returncode == 0 else None


def image_size_mb(image: str) -> float | None:
    """The image's compressed linux/amd64 size in the registry, the download a cold run pays.

    Harbor builds each task's image from its Dockerfile and removes it afterwards, so the local
    store is no guide.
    """
    out = docker("buildx", "imagetools", "inspect", image, "--raw")
    manifest = json.loads(out) if out else {}
    if "manifests" in manifest:
        entry = next((m for m in manifest["manifests"] if (m.get("platform") or {}).get("architecture") == "amd64"
                      and (m.get("platform") or {}).get("os") == "linux"), None)
        out = docker("buildx", "imagetools", "inspect", f"{repository(image)}@{entry['digest']}", "--raw") if entry else None
        manifest = json.loads(out) if out else {}
    layers = manifest.get("layers")
    return round(sum(layer["size"] for layer in layers) / 1e6) if layers else None


def image_digest(image: str) -> str | None:
    if "@sha256:" in image:
        return image.split("@", 1)[1]
    out = docker("buildx", "imagetools", "inspect", image, "--format", "{{json .Manifest}}")
    return json.loads(out).get("digest") if out else None
