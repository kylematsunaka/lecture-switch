from __future__ import annotations

import time
from datetime import UTC

import pytest
from anki.collection import Collection
from anki.notes import Note

from helpers import add_basic, card_ids, deck_id
from lecture_switch.fit import (
    CUT_OFF,
    Choice,
    Fit,
    find_choices,
    good_name,
    measure,
    pick,
)
from lecture_switch.grouping import CardRow, DeckCards, Grouped, NoteInfo, group, load_deck

DECK = "Anatomy"


def deck_of(cards: int) -> DeckCards:
    """A deck of that many one-card notes, built without a collection."""
    rows = tuple(CardRow(number, number, 1, 0) for number in range(1, cards + 1))
    notes = {row.note_id: NoteInfo(1, (), ("front", "back")) for row in rows}
    return DeckCards(1, "Deck", rows, notes, {1: "Deck"})


def filed(
    sizes: dict[str, int], extra: dict[int, tuple[tuple[str, ...], ...]] | None = None
) -> Grouped:
    """Cards 1, 2, 3... dealt into folders of those sizes."""
    paths: dict[int, tuple[tuple[str, ...], ...]] = {}
    number = 1
    for name, size in sizes.items():
        for _ in range(size):
            paths[number] = ((name,),)
            number += 1
    paths.update(extra or {})
    return Grouped(paths)


def fit_of(score: float, folders: int = 5) -> Fit:
    return Fit(score, 1.0, 1.0, 1.0, 1.0, folders, 100, 100)


def choice(kind: str, score: float, folders: int = 5, name: str | None = None) -> Choice:
    grouping_id = kind if name is None else f"{kind}:{name}"
    return Choice(grouping_id, kind, name, fit_of(score, folders))


class TestMeasure:
    def test_even_folders_holding_every_card_fit_perfectly(self) -> None:
        fit = measure(deck_of(40), filed({"Back": 10, "Arm": 10, "Leg": 10, "Head": 10}))
        assert fit == Fit(1.0, 1.0, 1.0, 1.0, 1.0, folders=4, covered=40, total=40)
        assert fit.score == 1.0

    def test_coverage_is_the_share_of_cards_with_a_folder(self) -> None:
        fit = measure(deck_of(40), filed({"Back": 10, "Arm": 10, "Leg": 10}))
        assert (fit.coverage, fit.covered, fit.total) == (0.75, 30, 40)

    def test_one_home_falls_when_cards_sit_in_two_folders(self) -> None:
        both: dict[int, tuple[tuple[str, ...], ...]] = dict.fromkeys(
            range(1, 11), (("Back",), ("Arm",))
        )
        fit = measure(deck_of(30), filed({"Back": 10, "Arm": 10, "Leg": 10}, both))
        assert fit.one_home == pytest.approx(20 / 30)

    def test_a_folder_holding_most_of_the_deck_is_out_of_balance(self) -> None:
        fit = measure(deck_of(100), filed({"Everything": 90, "Arm": 5, "Leg": 5}))
        assert fit.balance == pytest.approx(0.25)

    def test_folders_of_one_or_two_cards_are_out_of_balance(self) -> None:
        fit = measure(deck_of(12), filed({"A": 5, "B": 5, "C": 1, "D": 1}))
        assert fit.balance == 0.5

    def test_size_wants_three_to_eighty_folders(self) -> None:
        one = measure(deck_of(10), filed({"Only": 10}))
        two = measure(deck_of(10), filed({"A": 5, "B": 5}))
        many = measure(deck_of(480), filed({f"Folder {n}": 3 for n in range(160)}))
        assert (one.size, two.size, many.size) == (0.0, 0.6, 0.5)

    def test_a_crowded_level_further_down_counts_against_size(self) -> None:
        paths: dict[int, tuple[tuple[str, ...], ...]] = {
            number: (("Top", f"Inner {number}"),) for number in range(1, 161)
        }
        paths.update({number: ((name,),) for number, name in ((161, "B"), (162, "C"))})
        fit = measure(deck_of(162), Grouped(paths))
        assert fit.size == 0.5

    def test_names_that_are_ids_or_sentences_count_against_it(self) -> None:
        sizes = {
            "Back": 3,
            "5f2a9c1e0b7d": 3,
            "a sentence far too long to be the name of a folder, by any measure": 3,
        }
        assert measure(deck_of(9), filed(sizes)).names == pytest.approx(1 / 3)

    def test_nothing_filed_scores_nothing(self) -> None:
        assert measure(deck_of(5), Grouped({})).score == 0.0
        assert measure(deck_of(0), Grouped({})).score == 0.0

    @pytest.mark.parametrize(
        ("name", "good"),
        [
            ("Back", True),
            ("02_-_MSK/I_-_Musculoskeletal", True),
            ("12", True),
            ("", False),
            ("___", False),
            ("1699999999999", False),
            ("deadbeefcafe", False),
            ("0f8fad5b-d9cb-469f-a165-70867728950e", False),
            ("one two three four five six seven eight nine", False),
        ],
    )
    def test_good_name(self, name: str, good: bool) -> None:
        assert good_name(name) is good


