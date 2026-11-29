"""Updates: the add-on reads a release feed and installs a newer version itself.

The feed is a small JSON file at a fixed HTTPS address (RELEASE_FEED), written
by scripts/package_addon.py next to the release file:

    {"version": "0.3.0", "download": "https://.../lecture_switch-0.3.0.ankiaddon",
     "sha256": "<64 hex digits>", "notes": "What changed, in one line"}

At most once a day, and when the student presses Check now, the add-on reads
the feed. When it names a newer version, the file is downloaded, checked
against the feed's SHA-256 and checked to be this add-on, then kept until Anki
closes, when Anki's own installer puts it in place (keeping user_files, where
the packs are). The new version runs from the next start. Installing on close,
not at once, means the screen never loads new files against old Python.

This module holds the decisions and checks; anki_entry does the network and
the install. A development copy (the add-on folder is a link to the repo) is
never updated this way: git updates it, and Anki's installer would replace the
link with a copy.
"""

from __future__ import annotations

import hashlib
import io
import json
import re
import zipfile
from dataclasses import dataclass
from typing import Any, Final

VERSION: Final = "0.2.0"
PACKAGE: Final = "lecture_switch"
RELEASE_FEED: Final = (
    "https://github.com/kylematsunaka/lecture-switch/releases/latest/download/latest.json"
)
# A day, less a few hours, so a student who opens Anki each morning gets a check each morning.
CHECK_EVERY_SECONDS: Final = 20 * 60 * 60
MAX_FEED_BYTES: Final = 20_000
MAX_PACKAGE_BYTES: Final = 30_000_000
MAX_NOTES_CHARS: Final = 300
_VERSION_PATTERN: Final = re.compile(r"(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,4})")
_SHA256_PATTERN: Final = re.compile(r"[0-9a-f]{64}")
# Files every build of the add-on has; a package without them is not this add-on.
_REQUIRED_FILES: Final = ("__init__.py", "anki_entry.py", "bridge.py", "manifest.json")


class UpdateError(ValueError):
    """A feed or a download that can't be trusted, with the reason."""


@dataclass(frozen=True)
class Release:
    version: str
    download: str
    sha256: str
    notes: str


def parse_version(text: object) -> tuple[int, int, int]:
    """ "1.2.3" as (1, 2, 3). Raises UpdateError for anything else."""
    if not isinstance(text, str):
        raise UpdateError("a version is text like 1.2.3")
    match = _VERSION_PATTERN.fullmatch(text)
    if match is None:
        raise UpdateError(f"{text!r} is not a version like 1.2.3")
    major, minor, patch = (int(part) for part in match.groups())
    return major, minor, patch


def is_newer(candidate: str, current: str = VERSION) -> bool:
    return parse_version(candidate) > parse_version(current)


def due_for_check(last_checked: object, now: float) -> bool:
    """True when the last check was a day ago, never happened, or is in the future."""
    if not isinstance(last_checked, int | float) or isinstance(last_checked, bool):
        return True
    return not 0 <= now - last_checked < CHECK_EVERY_SECONDS


def parse_feed(raw: bytes) -> Release:
    """The release a feed names. Raises UpdateError for a feed that breaks the format."""
    if len(raw) > MAX_FEED_BYTES:
        raise UpdateError(f"the release feed is over {MAX_FEED_BYTES} bytes")
    try:
        data: Any = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise UpdateError(f"the release feed is not JSON: {error}") from error
    if not isinstance(data, dict):
        raise UpdateError("the release feed is not a JSON object")
    version = data.get("version")
    parse_version(version)
    download = data.get("download")
    if not isinstance(download, str) or not download.startswith("https://") or len(download) > 500:
        raise UpdateError("the release feed's download is not an https address")
    sha256 = data.get("sha256")
    if not isinstance(sha256, str) or _SHA256_PATTERN.fullmatch(sha256) is None:
        raise UpdateError("the release feed's sha256 is not 64 hex digits")
    notes = data.get("notes", "")
    if not isinstance(notes, str):
        raise UpdateError("the release feed's notes are not text")
    return Release(str(version), download, sha256, notes[:MAX_NOTES_CHARS])


def check_package(data: bytes, release: Release) -> None:
    """Raise UpdateError unless `data` is the file the feed describes and is this add-on."""
    if len(data) > MAX_PACKAGE_BYTES:
        raise UpdateError(f"the download is over {MAX_PACKAGE_BYTES // 1_000_000} MB")
    if hashlib.sha256(data).hexdigest() != release.sha256:
        raise UpdateError("the download doesn't match the release feed; it was not installed")
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as package:
            names = set(package.namelist())
            missing = [name for name in _REQUIRED_FILES if name not in names]
            if missing:
                raise UpdateError(f"the download is missing {', '.join(missing)}")
            if any(name.startswith(("/", "..")) or "/../" in name for name in names):
                raise UpdateError("the download has a file outside its folder")
            manifest: Any = json.loads(package.read("manifest.json").decode("utf-8"))
    except (zipfile.BadZipFile, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise UpdateError(f"the download is not an Anki add-on file: {error}") from error
    if not isinstance(manifest, dict) or manifest.get("package") != PACKAGE:
        raise UpdateError("the download is a different add-on")
    if manifest.get("human_version") != release.version:
        raise UpdateError("the download's version doesn't match the release feed")


def can_self_update(folder_name: str, is_link: bool) -> str | None:
    """Why this copy can't update itself, or None when it can.

    Anki installs a file into the folder its manifest names, so only a copy in
    the `lecture_switch` folder can be replaced; one from AnkiWeb (a number)
    is updated by Anki itself.
    """
    if is_link:
        return "This is a development copy; git updates it."
    if folder_name != PACKAGE:
        return "Anki updates this copy from AnkiWeb (Tools > Add-ons > Check for Updates)."
    return None
