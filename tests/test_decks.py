"""The Decks tab's tree and its on/off switches."""

from __future__ import annotations

import pytest
from anki.collection import Collection
from anki.consts import QUEUE_TYPE_SUSPENDED

from helpers import add_basic, add_cloze, card_ids, deck_id
from lecture_switch.decks import (
    OFF_KEY,
    DeckError,
    build_deck_tree,
    read_off_record,
    switch_deck,
)


def _suspended(col: Collection, name: str) -> int:
    return int(
        col.db.scalar(  # type: ignore[union-attr]
            "select count() from cards where did = ? and queue = ?",
            deck_id(col, name),
            QUEUE_TYPE_SUSPENDED,
        )
    )


@pytest.fixture
def course(collection: Collection) -> Collection:
    """Anatomy with two lessons in one module, a loose card, and a second deck."""
    add_basic(collection, "Trapezius action", "Elevates scapula", "Anatomy::MSK::01 Back")
    add_basic(collection, "Latissimus nerve", "Thoracodorsal", "Anatomy::MSK::01 Back")
    add_cloze(collection, "{{c1::C5}} to {{c2::T1}}", "Anatomy::MSK::02 Plexus")
    add_basic(collection, "Read me", "Instructions", "Anatomy")
    add_basic(collection, "안녕", "hello", "Korean")
    return collection


def test_tree_lists_parents_before_children_with_counts(course: Collection) -> None:
    tree = build_deck_tree(course)
    names = [entry.name for entry in tree]
    assert names == [
        "Anatomy",
        "Anatomy::MSK",
        "Anatomy::MSK::01 Back",
        "Anatomy::MSK::02 Plexus",
        "Korean",
    ]
    by_name = {entry.name: entry for entry in tree}
    anatomy = by_name["Anatomy"]
    assert anatomy.parent_id is None
    assert (anatomy.own_cards, anatomy.cards, anatomy.active) == (1, 5, 5)
    msk = by_name["Anatomy::MSK"]
    assert msk.parent_id == anatomy.id
    assert (msk.own_cards, msk.cards) == (0, 4)
    plexus = by_name["Anatomy::MSK::02 Plexus"]
    assert plexus.parent_id == msk.id
    assert (plexus.cards, plexus.new) == (2, 2)
    # Due counts include subdecks, as Anki's own deck list shows them.
    assert anatomy.new == 5
    assert anatomy.due == anatomy.new + anatomy.learning + anatomy.review


def test_tree_hides_an_empty_default_deck(collection: Collection) -> None:
    add_basic(collection, "front", "back", "Only")
    assert [entry.name for entry in build_deck_tree(collection)] == ["Only"]


def test_switching_off_suspends_and_on_restores(course: Collection) -> None:
    back = deck_id(course, "Anatomy::MSK::01 Back")
    _, changed = switch_deck(course, back, on=False)
    assert changed == 2
    assert _suspended(course, "Anatomy::MSK::01 Back") == 2
    entry = next(each for each in build_deck_tree(course) if each.id == back)
    assert entry.active == 0
    _, changed = switch_deck(course, back, on=True)
    assert changed == 2
    assert _suspended(course, "Anatomy::MSK::01 Back") == 0
    assert read_off_record(course) == {}


def test_a_card_suspended_before_the_switch_stays_suspended(course: Collection) -> None:
    leech = add_basic(course, "Leech", "parked", "Anatomy::MSK::01 Back")
    course.sched.suspend_cards(card_ids(course, leech))
    back = deck_id(course, "Anatomy::MSK::01 Back")
    switch_deck(course, back, on=False)
    switch_deck(course, back, on=True)
    assert _suspended(course, "Anatomy::MSK::01 Back") == 1
    assert course.get_card(card_ids(course, leech)[0]).queue == QUEUE_TYPE_SUSPENDED


def test_a_deck_that_arrived_suspended_turns_fully_on(course: Collection) -> None:
    plexus = deck_id(course, "Anatomy::MSK::02 Plexus")
    ids = course.find_cards(f"did:{plexus}")
    course.sched.suspend_cards(ids)
    _, changed = switch_deck(course, plexus, on=True)
    assert changed == 2
    assert _suspended(course, "Anatomy::MSK::02 Plexus") == 0


def test_switching_a_folder_twice_off_keeps_the_first_list(course: Collection) -> None:
    msk = deck_id(course, "Anatomy::MSK")
    back = deck_id(course, "Anatomy::MSK::01 Back")
    leech = add_basic(course, "Leech", "parked", "Anatomy::MSK::01 Back")
    course.sched.suspend_cards(card_ids(course, leech))
    switch_deck(course, back, on=False)
    # Turning the whole module off afterwards must not record Back's cards as
    # "suspended before", or turning it on would leave them all off.
    switch_deck(course, msk, on=False)
    switch_deck(course, msk, on=True)
    assert _suspended(course, "Anatomy::MSK::01 Back") == 1
    assert _suspended(course, "Anatomy::MSK::02 Plexus") == 0


def test_a_folder_switch_can_leave_its_subdecks_alone(course: Collection) -> None:
    anatomy = deck_id(course, "Anatomy")
    _, changed = switch_deck(course, anatomy, on=False, with_subdecks=False)
    assert changed == 1
    assert _suspended(course, "Anatomy") == 1
    assert _suspended(course, "Anatomy::MSK::01 Back") == 0


def test_a_switch_is_one_undoable_step(course: Collection) -> None:
    back = deck_id(course, "Anatomy::MSK::01 Back")
    switch_deck(course, back, on=False)
    assert course.undo_status().undo == "Turn off 01 Back"
    course.undo()
    assert _suspended(course, "Anatomy::MSK::01 Back") == 0
    assert read_off_record(course) == {}


def test_unknown_and_filtered_decks_are_refused(course: Collection) -> None:
    with pytest.raises(DeckError, match="no deck"):
        switch_deck(course, 999_999, on=False)
    filtered = course.decks.new_filtered("Cram")
    with pytest.raises(DeckError, match="filtered"):
        switch_deck(course, int(filtered), on=False)


def test_a_malformed_record_is_ignored(course: Collection) -> None:
    course.set_config(OFF_KEY, {"12": [1, "x", 2], "nope": [3], "13": "x"})
    assert read_off_record(course) == {"12": [1, 2]}
    course.set_config(OFF_KEY, ["not", "a", "dict"])
    assert read_off_record(course) == {}
