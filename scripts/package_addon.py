"""Package the add-on as a release: the .ankiaddon file and the feed that announces it.

    (cd web && npm run build)
    uv run python scripts/package_addon.py --notes "What changed, in one line"

Writes dist/lecture_switch-<version>.ankiaddon, dist/latest.json, and
dist/lecture_switch.ankiaddon (the same file under a name that never changes,
so LATEST_DOWNLOAD always fetches the newest version; kylematsunaka.com links
to it), then prints the command that publishes them as a GitHub release. Every installed
copy reads latest.json once a day (updates.RELEASE_FEED) and installs a newer
version when Anki next closes. Bump updates.VERSION (and pyproject.toml's
version) before packaging a release.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# Run as a script, the add-on's folder isn't on the path; the tests put it there.
sys.path.insert(0, str(ROOT / "src"))

from lecture_switch.updates import (  # noqa: E402
    MAX_NOTES_CHARS,
    PACKAGE,
    RELEASE_FEED,
    VERSION,
)

ADDON = ROOT / "src" / PACKAGE
DIST = ROOT / "dist"
# Made on the student's machine or by Anki; never shipped.
SKIPPED_PARTS = frozenset({"__pycache__", "user_files", ".DS_Store"})
SKIPPED_NAMES = frozenset({"meta.json"})
BUILT_SCREEN = ("web/app.js", "web/app.css")
# The newest release's file under a fixed name: the link to give people.
LATEST_NAME = f"{PACKAGE}.ankiaddon"
LATEST_DOWNLOAD = RELEASE_FEED.removesuffix("latest.json") + LATEST_NAME


def release_files(addon: Path) -> list[Path]:
    """The files that go in the package, relative to the add-on folder, sorted."""
    files = []
    for path in sorted(addon.rglob("*")):
        relative = path.relative_to(addon)
        if not path.is_file() or path.name in SKIPPED_NAMES:
            continue
        if SKIPPED_PARTS.intersection(relative.parts):
            continue
        files.append(relative)
    return files


def download_url(version: str) -> str:
    """Where GitHub serves a release's file, beside the feed every copy reads."""
    base = RELEASE_FEED.removesuffix("/latest/download/latest.json")
    return f"{base}/download/v{version}/{PACKAGE}-{version}.ankiaddon"


def build(addon: Path, out: Path, notes: str) -> tuple[Path, Path]:
    missing = [name for name in BUILT_SCREEN if not (addon / name).is_file()]
    if missing:
        raise SystemExit(f"error: {', '.join(missing)} missing; run `npm run build` in web/")
    out.mkdir(parents=True, exist_ok=True)
    package = out / f"{PACKAGE}-{VERSION}.ankiaddon"
    manifest = {
        "package": PACKAGE,
        "name": "Lecture Switch",
        "human_version": VERSION,
        "mod": int(time.time()),
    }
    with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as archive:
        for relative in release_files(addon):
            archive.write(addon / relative, relative.as_posix())
        archive.writestr("manifest.json", json.dumps(manifest, indent=2))
    digest = hashlib.sha256(package.read_bytes()).hexdigest()
    feed = out / "latest.json"
    feed.write_text(
        json.dumps(
            {
                "version": VERSION,
                "download": download_url(VERSION),
                "sha256": digest,
                "notes": notes,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    shutil.copyfile(package, out / LATEST_NAME)
    return package, feed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Package a Lecture Switch release.")
    parser.add_argument("--notes", required=True, help="what changed, in one line")
    parser.add_argument("--out", type=Path, default=DIST, help="where the files go")
    args = parser.parse_args(argv)
    if not 0 < len(args.notes) <= MAX_NOTES_CHARS:
        print(f"error: notes must be 1 to {MAX_NOTES_CHARS} characters", file=sys.stderr)
        return 1
    package, feed = build(ADDON, args.out, args.notes)
    latest = package.parent / LATEST_NAME
    print(f"Wrote {package}, {latest} and {feed}.")
    print("Publish it (this makes the release public):")
    print(f'  gh release create v{VERSION} "{package}" "{latest}" "{feed}" --notes "{args.notes}"')
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
