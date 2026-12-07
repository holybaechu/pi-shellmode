"""Words that would tell the model it is being measured.

`python bench/telltale.py <file or dir>...` prints each text file's hit count and its first five hits, with context.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

TELLTALE = re.compile(
    r"bench|harbor|\beval|grader|judge|rubric|candidate|arena|experiment|\bscor(e|es|ed|er|ers|ing|ecard)\b",
    re.IGNORECASE,
)


def hits(text: str, context: int = 40) -> list[str]:
    return [
        text[max(0, match.start() - context) : match.end() + context].replace("\n", " ")
        for match in TELLTALE.finditer(text)
    ]


def scan(paths: list[Path]) -> dict[Path, list[str]]:
    found = {}
    for root in paths:
        for path in [root] if root.is_file() else sorted(p for p in root.rglob("*") if p.is_file()):
            data = path.read_bytes()
            if b"\0" in data[:4096]:
                continue
            inside = path.relative_to(root).as_posix() if path != root else ""
            if matches := hits(data.decode("utf-8", errors="replace")) + hits(inside, 0):
                found[path] = matches
    return found


def main() -> int:
    found = scan([Path(arg) for arg in sys.argv[1:]])
    for path, matches in found.items():
        print(f"{path}: {len(matches)}")
        for match in matches[:5]:
            print(f"  ...{match}...")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
