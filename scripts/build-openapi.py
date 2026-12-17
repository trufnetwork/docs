#!/usr/bin/env python3
"""Build api/openapi.json for the Trufscan API v1 reference.

Input: the indexer's generated Swagger 2.0 file (api/docs/swagger.json).
Output: an OpenAPI 3 spec with only the public v1 operations, the network
moved into the server URL, bearer auth, and a "Live" or "Coming soon" tag on
each operation taken from the live capabilities endpoint.

Usage: python3 scripts/build-openapi.py path/to/swagger.json
"""
import json
import os
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

OUT = Path(os.environ.get("OPENAPI_OUT") or Path(__file__).resolve().parent.parent / "api" / "openapi.json")
API_BASE = "https://api.trufscan.io"
V1_PREFIX = "/{network}/v1"
# Not part of the public API: an indexing health job and the catch-all that rejects unknown networks.
EXCLUDED = {("post", "/bridge/monitor"), ("get", "/{path}")}
# Readable without a key. The credential routes are how a caller gets one.
OPEN_NAMESPACES = {"health", "capabilities", "credentials"}
# Always answer: capabilities is how clients learn which namespaces are live, and
# credentials is not a gated namespace, so capabilities never lists it.
ALWAYS_LIVE = {"capabilities", "credentials"}
# Paid credentials need the payment service. Until it runs on mainnet, these
# answer 503 unavailable and are labelled Coming soon.
PAYMENT_ROUTES = {"/credentials/quote", "/credentials/redemptions"}
LIVE_TAG, COMING_TAG = "Live", "Coming soon"


def live_namespaces(network="mainnet"):
    with urllib.request.urlopen(f"{API_BASE}/{network}/v1/capabilities", timeout=30) as r:
        return set(json.load(r)["data"]["namespaces"])


def payments_live(network="mainnet"):
    """With payments not set up for the network, the quote route answers any
    preset with 503 unavailable. Once they are, an unknown preset is 400."""
    try:
        urllib.request.urlopen(f"{API_BASE}/{network}/v1/credentials/quote?preset=probe&days=1", timeout=30)
    except urllib.error.HTTPError as e:
        return e.code != 503
    return True


def convert(swagger_path):
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "openapi.json"
        subprocess.run(
            ["npx", "-y", "swagger2openapi@7", "--patch", "-o", str(out), swagger_path],
            check=True,
        )
        return json.loads(out.read_text())


def main(swagger_path):
    spec = convert(swagger_path)
    live = live_namespaces()
    paid = payments_live()
    paths = {}
    for path, ops in spec["paths"].items():
        if not path.startswith(V1_PREFIX + "/"):
            continue
        short = path[len(V1_PREFIX):]
        namespace = short.split("/")[1]
        kept = {}
        for method, op in ops.items():
            if (method, short) in EXCLUDED:
                continue
            op["parameters"] = [p for p in op.get("parameters", []) if p.get("name") != "network" or p.get("in") != "path"]
            op["tags"] = [namespace.capitalize()]
            if namespace in OPEN_NAMESPACES:
                op["security"] = []
            is_live = namespace in live | ALWAYS_LIVE and (short not in PAYMENT_ROUTES or paid)
            op["x-mint"] = {"metadata": {"tag": LIVE_TAG if is_live else COMING_TAG}}
            kept[method] = op
        if kept:
            paths[short] = kept
    spec["paths"] = paths
    spec["info"] = {
        "title": "Trufscan API",
        "version": "v1",
        "description": "Read TRUF.NETWORK data and send transactions over HTTPS. Private beta.",
    }
    spec["servers"] = [{
        "url": API_BASE + "/{network}/v1",
        "variables": {"network": {"default": "mainnet", "enum": ["mainnet", "testnet"]}},
    }]
    spec.setdefault("components", {})["securitySchemes"] = {
        "bearerAuth": {"type": "http", "scheme": "bearer", "description": "Your Trufscan API key."}
    }
    spec["security"] = [{"bearerAuth": []}]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(spec, indent=2) + "\n")
    counts = {}
    for ops in paths.values():
        for op in ops.values():
            t = op["x-mint"]["metadata"]["tag"]
            counts[t] = counts.get(t, 0) + 1
    print(f"wrote {OUT} with {sum(counts.values())} operations: {counts}; live namespaces: {sorted(live)}; payments live: {paid}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
