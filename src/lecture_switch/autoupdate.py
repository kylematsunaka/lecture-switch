"""Anki's side of updates: read the feed, download, and install when Anki closes.

The decisions and checks live in `updates`; this is the network, the files and
Anki's add-on manager. The add-on's own config (Tools > Add-ons > Config) keeps
the state, so it survives restarts and Anki's installer keeps it on update:
- auto_update: check once a day on its own (on by default);
- update_checked: when the feed was last read (seconds since 1970);
- update_latest: the version the feed named then;
- update_pending: {"version", "notes"} of a download waiting for Anki to close;
- update_installed: {"version", "notes"} installed on the last close, shown once;
- update_error: why the last check failed, in words for the student.

SWE-061 deviation (R15): GUI and network glue that only runs inside Anki, so it
is verified by running Anki; every check it makes is in the tested `updates`.
"""

from __future__ import annotations

import shutil
import tempfile
import time
from collections.abc import Callable
from concurrent.futures import Future
from pathlib import Path
from typing import Any

from anki.httpclient import HttpClient
from aqt import mw
from aqt.addons import InstallOk
from aqt.utils import tooltip

from . import updates

AUTO = "auto_update"
CHECKED = "update_checked"
LATEST = "update_latest"
PENDING = "update_pending"
INSTALLED = "update_installed"
ERROR = "update_error"
STATE_KEYS = (CHECKED, LATEST, PENDING, INSTALLED, ERROR)
# Long enough for a slow connection to send a few megabytes.
TIMEOUT_SECONDS = 30
FIRST_CHECK_DELAY_MS = 8000

Reply = Callable[[dict[str, Any]], None]


