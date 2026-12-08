import json
import os
import subprocess
import tarfile

import pytest

import pack
from pack import WORKTREE


@pytest.mark.parametrize("ref", ["2a18d4d", WORKTREE])
def test_pack_keeps_the_npm_files(ref, tmp_path):
    package = pack.pack(ref, tmp_path)
    with tarfile.open(package.path) as archive:
        members = {member.name: member for member in archive.getmembers()}
    assert "pi-shellmode/package.json" in members
    assert "pi-shellmode/src/index.ts" in members
    assert not any(name.startswith(("pi-shellmode/test/", "pi-shellmode/docs/")) for name in members)
    assert len(package.commit) == 40


def test_pack_keeps_a_committed_shim_exec_bit(tmp_path):
    with tarfile.open(pack.pack("2a18d4d", tmp_path).path) as archive:
        members = {member.name: member for member in archive.getmembers()}
    assert members["pi-shellmode/bin/tool"].mode == 0o755
    assert members["pi-shellmode/bin/tool.ps1"].mode == 0o644


def test_pack_is_deterministic(tmp_path):
    assert pack.pack("2a18d4d", tmp_path / "a").sha256 == pack.pack("2a18d4d", tmp_path / "b").sha256


def files(path) -> dict[str, tuple[int, bytes]]:
    with tarfile.open(path) as archive:
        return {m.name: (m.mode, archive.extractfile(m).read()) for m in archive.getmembers() if m.isfile()}


def test_the_worktree_packs_as_a_commit_of_it_would_hold_it(tmp_path, monkeypatch):
    repo = tmp_path / "repo"
    (repo / "src").mkdir(parents=True)
    (repo / "bin").mkdir()

    (tmp_path / "gitconfig").write_text("")
    isolated = {**os.environ, "GIT_CONFIG_GLOBAL": str(tmp_path / "gitconfig"), "GIT_CONFIG_NOSYSTEM": "1"}

    def git(*args):  # the fixture repo ignores the machine's git config: no signing, hooks or eol defaults
        subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, env=isolated)

    git("init", "-q")
    git("config", "core.autocrlf", "true")  # files on disk get CRLF; git stores LF
    git("config", "core.filemode", "false")  # as on Windows: modes come from the index alone
    (repo / "package.json").write_bytes(json.dumps({"name": "pi-shellmode", "files": ["bin", "src"]}).encode() + b"\n")
    (repo / "bin" / "tool").write_bytes(b"#!/bin/sh\nexec node \"$0.js\"\n")
    (repo / "src" / "index.ts").write_bytes(b"export const a = 1;\nexport const b = 2;\n")
    (repo / "src" / "edited.ts").write_bytes(b"// before\n")
    git("add", "-A")
    git("update-index", "--chmod=+x", "bin/tool")
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base")
    for path in ("package.json", "bin/tool", "src/index.ts", "src/edited.ts"):
        (repo / path).unlink()
    git("checkout", "--", ".")
    assert b"\r\n" in (repo / "src" / "index.ts").read_bytes()
    (repo / "src" / "edited.ts").write_bytes(b"// after\r\n")
    (repo / "src" / "new.ts").write_bytes(b"export {};\r\n")
    index = (repo / ".git" / "index").read_bytes()

    monkeypatch.setattr(pack, "REPO", repo)
    head = files(pack.pack("HEAD", tmp_path / "out").path)
    worktree = files(pack.pack(WORKTREE, tmp_path / "out").path)

    for name in ("pi-shellmode/package.json", "pi-shellmode/bin/tool", "pi-shellmode/src/index.ts"):
        assert worktree[name] == head[name]
    assert worktree["pi-shellmode/bin/tool"][0] == 0o755
    assert worktree["pi-shellmode/src/edited.ts"] == (0o644, b"// after\n")
    assert worktree["pi-shellmode/src/new.ts"] == (0o644, b"export {};\n")
    assert (repo / ".git" / "index").read_bytes() == index


def test_the_worktree_packs_a_same_size_edit_whose_mtime_matches_the_index(tmp_path, monkeypatch):
    repo = tmp_path / "repo"
    (repo / "src").mkdir(parents=True)
    (tmp_path / "gitconfig").write_text("")
    isolated = {**os.environ, "GIT_CONFIG_GLOBAL": str(tmp_path / "gitconfig"), "GIT_CONFIG_NOSYSTEM": "1"}

    def git(*args):
        subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, env=isolated)

    git("init", "-q")
    (repo / "package.json").write_bytes(json.dumps({"name": "pi-shellmode", "files": ["src"]}).encode() + b"\n")
    edited = repo / "src" / "edited.ts"
    edited.write_bytes(b"// before\n")
    git("add", "-A")
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base")
    # An edit made in the second git wrote the index: same size, same mtime as the index records for the file.
    stamp = 1_000_000_000
    os.utime(edited, (stamp, stamp))
    git("update-index", "--refresh")
    edited.write_bytes(b"// after!\n")
    os.utime(edited, (stamp, stamp))
    os.utime(repo / ".git" / "index", (stamp, stamp))

    monkeypatch.setattr(pack, "REPO", repo)
    assert files(pack.pack(WORKTREE, tmp_path / "out").path)["pi-shellmode/src/edited.ts"] == (0o644, b"// after!\n")


def test_the_worktree_packs_without_ignored_build_output(tmp_path, monkeypatch):
    repo = tmp_path / "repo"
    (repo / "src").mkdir(parents=True)
    (tmp_path / "gitconfig").write_text("")
    isolated = {**os.environ, "GIT_CONFIG_GLOBAL": str(tmp_path / "gitconfig"), "GIT_CONFIG_NOSYSTEM": "1"}

    def git(*args):
        subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, env=isolated)

    git("init", "-q")
    (repo / ".gitignore").write_bytes(b"dist/\n")
    (repo / "package.json").write_bytes(json.dumps({"name": "pi-shellmode", "files": ["src", "dist"]}).encode() + b"\n")
    (repo / "src" / "index.ts").write_bytes(b"export {};\n")
    git("add", "-A")
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base")
    (repo / "dist").mkdir()
    (repo / "dist" / "index.d.ts").write_bytes(b"export {};\n")

    monkeypatch.setattr(pack, "REPO", repo)
    assert set(files(pack.pack(WORKTREE, tmp_path / "out").path)) == {"pi-shellmode/package.json", "pi-shellmode/src/index.ts"}
