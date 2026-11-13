from __future__ import annotations

from datetime import datetime
from pathlib import Path

import pytest
from anki.collection import (
    Collection,
    ImportAnkiPackageOptions,
    ImportAnkiPackageRequest,
)

import make_sample_decks as sample
import sample_content as content
from helpers import deck_id, make_collection
from lecture_switch import health
from lecture_switch.fit import find_choices
from lecture_switch.grouping import group, load_deck

NOW = datetime(2026, 11, 13, 9, 0)


@pytest.fixture(scope="module")
def package(tmp_path_factory: pytest.TempPathFactory) -> Path:
    out = tmp_path_factory.mktemp("sample") / "sample-decks.apkg"
    assert sample.write_sample_package(out) == 331
    return out


@pytest.fixture
def filled(collection: Collection, package: Path) -> Collection:
    """A new collection with the sample decks imported, study state included."""
    collection.import_anki_package(
        ImportAnkiPackageRequest(
            package_path=str(package), options=ImportAnkiPackageOptions(with_scheduling=True)
        )
    )
    return collection


def counts(col: Collection, deck: str) -> tuple[int, int, int]:
    """(cards, cards that are on, cards that have been studied) in one deck."""
    assert col.db is not None
    row = col.db.first(
        "select count(), sum(queue != -1), sum(type = 2) from cards where did = ?",
        deck_id(col, deck),
    )
    assert row is not None
    return int(row[0]), int(row[1] or 0), int(row[2] or 0)


class TestContent:
    def test_every_lecture_sentence_marks_a_blank(self) -> None:
        for lecture in content.LECTURES:
            assert len(lecture.cards) == 7
            assert all("{{c1::" in text for text in lecture.cards), lecture.title

    def test_names_are_unique_and_tags_have_no_spaces(self) -> None:
        for rows in (content.DRUGS, content.BUGS, content.DISORDERS, content.DISEASES):
            names = [row.name for row in rows]
            assert len(names) == len(set(names))
        assert not any(" " in week.tag for week in content.WEEKS)
        assert not any(" " in disorder.group for disorder in content.DISORDERS)

    def test_lower_first_leaves_abbreviations_alone(self) -> None:
        assert sample.lower_first("Supportive care") == "supportive care"
        assert sample.lower_first("MRSA cover") == "MRSA cover"
        assert sample.article("ACE inhibitor") == "an"
        assert sample.article("statin") == "a"


class TestPackage:
    def test_holds_each_deck_in_the_state_a_student_would_have_it(self, filled: Collection) -> None:
        # Most of the shared deck is off; two systems are on and partly studied.
        cards, on, studied = counts(filled, sample.STEP1_DECK)
        assert (cards, on) == (248, 103)
        assert 0 < studied < on
        # Six of eight lectures have had a first pass.
        assert counts(filled, sample.LECTURES_DECK) == (60, 60, 42)
        assert counts(filled, sample.FIM_DECK) == (36, 36, 36)
        assert counts(filled, sample.MICRO_DECK) == (44, 44, 0)
        assert counts(filled, sample.MISSED_DECK) == (10, 10, 10)
        assert counts(filled, sample.DEFAULT_DECK) == (3, 3, 0)

    @pytest.mark.parametrize(
        ("deck", "opens_by", "also_offers"),
        [
            (sample.STEP1_DECK, "tag:#step1", "tag:#resource"),
            (sample.LECTURES_DECK, "topic", "added"),
            (sample.FIM_DECK, "tag:fim", "tag:"),
            (sample.MICRO_DECK, "field:Category", "topic"),
            (sample.MISSED_DECK, "none", "added"),
            (sample.DEFAULT_DECK, "none", "added"),
        ],
    )
    def test_each_deck_opens_the_way_it_was_built_to(
        self, filled: Collection, deck: str, opens_by: str, also_offers: str
    ) -> None:
        found = find_choices(filled, deck_id(filled, deck))
        assert found.auto == opens_by
        assert also_offers in [choice.id for choice in found.choices]

    def test_notes_carry_the_day_they_were_typed_up(self, filled: Collection) -> None:
        data = load_deck(filled, deck_id(filled, sample.LECTURES_DECK))
        days = {paths[0][0] for paths in group(filled, data, "added").paths.values()}
        assert days == {
            "Oct 26, 2026",
            "Oct 28, 2026",
            "Oct 30, 2026",
            "Nov 2, 2026",
            "Nov 4, 2026",
            "Nov 6, 2026",
            "Nov 9, 2026",
            "Nov 11, 2026",
        }

    def test_the_planted_problems_are_what_the_clean_up_finds(self, filled: Collection) -> None:
        report = health.find_problems(filled, check_pictures=False)
        assert sorted(problem.reason for problem in report.problems) == [
            "extra-copy",
            "extra-copy",
            "no-answer",
            "no-blank",
        ]
        lectures = set(
            filled.find_cards(f'deck:"{sample.LECTURES_DECK}"'),
        )
        assert {problem.card_id for problem in report.problems} <= lectures


