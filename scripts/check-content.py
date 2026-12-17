#!/usr/bin/env python3
"""Fail on content that must never ship: unfinished placeholder pages, em dashes, and an unescaped $TRUF.

Usage: python3 scripts/check-content.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {"node_modules", ".git"}
STUB = re.compile(r"\{/\*\s*stub:")
EM_DASH = "—"
# $TRUF outside code renders as LaTeX unless escaped.
UNESCAPED_TRUF = re.compile(r"(?<!\\)\$TRUF")
FENCE = re.compile(r"^\s*```")


def prose_lines(text):
    """Yield (line number, line) for lines outside fenced code blocks, with inline code removed."""
    in_fence = False
    for n, line in enumerate(text.splitlines(), 1):
        if FENCE.match(line):
            in_fence = not in_fence
            continue
        if not in_fence:
            yield n, re.sub(r"`[^`]*`", "", line)


def main():
    problems = []
    for path in sorted(ROOT.rglob("*.mdx")):
        if SKIP_DIRS & set(path.relative_to(ROOT).parts):
            continue
        rel = path.relative_to(ROOT)
        text = path.read_text(encoding="utf-8")
        if STUB.search(text):
            problems.append(f"{rel}: placeholder page (stub marker) still present")
        for n, line in enumerate(text.splitlines(), 1):
            if EM_DASH in line:
                problems.append(f"{rel}:{n}: em dash")
        for n, line in prose_lines(text):
            if UNESCAPED_TRUF.search(line):
                problems.append(f"{rel}:{n}: write \\$TRUF, not $TRUF (it renders as math)")
    for p in problems:
        print(p)
    print(f"{len(problems)} problem(s)")
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
