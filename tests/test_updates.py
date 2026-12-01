"""Updates: the feed, the checks on a download, and the release packaging."""

from __future__ import annotations

import hashlib
import io
import json
import tomllib
import zipfile
from pathlib import Path

import pytest

import package_addon
from lecture_switch.updates import (
    CHECK_EVERY_SECONDS,
    PACKAGE,
    VERSION,
    Release,
    UpdateError,
    can_self_update,
    check_package,
    due_for_check,
    is_newer,
    parse_feed,
    parse_version,
)

ROOT = Path(__file__).resolve().parent.parent
SHA = "a" * 64


def feed(**changes: object) -> bytes:
    data: dict[str, object] = {
        "version": "0.3.0",
        "download": "https://github.com/x/y/releases/download/v0.3.0/lecture_switch-0.3.0.ankiaddon",
        "sha256": SHA,
        "notes": "Faster folders",
    }
    data.update(changes)
    return json.dumps(data).encode()


def addon_zip(manifest: dict[str, object], extra: dict[str, str] | None = None) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name in ("__init__.py", "anki_entry.py", "bridge.py"):
            archive.writestr(name, "")
        archive.writestr("manifest.json", json.dumps(manifest))
        for name, text in (extra or {}).items():
            archive.writestr(name, text)
    return buffer.getvalue()


def release_for(data: bytes, version: str = "0.3.0") -> Release:
    return Release(version, "https://example.org/x.ankiaddon", hashlib.sha256(data).hexdigest(), "")


class TestVersions:
    def test_versions_compare_as_numbers(self) -> None:
        assert parse_version("0.10.0") == (0, 10, 0)
        assert is_newer("0.10.0", "0.9.9")
        assert not is_newer("0.2.0", "0.2.0")
        assert not is_newer("0.1.9", "0.2.0")

    @pytest.mark.parametrize("text", ["1.2", "v1.2.3", "1.2.3-beta", "01.2.3", "", 3])
    def test_anything_else_is_refused(self, text: object) -> None:
        with pytest.raises(UpdateError):
            parse_version(text)

    def test_the_add_on_and_the_project_agree_on_the_version(self) -> None:
        project = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
        assert project["project"]["version"] == VERSION


class TestSchedule:
    def test_a_check_is_due_once_a_day(self) -> None:
        now = 1_800_000_000.0
        assert due_for_check(None, now)
        assert not due_for_check(now - 60, now)
        assert due_for_check(now - CHECK_EVERY_SECONDS, now)
        # A clock set back makes the last check look like the future: check again.
        assert due_for_check(now + 3600, now)
        assert due_for_check("yesterday", now)


class TestFeed:
    def test_a_good_feed_names_its_release(self) -> None:
        release = parse_feed(feed())
        assert (release.version, release.sha256, release.notes) == ("0.3.0", SHA, "Faster folders")

    @pytest.mark.parametrize(
        ("changes", "reason"),
        [
            ({"version": "next"}, "version"),
            ({"download": "http://example.org/x.ankiaddon"}, "https"),
            ({"sha256": "abc"}, "sha256"),
            ({"notes": 4}, "notes"),
        ],
    )
    def test_a_feed_that_breaks_the_format_is_refused(
        self, changes: dict[str, object], reason: str
    ) -> None:
        with pytest.raises(UpdateError, match=reason):
            parse_feed(feed(**changes))

    def test_a_feed_that_isnt_json_is_refused(self) -> None:
        with pytest.raises(UpdateError, match="JSON"):
            parse_feed(b"<html>")


class TestPackage:
    def test_the_file_the_feed_describes_passes(self) -> None:
        data = addon_zip({"package": PACKAGE, "human_version": "0.3.0"})
        check_package(data, release_for(data))

    def test_a_file_that_doesnt_match_the_checksum_is_refused(self) -> None:
        data = addon_zip({"package": PACKAGE, "human_version": "0.3.0"})
        with pytest.raises(UpdateError, match="doesn't match"):
            check_package(data + b"x", release_for(data))

    @pytest.mark.parametrize(
        ("manifest", "extra", "reason"),
        [
            ({"package": "someone_else", "human_version": "0.3.0"}, None, "different add-on"),
            ({"package": PACKAGE, "human_version": "0.2.9"}, None, "version"),
            ({"package": PACKAGE, "human_version": "0.3.0"}, {"../evil.py": ""}, "outside"),
        ],
    )
    def test_a_file_that_isnt_this_release_is_refused(
        self, manifest: dict[str, object], extra: dict[str, str] | None, reason: str
    ) -> None:
        data = addon_zip(manifest, extra)
        with pytest.raises(UpdateError, match=reason):
            check_package(data, release_for(data))

    def test_a_file_that_isnt_a_zip_is_refused(self) -> None:
        data = b"not a zip"
        with pytest.raises(UpdateError, match="not an Anki add-on"):
            check_package(data, release_for(data))

    def test_only_a_copy_in_its_own_folder_updates_itself(self) -> None:
        assert can_self_update(PACKAGE, is_link=False) is None
        assert "development" in (can_self_update(PACKAGE, is_link=True) or "")
        assert "AnkiWeb" in (can_self_update("1234567890", is_link=False) or "")


class TestRelease:
    def test_the_release_file_passes_its_own_feed(self, tmp_path: Path) -> None:
        addon = tmp_path / "lecture_switch"
        for name in ("__init__.py", "anki_entry.py", "bridge.py", "web/app.js", "web/app.css"):
            (addon / name).parent.mkdir(parents=True, exist_ok=True)
            (addon / name).write_text("# code", encoding="utf-8")
        # Made on the student's machine or by Anki: never shipped.
        for name in ("meta.json", "__pycache__/bridge.pyc", "user_files/packs/msk.json"):
            (addon / name).parent.mkdir(parents=True, exist_ok=True)
            (addon / name).write_text("{}", encoding="utf-8")

        package, feed_path = package_addon.build(addon, tmp_path / "dist", "Faster folders")

        release = parse_feed(feed_path.read_bytes())
        assert release.version == VERSION
        assert release.download.endswith(f"/download/v{VERSION}/{PACKAGE}-{VERSION}.ankiaddon")
        check_package(package.read_bytes(), release)
        # The same file under a name that never changes, for the download link.
        assert (package.parent / package_addon.LATEST_NAME).read_bytes() == package.read_bytes()
        assert package_addon.LATEST_DOWNLOAD.endswith(
            f"/releases/latest/download/{PACKAGE}.ankiaddon"
        )
        with zipfile.ZipFile(package) as archive:
            assert sorted(archive.namelist()) == [
                "__init__.py",
                "anki_entry.py",
                "bridge.py",
                "manifest.json",
                "web/app.css",
                "web/app.js",
            ]

    def test_a_release_needs_the_built_screen(self, tmp_path: Path) -> None:
        addon = tmp_path / "lecture_switch"
        addon.mkdir()
        with pytest.raises(SystemExit, match="npm run build"):
            package_addon.build(addon, tmp_path / "dist", "notes")
