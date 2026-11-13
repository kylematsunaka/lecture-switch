from __future__ import annotations

import pytest
from anki.collection import Collection
from anki.notes import Note

from helpers import add_basic, card_ids, suspended_ids
from lecture_switch.tags import (
    MAX_NOTES_PER_EDIT,
    TAGS_OFF_KEY,
    TagEntry,
    TagError,
    build_tag_tree,
    cards_with_tag,
    clean_tag,
    edit_tags,
    leaf,
    switch_tag,
    tags_of,
)


def tagged(col: Collection, front: str, *tags: str) -> Note:
    note = add_basic(col, front, f"back of {front}", "Deck")
    note.tags = list(tags)
    col.update_note(note)
    return note


class TestTagTree:
    def test_counts_each_tag_with_its_children_and_adds_missing_parents(
        self, collection: Collection
    ) -> None:
        back = tagged(collection, "trapezius", "Anatomy::Back", "High_yield")
        tagged(collection, "deltoid", "Anatomy::Shoulder")
        tagged(collection, "untagged")
        collection.sched.suspend_cards(card_ids(collection, back))

        assert build_tag_tree(collection) == (
            TagEntry("Anatomy", notes=2, cards=2, active=1),
            TagEntry("Anatomy::Back", notes=1, cards=1, active=0),
            TagEntry("Anatomy::Shoulder", notes=1, cards=1, active=1),
            TagEntry("High_yield", notes=1, cards=1, active=0),
        )

    def test_a_note_under_two_children_counts_once_for_the_parent(
        self, collection: Collection
    ) -> None:
        tagged(collection, "brachial plexus", "Anatomy::Back", "Anatomy::Shoulder")
        assert build_tag_tree(collection)[0] == TagEntry("Anatomy", notes=1, cards=1, active=1)

    def test_tags_differing_only_in_case_are_one_tag(self, collection: Collection) -> None:
        tagged(collection, "one", "Anatomy")
        tagged(collection, "two", "anatomy")
        assert [(tag.name.casefold(), tag.notes) for tag in build_tag_tree(collection)] == [
            ("anatomy", 2)
        ]

    def test_no_tags_is_an_empty_tree(self, collection: Collection) -> None:
        add_basic(collection, "plain", "back", "Deck")
        assert build_tag_tree(collection) == ()


class TestSwitchTag:
    def test_off_suspends_the_tag_and_its_children_and_on_brings_them_back(
        self, collection: Collection
    ) -> None:
        back = tagged(collection, "trapezius", "Anatomy::Back")
        shoulder = tagged(collection, "deltoid", "Anatomy::Shoulder")
        other = tagged(collection, "femur", "Lower_limb")
        both = set(card_ids(collection, back)) | set(card_ids(collection, shoulder))

        _, changed = switch_tag(collection, "Anatomy", on=False)
        assert changed == 2
        assert suspended_ids(collection) == both

        _, changed = switch_tag(collection, "Anatomy", on=True)
        assert changed == 2
        assert suspended_ids(collection) == set()
        assert card_ids(collection, other)[0] not in both

    def test_a_card_parked_before_stays_parked(self, collection: Collection) -> None:
        leech = tagged(collection, "leech", "Anatomy")
        tagged(collection, "fine", "Anatomy")
        parked = set(card_ids(collection, leech))
        collection.sched.suspend_cards(list(parked))

        switch_tag(collection, "Anatomy", on=False)
        switch_tag(collection, "Anatomy", on=True)

        assert suspended_ids(collection) == parked
        assert collection.get_config(TAGS_OFF_KEY) == {}

    def test_is_one_step_to_undo(self, collection: Collection) -> None:
        tagged(collection, "one", "Anatomy")
        tagged(collection, "two", "Anatomy")
        switch_tag(collection, "Anatomy", on=False)
        collection.undo()
        assert suspended_ids(collection) == set()

    def test_refuses_a_tag_no_card_carries(self, collection: Collection) -> None:
        with pytest.raises(TagError, match="no cards"):
            switch_tag(collection, "Nowhere", on=False)

    def test_a_tag_does_not_match_a_longer_name(self, collection: Collection) -> None:
        tagged(collection, "one", "Anatomy")
        longer = tagged(collection, "two", "Anatomy_extra")
        assert card_ids(collection, longer)[0] not in cards_with_tag(collection, "Anatomy")


class TestEditTags:
    def test_adds_and_removes_in_one_step(self, collection: Collection) -> None:
        note = tagged(collection, "trapezius", "Old")
        other = add_basic(collection, "deltoid", "back", "Deck")

        edit_tags(collection, [note.id, other.id], add=["High yield", "Week 2"], remove=["Old"])

        assert sorted(collection.get_note(note.id).tags) == ["High_yield", "Week_2"]
        assert tags_of(collection, [note.id, other.id]) == ("High_yield", "Week_2")
        collection.undo()
        assert collection.get_note(note.id).tags == ["Old"]

    @pytest.mark.parametrize(
        ("note_count", "add", "remove"),
        [(0, ["A"], []), (MAX_NOTES_PER_EDIT + 1, ["A"], []), (1, [], []), (1, ["A"] * 21, [])],
    )
    def test_refuses_a_request_outside_its_limits(
        self, collection: Collection, note_count: int, add: list[str], remove: list[str]
    ) -> None:
        with pytest.raises(TagError):
            edit_tags(collection, list(range(1, note_count + 1)), add, remove)


class TestCleanTag:
    @pytest.mark.parametrize(
        ("typed", "stored"),
        [
            ("High yield", "High_yield"),
            ("  Anatomy :: Upper  limb ", "Anatomy::Upper_limb"),
            ("MSK", "MSK"),
        ],
    )
    def test_stores_it_the_way_anki_does(self, typed: str, stored: str) -> None:
        assert clean_tag(typed) == stored

    @pytest.mark.parametrize("bad", ["", "   ", "A::", "::B", 'say "hi"', "x" * 101])
    def test_refuses_what_anki_cannot_store(self, bad: str) -> None:
        with pytest.raises(TagError):
            clean_tag(bad)

    def test_leaf_reads_like_a_name(self) -> None:
        assert leaf("Anatomy::Upper_limb") == "Upper limb"
