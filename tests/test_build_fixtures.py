from __future__ import annotations

import zipfile
from pathlib import Path

import pytest

from build_fixtures import (
    FixtureError,
    choose_collection_member,
    copy_collection,
    describe_collection,
    extract_package_collection,
    main,
)
from helpers import make_collection


def make_package(path: Path, members: dict[str, bytes]) -> Path:
    with zipfile.ZipFile(path, "w") as archive:
        for name, payload in members.items():
            archive.writestr(name, payload)
    return path


@pytest.fixture
def real_collection_bytes(tmp_path: Path) -> bytes:
    source = tmp_path / "source" / "collection.anki2"
    make_collection(source, ["alpha", "beta"])
    return source.read_bytes()


class TestChooseCollectionMember:
    def test_prefers_the_real_collection_over_the_update_stub(self) -> None:
        names = ["meta", "collection.anki2", "collection.anki21", "media"]
        assert choose_collection_member(names) == "collection.anki21"

    def test_reads_an_old_package_with_only_anki2(self) -> None:
        assert choose_collection_member(["collection.anki2", "media"]) == "collection.anki2"

    def test_refuses_the_compressed_format_with_the_fix(self) -> None:
        with pytest.raises(FixtureError, match="Support older Anki versions"):
            choose_collection_member(["meta", "collection.anki2", "collection.anki21b"])

    @pytest.mark.parametrize("names", [[], ["media", "0", "1"]])
    def test_refuses_a_package_without_a_collection(self, names: list[str]) -> None:
        with pytest.raises(FixtureError, match="no Anki collection"):
            choose_collection_member(names)


class TestExtractPackageCollection:
    def test_extracts_a_collection_that_opens(
        self, tmp_path: Path, real_collection_bytes: bytes
    ) -> None:
        package = make_package(
            tmp_path / "deck.apkg",
            {"collection.anki2": b"stub", "collection.anki21": real_collection_bytes},
        )
        target = tmp_path / "out" / "collection.anki2"
        extract_package_collection(package, target, force=False)
        summary = describe_collection(target)
        assert summary.notes == 2
        assert "Test Deck" in summary.decks

    def test_refuses_to_overwrite_without_force(
        self, tmp_path: Path, real_collection_bytes: bytes
    ) -> None:
        package = make_package(tmp_path / "deck.apkg", {"collection.anki21": real_collection_bytes})
        target = tmp_path / "out" / "collection.anki2"
        extract_package_collection(package, target, force=False)
        with pytest.raises(FixtureError, match="--force"):
            extract_package_collection(package, target, force=False)
        extract_package_collection(package, target, force=True)
        assert describe_collection(target).notes == 2

    def test_refuses_a_file_that_is_not_a_zip(self, tmp_path: Path) -> None:
        package = tmp_path / "deck.apkg"
        package.write_bytes(b"not a zip")
        with pytest.raises(FixtureError, match=r"not a valid \.apkg"):
            extract_package_collection(package, tmp_path / "out.anki2", force=False)

    def test_refuses_a_missing_package(self, tmp_path: Path) -> None:
        with pytest.raises(FixtureError, match="does not exist"):
            extract_package_collection(tmp_path / "nope.apkg", tmp_path / "out.anki2", force=False)


class TestCopyCollection:
    def test_copies_a_collection_that_opens(self, tmp_path: Path) -> None:
        source = tmp_path / "profile" / "collection.anki2"
        make_collection(source, ["one", "two", "three"])
        target = tmp_path / "copy" / "collection.anki2"
        copy_collection(source, target, force=False)
        assert describe_collection(target).notes == 3

    def test_refuses_to_overwrite_without_force(self, tmp_path: Path) -> None:
        source = tmp_path / "profile" / "collection.anki2"
        make_collection(source, ["one"])
        target = tmp_path / "copy" / "collection.anki2"
        copy_collection(source, target, force=False)
        with pytest.raises(FixtureError, match="--force"):
            copy_collection(source, target, force=False)


class TestMain:
    def test_builds_both_fixtures_and_reports_them(
        self, tmp_path: Path, real_collection_bytes: bytes, capsys: pytest.CaptureFixture[str]
    ) -> None:
        package = make_package(tmp_path / "deck.apkg", {"collection.anki21": real_collection_bytes})
        profile = tmp_path / "profile" / "collection.anki2"
        make_collection(profile, ["one"], deck_name="Korean")
        out = tmp_path / "fixtures"
        argv = ["--anatomy-apkg", str(package), "--personal-collection", str(profile)]
        assert main([*argv, "--out", str(out)]) == 0
        printed = capsys.readouterr().out
        assert "anatomy: 2 notes" in printed
        assert "personal: 1 notes" in printed
        assert (out / "anatomy" / "collection.anki2").is_file()
        assert (out / "personal" / "collection.anki2").is_file()

    def test_reports_an_error_and_returns_1(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        missing = tmp_path / "missing.apkg"
        assert main(["--anatomy-apkg", str(missing), "--out", str(tmp_path / "f")]) == 1
        assert "does not exist" in capsys.readouterr().err

    def test_needs_at_least_one_source(self) -> None:
        with pytest.raises(SystemExit) as exit_info:
            main([])
        assert exit_info.value.code == 2