class Updater:
    def __init__(self, addon_name: str) -> None:
        self.addon_name = addon_name
        self.checking = False
        self.waiting: list[Reply] = []
        # Set once Anki's installer has replaced the files this session runs from.
        self.files_replaced = False

    # State

    def folder(self) -> Path:
        return Path(mw.addonManager.addonsFolder(self.addon_name))

    def download_folder(self) -> Path:
        return self.folder() / "user_files" / "updates"

    def pending_file(self) -> Path:
        return self.download_folder() / "pending.ankiaddon"

    def blocked(self) -> str | None:
        return updates.can_self_update(self.addon_name, self.folder().is_symlink())

    def config(self) -> dict[str, Any]:
        return dict(mw.addonManager.getConfig(self.addon_name) or {})

    def save(self, **changes: Any) -> None:
        config = self.config()
        config.update(changes)
        mw.addonManager.writeConfig(self.addon_name, config)

    def auto(self) -> bool:
        return bool(self.config().get(AUTO, True))

    def status(self) -> dict[str, Any]:
        config = self.config()
        pending = config.get(PENDING)
        if not isinstance(pending, dict) or not self.pending_file().is_file():
            pending = None
        checked = config.get(CHECKED)
        return {
            "version": updates.VERSION,
            "auto": bool(config.get(AUTO, True)),
            "blocked": self.blocked(),
            "checking": self.checking,
            "checkedAt": checked if isinstance(checked, int | float) else None,
            "latest": config.get(LATEST) if isinstance(config.get(LATEST), str) else None,
            "pending": pending,
            "error": config.get(ERROR) if isinstance(config.get(ERROR), str) else None,
            "restart": self.files_replaced,
        }

    def set_auto(self, on: bool) -> dict[str, Any]:
        self.save(**{AUTO: on})
        return self.status()

    # Checking

    def on_profile_open(self) -> None:
        installed = self.config().get(INSTALLED)
        if isinstance(installed, dict) and installed.get("version") == updates.VERSION:
            notes = installed.get("notes")
            tooltip(f"Lecture Switch updated to {updates.VERSION}. {notes or ''}".strip(), 8000)
            self.save(**{INSTALLED: None})
        config = self.config()
        if (
            self.auto()
            and self.blocked() is None
            and updates.due_for_check(config.get(CHECKED), time.time())
        ):
            mw.progress.single_shot(FIRST_CHECK_DELAY_MS, lambda: self.check(None), False)

    def check(self, reply: Reply | None) -> None:
        """Read the feed and download a newer version. `reply` gets the status when done."""
        if reply is not None:
            self.waiting.append(reply)
        if self.checking:
            return
        if self.blocked() is not None or self.files_replaced:
            self._answer()
            return
        self.checking = True
        mw.taskman.run_in_background(self._fetch, self._on_fetched, uses_collection=False)

    def _fetch(self) -> tuple[updates.Release, bool]:
        """Runs off the main thread: reads the feed, and downloads a newer version."""
        with HttpClient() as client:
            client.timeout = TIMEOUT_SECONDS
            release = updates.parse_feed(
                _read(client, updates.RELEASE_FEED, updates.MAX_FEED_BYTES)
            )
            if not updates.is_newer(release.version):
                return release, False
            data = _read(client, release.download, updates.MAX_PACKAGE_BYTES)
        updates.check_package(data, release)
        folder = self.download_folder()
        folder.mkdir(parents=True, exist_ok=True)
        partial = folder / "pending.part"
        partial.write_bytes(data)
        partial.replace(self.pending_file())
        return release, True

    def _on_fetched(self, future: Future[tuple[updates.Release, bool]]) -> None:
        self.checking = False
        now = int(time.time())
        try:
            release, downloaded = future.result()
        except Exception as error:  # any failure is reported to the student, never raised
            self.save(**{CHECKED: now, ERROR: _explain(error)})
        else:
            pending = {"version": release.version, "notes": release.notes} if downloaded else None
            self.save(**{CHECKED: now, LATEST: release.version, PENDING: pending, ERROR: None})
            if not downloaded:
                self.pending_file().unlink(missing_ok=True)
        self._answer()

    def _answer(self) -> None:
        status = self.status()
        waiting, self.waiting = self.waiting, []
        for reply in waiting:
            reply(status)

    # Installing

    def install_pending(self) -> None:
        """Put a downloaded version in place. Called as the profile closes."""
        pending = self.config().get(PENDING)
        source = self.pending_file()
        if self.files_replaced or not isinstance(pending, dict) or not source.is_file():
            return
        if self.blocked() is not None:
            return
        # Installed from a copy outside the add-on folder, which Anki's installer replaces.
        with tempfile.TemporaryDirectory() as scratch:
            copy = Path(scratch) / source.name
            shutil.copyfile(source, copy)
            self.save(**{PENDING: None, INSTALLED: pending})
            result = mw.addonManager.install(str(copy))
        if isinstance(result, InstallOk):
            self.files_replaced = True
            (self.download_folder() / source.name).unlink(missing_ok=True)
        else:
            self.save(**{PENDING: pending, INSTALLED: None, ERROR: f"Install failed: {result}"})

    def forget(self) -> None:
        """Drop every trace of updates: the state and any download."""
        self.save(**dict.fromkeys(STATE_KEYS))
        shutil.rmtree(self.download_folder(), ignore_errors=True)


def _read(client: HttpClient, url: str, limit: int) -> bytes:
    response = client.get(url)
    response.raise_for_status()
    chunks: list[bytes] = []
    size = 0
    for chunk in response.iter_content(chunk_size=64 * 1024):
        size += len(chunk)
        if size > limit:
            raise updates.UpdateError(f"{url} is larger than an update should be")
        chunks.append(chunk)
    return b"".join(chunks)


def _explain(error: BaseException) -> str:
    """Why a check failed, in words a student can act on."""
    if isinstance(error, updates.UpdateError):
        return str(error)
    response = getattr(error, "response", None)
    status = getattr(response, "status_code", None)
    if status == 404:
        return "No version has been published yet."
    if status is not None:
        return f"The update server answered {status}. Try again later."
    name = type(error).__name__
    if "Connection" in name or "Timeout" in name:
        return "No connection to the update server. Check your internet and try again."
    return f"The check failed: {error}"
