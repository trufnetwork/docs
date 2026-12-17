#!/usr/bin/env python3
"""Extract every JavaScript, Python and Go program from the docs and check that it compiles.

JavaScript: `node --check` (syntax). Python: `py_compile`. Go: `go vet` in its own module,
which also resolves the real SDK packages. Fragments (Go without `package main`) are skipped.

Usage: python3 scripts/check-samples.py [--keep DIR]
"""
import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {"node_modules", ".git"}
FENCE_OPEN = re.compile(r"^(\s*)```(\w+)(?:\s+(.*))?$")
LANGS = {"js": "js", "javascript": "js", "python": "py", "go": "go"}


def extract():
    """Yield (source file, line, kind, code) for each code block in a checked language."""
    for path in sorted(ROOT.rglob("*.mdx")):
        if SKIP_DIRS & set(path.relative_to(ROOT).parts):
            continue
        lines = path.read_text(encoding="utf-8").splitlines()
        i = 0
        while i < len(lines):
            m = FENCE_OPEN.match(lines[i])
            if not m or m.group(2).lower() not in LANGS:
                i += 1
                continue
            indent, kind, start = len(m.group(1)), LANGS[m.group(2).lower()], i + 1
            body = []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith("```"):
                body.append(lines[i][indent:] if lines[i][:indent].strip() == "" else lines[i])
                i += 1
            i += 1
            yield path.relative_to(ROOT), start, kind, "\n".join(body) + "\n"


def run(cmd, cwd):
    env = dict(os.environ, GOFLAGS=os.environ.get("GOFLAGS", "-p=2"))
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, env=env)
    return r.returncode, (r.stdout + r.stderr).strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--keep", help="write extracted samples here instead of a temp dir")
    args = ap.parse_args()
    work = Path(args.keep) if args.keep else Path(tempfile.mkdtemp(prefix="doc-samples-"))
    work.mkdir(parents=True, exist_ok=True)
    failures, checked, skipped = [], 0, 0
    for n, (src, line, kind, code) in enumerate(extract()):
        where = f"{src}:{line}"
        d = work / f"{n:03d}"
        d.mkdir(exist_ok=True)
        if kind == "js":
            f = d / "sample.mjs"
            f.write_text(code)
            rc, out = run(["node", "--check", str(f)], d)
        elif kind == "py":
            f = d / "sample.py"
            f.write_text(code)
            rc, out = run([sys.executable, "-m", "py_compile", str(f)], d)
        else:
            if "package main" not in code:
                skipped += 1
                continue
            (d / "main.go").write_text(code)
            rc, out = run(["go", "mod", "init", "sample"], d)
            if rc == 0:
                rc, out = run(["go", "mod", "tidy"], d)
            if rc == 0:
                rc, out = run(["go", "vet", "./..."], d)
        checked += 1
        if rc != 0:
            failures.append(f"{where} ({kind}):\n{out}")
    for f in failures:
        print("FAIL", f, "\n")
    print(f"{checked} checked, {skipped} fragments skipped, {len(failures)} failed")
    if not args.keep:
        shutil.rmtree(work, ignore_errors=True)
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