class TestPick:
    def test_the_deck_s_own_organization_wins_when_it_fits(self) -> None:
        choices = [choice("tag", 0.9, name="unit"), choice("added", 1.0), choice("topic", 1.0)]
        assert pick(choices, 500) == "tag:unit"

    def test_close_scores_go_week_then_subdeck_then_tag_then_field(self) -> None:
        choices = [
            choice("field", 0.99, name="Chapter"),
            choice("tag", 0.98, name="unit"),
            choice("subdeck", 0.96),
        ]
        assert pick(choices, 500) == "subdeck"
        assert pick([choice("week", 0.95), *choices], 500) == "week"

    def test_a_clearly_better_score_beats_the_order(self) -> None:
        assert pick([choice("subdeck", 0.6), choice("tag", 0.95, name="unit")], 500) == "tag:unit"

    def test_subdecks_that_fit_poorly_still_beat_filing_afresh(self) -> None:
        choices = [choice("subdeck", 0.2, folders=1), choice("topic", 0.9), choice("added", 0.9)]
        assert pick(choices, 500) == "subdeck"

    def test_a_flat_deck_opens_by_topic_then_by_date_then_as_one_list(self) -> None:
        topic, added = choice("topic", 0.7), choice("added", 0.9)
        assert pick([added, topic], 500) == "topic"
        assert pick([added, choice("topic", 0.3)], 500) == "added"
        assert pick([choice("added", 0.6, folders=2), choice("type", 1.0)], 500) == "none"
        assert pick([], 500) == "none"

    def test_a_small_flat_deck_is_one_list(self) -> None:
        assert pick([choice("topic", 0.9), choice("added", 0.9)], 29) == "none"

    def test_the_cut_off_is_inclusive(self) -> None:
        assert pick([choice("tag", CUT_OFF, name="unit")], 500) == "tag:unit"


def tagged(col: Collection, front: str, *tags: str, deck: str = DECK) -> Note:
    note = add_basic(col, front, f"back of {front}", deck)
    note.tags = list(tags)
    col.update_note(note)
    return note


