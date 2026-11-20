from __future__ import annotations

import pytest
from anki.collection import Collection
from anki.notes import Note

from helpers import add_basic, add_note, card_ids, deck_id, suspended_ids
from lecture_switch.actions import (
    MAX_DELETE_NOTES,
    MAX_MOVE_CARDS,
    ActionError,
    NoteCount,
    count_notes,
    delete_notes,
    move_cards,
    undo_change,
)
from lecture_switch.tags import MAX_NOTES_PER_EDIT, TagError, edit_tags, tag_counts


def two_way(col: Collection, front: str) -> Note:
    return add_note(col, "Basic (and reversed card)", "Deck", {"Front": front, "Back": "back"})


def cards(note: Note) -> list[int]:
    return [int(card) for card in card_ids(note.col, note)]


class TestCountNotes:
    def test_counts_the_notes_that_exist_and_every_card_made_from_them(
        self, collection: Collection
    ) -> None:
        both = two_way(collection, "one")
        single = add_basic(collection, "two", "back", "Deck")
        assert count_notes(collection, [both.id, single.id, both.id, 999]) == NoteCount(2, 3)

    def test_refuses_none_or_too_many(self, collection: Collection) -> None:
        with pytest.raises(ActionError, match="1 to 1000 notes"):
            count_notes(collection, [])
        with pytest.raises(ActionError, match="1 to 1000 notes"):
            count_notes(collection, list(range(1, MAX_DELETE_NOTES + 2)))


class TestDeleteNotes:
    def test_removes_the_notes_and_all_their_cards_and_says_what_went(
        self, collection: Collection
    ) -> None:
        both = two_way(collection, "one")
        kept = add_basic(collection, "kept", "back", "Deck")

        _, gone, label = delete_notes(collection, [both.id])

        assert gone == NoteCount(notes=1, cards=2)
        assert label == "Delete 1 note"
        assert collection.find_notes("") == [kept.id]
        assert collection.find_cards("") == card_ids(collection, kept)

    def test_is_one_undo_step_that_brings_everything_back(self, collection: Collection) -> None:
        notes = [two_way(collection, f"front {number}") for number in range(3)]
        notes[0].tags = ["Kept_tag"]
        collection.update_note(notes[0])
        collection.sched.suspend_cards(card_ids(collection, notes[1]))
        before = sorted(collection.find_cards(""))

        _, _, label = delete_notes(collection, [note.id for note in notes])
        assert label == "Delete 3 notes"
        assert collection.undo_status().undo == label
        undo_change(collection, label)

        assert sorted(collection.find_cards("")) == before
        assert collection.get_note(notes[0].id).tags == ["Kept_tag"]
        assert suspended_ids(collection) == set(cards(notes[1]))

    def test_notes_that_are_already_gone_are_refused(self, collection: Collection) -> None:
        add_basic(collection, "kept", "back", "Deck")
        with pytest.raises(ActionError, match="already gone"):
            delete_notes(collection, [987654321])
        assert collection.undo_status().undo != "Delete 0 notes"


class TestMoveCards:
    def test_moves_cards_to_the_deck_as_one_undo_step(self, collection: Collection) -> None:
        note = two_way(collection, "one")
        stays = add_basic(collection, "stays", "back", "Deck")
        target = collection.decks.id("Anatomy::Back")
        assert target is not None

        _, moved, name, label = move_cards(collection, cards(note), int(target))

        assert (moved, name, label) == (2, "Anatomy::Back", "Move cards to Back")
        assert sorted(collection.find_cards('deck:"Anatomy::Back"')) == sorted(
            card_ids(collection, note)
        )
        assert collection.find_cards("deck:Deck") == card_ids(collection, stays)
        undo_change(collection, label)
        assert len(collection.find_cards("deck:Deck")) == 3

    def test_one_card_of_a_note_can_move_without_the_other(self, collection: Collection) -> None:
        note = two_way(collection, "one")
        target = collection.decks.id("Elsewhere")
        assert target is not None
        move_cards(collection, cards(note)[:1], int(target))
        assert len(collection.find_cards("deck:Elsewhere")) == 1
        assert len(collection.find_cards("deck:Deck")) == 1

    def test_refuses_a_missing_deck_a_filtered_deck_and_too_many_cards(
        self, collection: Collection
    ) -> None:
        note = add_basic(collection, "one", "back", "Deck")
        with pytest.raises(ActionError, match="no deck"):
            move_cards(collection, cards(note), 987654321)
        filtered = collection.decks.new_filtered("Cram")
        with pytest.raises(ActionError, match="filtered deck"):
            move_cards(collection, cards(note), int(filtered))
        with pytest.raises(ActionError, match="1 to 5000 cards"):
            move_cards(collection, list(range(1, MAX_MOVE_CARDS + 2)), deck_id(collection, "Deck"))
        assert len(collection.find_cards("deck:Deck")) == 1


class TestUndoChange:
    def test_refuses_once_something_else_has_changed(self, collection: Collection) -> None:
        note = add_basic(collection, "one", "back", "Deck")
        other = add_basic(collection, "two", "back", "Deck")
        _, _, label = delete_notes(collection, [note.id])
        edit_tags(collection, [other.id], add=["Later"], remove=[])

        with pytest.raises(ActionError, match="Something else changed"):
            undo_change(collection, label)

        # Nothing was undone: the tag is still there and the note is still gone.
        assert collection.get_note(other.id).tags == ["Later"]
        assert collection.find_notes("") == [other.id]

    def test_refuses_an_empty_name(self, collection: Collection) -> None:
        with pytest.raises(ActionError, match="name the change"):
            undo_change(collection, "")


class TestTagCounts:
    def test_each_tag_with_how_many_of_the_notes_carry_it(self, collection: Collection) -> None:
        first = add_basic(collection, "one", "back", "Deck")
        second = add_basic(collection, "two", "back", "Deck")
        add_basic(collection, "not asked about", "back", "Deck")
        edit_tags(collection, [first.id, second.id], add=["Anatomy::Back"], remove=[])
        edit_tags(collection, [first.id], add=["High_yield"], remove=[])

        assert tag_counts(collection, [first.id, second.id, 999]) == (
            2,
            (("Anatomy::Back", 2), ("High_yield", 1)),
        )

    def test_untagged_notes_have_no_tags_and_case_does_not_split_one(
        self, collection: Collection
    ) -> None:
        first = add_basic(collection, "one", "back", "Deck")
        second = add_basic(collection, "two", "back", "Deck")
        assert tag_counts(collection, [first.id]) == (1, ())
        first.tags = ["Anatomy"]
        second.tags = ["anatomy"]
        collection.update_note(first)
        collection.update_note(second)
        notes, tags = tag_counts(collection, [first.id, second.id])
        assert (notes, [count for _, count in tags]) == (2, [2])

    def test_refuses_none_or_too_many(self, collection: Collection) -> None:
        with pytest.raises(TagError, match="1 to 5000 notes"):
            tag_counts(collection, [])
        with pytest.raises(TagError, match="1 to 5000 notes"):
            tag_counts(collection, list(range(1, MAX_NOTES_PER_EDIT + 2)))
