#!/usr/bin/env python3
"""Print a Dokploy Compose service's deployment status.

Usage: dokploy_status.py <composeId>
Env:   DOKPLOY_URL, DOKPLOY_API_KEY

Reads project.all rather than compose.one. Both should work; project.all is the
one actually verified against this instance (2026-10-09), and a status poll is
the wrong place to find out an endpoint guess was wrong.

Prints the status ("done", "running", "error", ...) on stdout, or nothing if the
service is not found. Exits non-zero only on a transport/parse failure, so the
caller can distinguish "cannot ask" from "asked, not finished yet".
"""
import json
import os
import sys
import urllib.error
import urllib.request


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: dokploy_status.py <composeId>", file=sys.stderr)
        return 2
    want = sys.argv[1]

    base = os.environ["DOKPLOY_URL"].rstrip("/")
    req = urllib.request.Request(
        f"{base}/api/project.all",
        headers={
            "x-api-key": os.environ["DOKPLOY_API_KEY"],
            # Explicit UA is REQUIRED, not cosmetic. tanzu.pololabs.io is behind
            # Cloudflare, which answers urllib's default "Python-urllib/3.x" with
            # HTTP 403 while accepting every other UA tried (curl, python-requests,
            # an arbitrary string). Verified 2026-10-09: same key, same endpoint,
            # 200 via curl and 403 via urllib's default.
            "User-Agent": "helm-server-ci",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            projects = json.load(r)
    except (urllib.error.URLError, json.JSONDecodeError, TimeoutError) as e:
        print(f"could not read project.all: {e}", file=sys.stderr)
        return 1

    # Compose services are nested per environment, not on the project directly.
    for project in projects:
        for env in project.get("environments") or []:
            for compose in env.get("compose") or []:
                if compose.get("composeId") == want:
                    print(compose.get("composeStatus") or "")
                    return 0

    print(f"no compose service with id {want}", file=sys.stderr)
    return 0  # asked successfully; the service just is not there


if __name__ == "__main__":
    sys.exit(main())
