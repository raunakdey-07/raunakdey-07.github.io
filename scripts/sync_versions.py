"""Keep the package versions shown on the page in step with PyPI.

Each element written as <span data-pypi="NAME">vX.Y.Z</span> in index.html is
updated to the latest release of NAME on PyPI. If PyPI can't be reached, the
page keeps the version it already shows. Run: python scripts/sync_versions.py
"""

import json
import re
import sys
import urllib.request
from pathlib import Path

PAGE = Path(__file__).resolve().parent.parent / "index.html"
MARKED = re.compile(r'(<span data-pypi="([\w.-]+)">)v([^<]*)(</span>)')
VERSION = re.compile(r"\d+(\.\d+)+[0-9A-Za-z.+-]*")


def latest(package: str) -> str:
    url = f"https://pypi.org/pypi/{package}/json"
    with urllib.request.urlopen(url, timeout=20) as response:
        return json.load(response)["info"]["version"]


def main() -> None:
    page = PAGE.read_text()

    def update(match: re.Match) -> str:
        opening, package, shown, closing = match.groups()
        try:
            version = latest(package)
        except Exception as error:  # A failed lookup must never break the refresh job.
            print(f"{package}: kept v{shown} ({error})", file=sys.stderr)
            return match.group(0)
        if not VERSION.fullmatch(version):
            print(f"{package}: kept v{shown} (unexpected version {version!r})", file=sys.stderr)
            return match.group(0)
        if version != shown:
            print(f"{package}: v{shown} -> v{version}")
        return f"{opening}v{version}{closing}"

    updated = MARKED.sub(update, page)
    if updated != page:
        PAGE.write_text(updated)


if __name__ == "__main__":
    main()