class TestAddToCollection:
    def target(self, tmp_path: Path) -> Path:
        path = tmp_path / "Test profile" / "collection.anki2"
        make_collection(path, ["already here"], deck_name="Mine")
        return path

    def test_backs_up_imports_and_adds_the_cram_deck(self, tmp_path: Path, package: Path) -> None:
        target = self.target(tmp_path)
        before = target.read_bytes()

        backup, decks = sample.add_to_collection(target, [package], tmp_path / "backups", NOW)

        assert backup.name == "Test profile 20261113-090000.anki2"
        assert backup.read_bytes() == before
        by_name = {deck.name: deck for deck in decks}
        assert by_name["Mine"].cards == 1
        # Cards the filtered deck borrowed still count for the deck they came from.
        assert by_name[sample.LECTURES_DECK].cards == 60
        assert by_name[sample.CRAM_DECK].borrowed == sample.CRAM_LIMIT
        assert {*sample.SAMPLE_DECKS, "Default"} <= set(by_name)

    def test_refuses_to_add_the_decks_twice(self, tmp_path: Path, package: Path) -> None:
        target = self.target(tmp_path)
        sample.add_to_collection(target, [package], tmp_path / "backups", NOW)
        with pytest.raises(sample.SampleError, match="already has"):
            sample.add_to_collection(target, [package], tmp_path / "backups", NOW)

    def test_refuses_a_collection_anki_has_open(self, tmp_path: Path, package: Path) -> None:
        target = self.target(tmp_path)
        target.with_name("collection.anki2-wal").write_bytes(b"")
        with pytest.raises(sample.SampleError, match="Close Anki"):
            sample.add_to_collection(target, [package], tmp_path / "backups", NOW)
        assert not (tmp_path / "backups").exists()

    def test_refuses_a_collection_that_is_not_there(self, tmp_path: Path, package: Path) -> None:
        with pytest.raises(sample.SampleError, match="no collection"):
            sample.add_to_collection(tmp_path / "nowhere.anki2", [package], tmp_path, NOW)


class TestPersonalPackage:
    def test_copies_the_named_decks_without_opening_the_source(self, tmp_path: Path) -> None:
        source = tmp_path / "personal" / "collection.anki2"
        make_collection(source, ["one", "two"], deck_name="RTK 1")
        before = source.read_bytes()

        written = sample.write_personal_package(source, tmp_path / "out" / "personal.apkg")

        assert written == 2
        assert source.read_bytes() == before
        assert not source.with_name("collection.anki2-wal").exists()

    def test_says_when_the_source_has_none_of_the_decks(self, tmp_path: Path) -> None:
        source = tmp_path / "personal" / "collection.anki2"
        make_collection(source, ["one"], deck_name="Something else")
        with pytest.raises(sample.SampleError, match="has none of"):
            sample.write_personal_package(source, tmp_path / "personal.apkg")
        with pytest.raises(sample.SampleError, match="no collection"):
            sample.write_personal_package(tmp_path / "missing.anki2", tmp_path / "personal.apkg")


def test_main_writes_the_package_and_reports_a_refusal(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out = tmp_path / "sample.apkg"
    assert sample.main(["--out", str(out)]) == 0
    assert out.is_file()
    assert "331 notes" in capsys.readouterr().out
    assert sample.main(["--out", str(out), "--into", str(tmp_path / "nowhere.anki2")]) == 1
    assert "no collection" in capsys.readouterr().err
