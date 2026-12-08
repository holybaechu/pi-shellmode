"""Pack Shellmode as npm would publish it, from a git ref or the working tree.

The tar holds package.json plus the package's npm `files`, under `pi-shellmode/`, with the modes git
records. Windows drops exec bits on disk and `npm pack` there drops them too, so modes come from git.
The working tree is packed as a commit of it would hold it, so its bytes match a ref's: with
core.autocrlf the files on disk have CRLF line endings that git stores as LF.
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
import subprocess
import tarfile
import tempfile
from dataclasses import dataclass
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
PREFIX = "pi-shellmode"
WORKTREE = "worktree"


@dataclass(frozen=True)
class Package:
    ref: str
    commit: str
    tree: str  # what the package holds: the commit's tree, or the worktree's as a commit would hold it
    path: Path
    sha256: str


def git(*args: str, env: dict[str, str] | None = None) -> bytes:
    return subprocess.run(["git", "-C", str(REPO), *args], check=True, capture_output=True, env=env).stdout


def _entries_at(tree: str) -> list[tuple[str, int, bytes]]:
    files = json.loads(git("show", f"{tree}:package.json"))["files"]
    listing = git("ls-tree", "-r", "-z", tree, "--", "package.json", *files).split(b"\0")
    entries = []
    for line in filter(None, listing):
        meta, path = line.decode().split("\t", 1)
        mode, kind, _ = meta.split()
        if kind == "blob":
            entries.append((path, int(mode, 8) & 0o777, git("show", f"{tree}:{path}")))
    return entries


def _worktree_tree() -> str:
    """The tree a commit of the package's files would hold now, untracked files included.

    `git add -A` into a copy of the index applies clean filters and line endings as a commit does, and
    keeps the modes the index records. The real index is never touched. The copy keeps its mtime, so git still
    rehashes a file edited in the second the index was written, rather than trust its unchanged size.
    """
    files = ["package.json", *json.loads((REPO / "package.json").read_text(encoding="utf-8"))["files"]]
    index = Path(git("rev-parse", "--path-format=absolute", "--git-path", "index").decode().strip())
    with tempfile.TemporaryDirectory() as scratch:
        env = {**os.environ, "GIT_INDEX_FILE": str(Path(scratch) / "index")}
        if index.is_file():
            shutil.copy2(index, env["GIT_INDEX_FILE"])
        # `git add` fails on an ignored path such as dist/, so name only tracked files and untracked ones git does not ignore.
        present = git("ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", *files, env=env).split(b"\0")
        git("add", "-A", "--", *(path.decode() for path in present if path), env=env)
        return git("write-tree", env=env).decode().strip()


def _tar(entries: list[tuple[str, int, bytes]]) -> bytes:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w", format=tarfile.PAX_FORMAT) as archive:
        directories = sorted({Path(path).parent.as_posix() for path, _, _ in entries} - {"."})
        for directory in [""] + directories:
            info = tarfile.TarInfo(f"{PREFIX}/{directory}".rstrip("/"))
            info.type, info.mode = tarfile.DIRTYPE, 0o755
            archive.addfile(info)
        for path, mode, data in sorted(entries):
            info = tarfile.TarInfo(f"{PREFIX}/{path}")
            info.size, info.mode = len(data), mode
            archive.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


def pack(ref: str, out_dir: Path) -> Package:
    if ref == WORKTREE:
        commit = git("rev-parse", "HEAD").decode().strip()
        tree = _worktree_tree()
    else:
        commit = git("rev-parse", "--verify", f"{ref}^{{commit}}").decode().strip()
        tree = git("rev-parse", f"{commit}^{{tree}}").decode().strip()
    data = _tar(_entries_at(tree))
    digest = hashlib.sha256(data).hexdigest()
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"pi-shellmode-{digest[:16]}.tar"
    if not path.exists():
        path.write_bytes(data)
    return Package(ref=ref, commit=commit, tree=tree, path=path, sha256=digest)
