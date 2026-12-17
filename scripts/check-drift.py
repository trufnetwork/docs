#!/usr/bin/env python3
"""Report where the docs have fallen behind the code and the live API.

Checks:
- SDK versions on the fact sheet against the latest npm and GitHub releases, and any other
  page that names an older SDK version.
- Live or Coming soon labels in api/openapi.json against the live capabilities endpoint.
- With --swagger PATH (the indexer's api/docs/swagger.json), endpoints added to or removed
  from the API since api/openapi.json was generated.

Writes a Markdown report to stdout. Exit code 1 when anything drifted.
Usage: python3 scripts/check-drift.py [--swagger PATH]
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FACT_SHEET = ROOT / "reference" / "fact-sheet.mdx"
SPEC = ROOT / "api" / "openapi.json"
API_BASE = "https://api.trufscan.io"
LIVE_TAG = "Live"
ALWAYS_LIVE = {"capabilities", "credentials"}
PAYMENT_ROUTES = ("/credentials/quote", "/credentials/redemptions")
SDKS = {
    "sdk-js": {"npm": "@trufnetwork/sdk-js"},
    "sdk-go": {"github": "trufnetwork/sdk-go"},
    "sdk-py": {"github": "trufnetwork/sdk-py"},
}


def get_json(url):
    req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "docs-drift-check"})
    token = os.environ.get("GITHUB_TOKEN")
    if token and url.startswith("https://api.github.com/"):
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def latest(sdk):
    src = SDKS[sdk]
    if "npm" in src:
        return get_json(f"https://registry.npmjs.org/{src['npm']}/latest")["version"]
    return get_json(f"https://api.github.com/repos/{src['github']}/releases/latest")["tag_name"]


def norm(v):
    return v.lstrip("v")


def documented_versions():
    """SDK name -> version, read from the fact sheet's SDK table rows."""
    found = {}
    for line in FACT_SHEET.read_text(encoding="utf-8").splitlines():
        for sdk in SDKS:
            if line.startswith("|") and f"github.com/trufnetwork/{sdk})" in line:
                m = re.search(r"\|\s*(v?\d+\.\d+\.\d+)\s*\|", line)
                if m:
                    found[sdk] = m.group(1)
    return found


def check_sdks(report):
    drift = False
    documented = documented_versions()
    for sdk in SDKS:
        doc = documented.get(sdk)
        new = latest(sdk)
        if doc is None:
            report.append(f"- {sdk}: no version found on the fact sheet (latest is {new}).")
            drift = True
        elif norm(doc) != norm(new):
            report.append(f"- {sdk}: the docs show {doc}, the latest release is {new}.")
            drift = True
            for path in sorted(ROOT.rglob("*.mdx")):
                if "node_modules" in path.parts:
                    continue
                if norm(doc) in path.read_text(encoding="utf-8"):
                    report.append(f"  - {path.relative_to(ROOT)} names {doc}.")
    return drift


def check_labels(report):
    drift = False
    live = set(get_json(f"{API_BASE}/mainnet/v1/capabilities")["data"]["namespaces"]) | ALWAYS_LIVE
    spec = json.loads(SPEC.read_text(encoding="utf-8"))
    labelled = {}
    for path, ops in spec["paths"].items():
        ns = path.split("/")[1]
        for op in ops.values():
            labelled.setdefault(ns, set()).add(op.get("x-mint", {}).get("metadata", {}).get("tag"))
    for ns, tags in sorted(labelled.items()):
        shows_live = LIVE_TAG in tags
        if shows_live != (ns in live):
            state = "live" if ns in live else "not live"
            report.append(f"- `{ns}` is {state} on mainnet, but the reference labels it {'Live' if shows_live else 'Coming soon'}. Rerun scripts/build-openapi.py.")
            drift = True
    try:
        urllib.request.urlopen(f"{API_BASE}/mainnet/v1/credentials/quote?preset=probe&days=1", timeout=30)
        paid = True
    except urllib.error.HTTPError as e:
        paid = e.code != 503
    for route in PAYMENT_ROUTES:
        for op in spec["paths"].get(route, {}).values():
            shows_live = op.get("x-mint", {}).get("metadata", {}).get("tag") == LIVE_TAG
            if shows_live != paid:
                report.append(f"- Paid credentials are {'live' if paid else 'not live'} on mainnet, but the reference labels `{route}` {'Live' if shows_live else 'Coming soon'}. Rerun scripts/build-openapi.py.")
                drift = True
    for ns in sorted(live - set(labelled)):
        report.append(f"- `{ns}` is live on mainnet but has no endpoints in the reference.")
        drift = True
    return drift


def operations(spec):
    return {(m.upper(), p) for p, ops in spec["paths"].items() for m in ops}


def check_endpoints(report, swagger):
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "openapi.json"
        env = dict(os.environ, OPENAPI_OUT=str(out))
        subprocess.run([sys.executable, str(ROOT / "scripts" / "build-openapi.py"), swagger], check=True, env=env, stdout=subprocess.DEVNULL)
        fresh = operations(json.loads(out.read_text()))
    current = operations(json.loads(SPEC.read_text(encoding="utf-8")))
    added, removed = sorted(fresh - current), sorted(current - fresh)
    for m, p in added:
        report.append(f"- New endpoint not in the reference: `{m} {p}`.")
    for m, p in removed:
        report.append(f"- Endpoint in the reference but no longer in the API: `{m} {p}`.")
    return bool(added or removed)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--swagger", help="path to the indexer's swagger.json")
    args = ap.parse_args()
    sections, drift = [], False
    for title, fn in (("SDK releases", check_sdks), ("API labels", check_labels)):
        lines = []
        drift |= fn(lines)
        sections.append((title, lines))
    if args.swagger:
        lines = []
        drift |= check_endpoints(lines, args.swagger)
        sections.append(("API endpoints", lines))
    else:
        sections.append(("API endpoints", ["- Not checked: no swagger.json was given."]))
    print("# Docs drift report\n")
    for title, lines in sections:
        print(f"## {title}\n")
        print("\n".join(lines) if lines else "- Up to date.")
        print()
    sys.exit(1 if drift else 0)


if __name__ == "__main__":
    main()
