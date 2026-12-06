import pytest

import harbor_io
from suite import Task

TASK = Task("swe-rebench", "mozilla-ai__any-llm-1121")


@pytest.fixture
def versions(tmp_path, monkeypatch):
    monkeypatch.setattr(harbor_io, "HARBOR_TASK_PACKAGES", tmp_path)

    def cache(digest: str, task: Task = TASK, org: str = "ibragim-badertdinov") -> None:
        (tmp_path / org / task.name / digest).mkdir(parents=True)
        (tmp_path / org / task.name / digest / "task.toml").write_text("")

    return cache


def test_a_registry_task_resolves_to_the_version_with_its_digest(versions, tmp_path):
    versions("a" * 64)
    versions("f" * 64)
    assert harbor_io.task_dir(TASK, "sha256:" + "a" * 64) == tmp_path / "ibragim-badertdinov" / TASK.name / ("a" * 64)
    assert harbor_io.task_dir(TASK, "sha256:" + "b" * 64) is None


def test_without_a_digest_only_a_single_cached_version_resolves(versions, tmp_path):
    assert harbor_io.task_dir(TASK) is None
    versions("a" * 64)
    assert harbor_io.task_dir(TASK) == tmp_path / "ibragim-badertdinov" / TASK.name / ("a" * 64)
    versions("f" * 64)
    assert harbor_io.task_dir(TASK) is None


def test_each_registry_task_is_cached_under_its_dataset_org(versions, tmp_path):
    terminal = Task("terminal-bench", "cad-model")
    versions("c" * 64, terminal, "terminal-bench")
    versions("c" * 64, TASK, "swe-rebench")
    assert harbor_io.task_dir(terminal) == tmp_path / "terminal-bench" / "cad-model" / ("c" * 64)
    assert harbor_io.task_dir(TASK) is None


@pytest.mark.parametrize(("dockerfile", "image"), [
    ("FROM python:3.12-slim\n", "python:3.12-slim"),
    ("# syntax=docker/dockerfile:1\nARG V=1\nFROM --platform=linux/amd64 ubuntu:24.04 AS base\nFROM base\n", "ubuntu:24.04"),
    ("from\tregistry.local:5000/app\n", "registry.local:5000/app"),
])
def test_the_image_is_the_first_from(dockerfile, image):
    assert harbor_io.dockerfile_image(dockerfile) == image


@pytest.mark.parametrize(("image", "name"), [
    ("python:3.12", "python"),
    ("registry.local:5000/app", "registry.local:5000/app"),
    ("registry.local:5000/team/app:1.2", "registry.local:5000/team/app"),
    ("ghcr.io/org/app@sha256:" + "0" * 64, "ghcr.io/org/app"),
])
def test_the_repository_drops_only_the_tag_and_digest(image, name):
    assert harbor_io.repository(image) == name