class TestFindChoices:
    def test_a_deck_filed_by_subdecks_and_mirrored_in_tags_is_one_choice(
        self, collection: Collection
    ) -> None:
        for lesson in ("Back", "Shoulder", "Arm"):
            for number in range(4):
                tagged(
                    collection,
                    f"{lesson} {number}",
                    f"Mirror::{lesson}",
                    deck=f"{DECK}::{lesson}",
                )

        found = find_choices(collection, deck_id(collection, DECK), zone=UTC)

        assert found.auto == "subdeck"
        assert found.cards == 12
        subdeck = found.choices[0]
        assert (subdeck.id, subdeck.fit.folders, subdeck.fits) == ("subdeck", 3, True)
        # The tag branch makes the same three folders, so it isn't listed twice.
        assert subdeck.same == (("tag", "Mirror"),)
        assert "tag" not in [each.kind for each in found.choices]

    def test_a_flat_tagged_deck_opens_by_its_tags(self, collection: Collection) -> None:
        for system in ("cardio", "renal", "neuro"):
            for number in range(12):
                tagged(collection, f"{system} {number}", system)

        found = find_choices(collection, deck_id(collection, DECK), zone=UTC)

        assert found.auto == "tag:"
        assert [each.id for each in found.choices] == ["tag:", "none"]

    def test_a_flat_deck_with_shared_words_opens_by_topic(self, collection: Collection) -> None:
        phrases = (
            "brachial plexus",
            "rotator cuff",
            "femoral triangle",
            "carpal tunnel",
            "mitral valve",
            "portal vein",
        )
        for phrase in phrases:
            for number in range(8):
                add_basic(collection, f"{phrase}: {number}", "x", DECK)

        found = find_choices(collection, deck_id(collection, DECK), zone=UTC)

        assert found.auto == "topic"
        topic = next(each for each in found.choices if each.kind == "topic")
        assert (topic.fit.folders, topic.fit.covered) == (6, 48)

    def test_a_small_plain_deck_is_one_list(self, collection: Collection) -> None:
        for number in range(5):
            add_basic(collection, f"front {number}", "x", DECK)
        found = find_choices(collection, deck_id(collection, DECK), zone=UTC)
        assert found.auto == "none"
        assert [each.id for each in found.choices] == ["none"]

    def test_a_deck_with_one_subdeck_still_offers_it(self, collection: Collection) -> None:
        add_basic(collection, "inner", "x", f"{DECK}::Only")
        found = find_choices(collection, deck_id(collection, DECK), zone=UTC)
        assert found.auto == "subdeck"
        assert [each.id for each in found.choices] == ["subdeck"]

    def test_suspending_cards_does_not_change_the_choices(self, collection: Collection) -> None:
        notes = [tagged(collection, f"{tag} {n}", tag) for tag in ("a", "b", "c") for n in range(4)]
        first = find_choices(collection, deck_id(collection, DECK), zone=UTC)
        collection.sched.suspend_cards(card_ids(collection, notes[0]))
        assert find_choices(collection, deck_id(collection, DECK), zone=UTC) == first


@pytest.mark.private_fixture
def test_the_anatomy_deck_opens_on_its_subdecks_and_notes_the_mirror_tags(
    anatomy_collection: Collection,
) -> None:
    top = next(
        entry
        for entry in anatomy_collection.decks.all_names_and_ids()
        if "::" not in entry.name and "Anatomy" in entry.name
    )
    started = time.monotonic()
    found = find_choices(anatomy_collection, int(top.id))
    elapsed = time.monotonic() - started

    assert elapsed < 5
    assert found.auto == "subdeck"
    subdeck = found.choices[0]
    assert subdeck.fit.coverage == 1.0
    assert [kind for kind, _ in subdeck.same] == ["tag"]
    # The older tag layout files most of the deck too, and is offered beside it.
    older = [each for each in found.choices if each.kind == "tag"]
    assert len(older) == 1 and older[0].fits and older[0].fit.coverage > 0.9
    kinds = [each.kind for each in found.choices]
    assert kinds == ["subdeck", "tag", "added", "type", "topic"]
    # Every folder a choice lists can be opened.
    data = load_deck(anatomy_collection, int(top.id))
    for each in found.choices:
        assert group(anatomy_collection, data, each.id).paths


@pytest.mark.private_fixture
def test_a_personal_deck_tagged_by_day_opens_on_its_tags(personal_collection: Collection) -> None:
    found = find_choices(personal_collection, deck_id(personal_collection, "Korean"))
    assert found.auto == "tag:"
    assert next(each for each in found.choices if each.id == "tag:").fit.folders == 50
