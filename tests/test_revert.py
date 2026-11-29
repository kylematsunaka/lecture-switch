"""Settings > Revert, and the ledger of cards the add-on turned off that it relies on."""

from __future__ import annotations

import pytest
from anki.collection import Collection
from anki.decks import DeckId
from anki.notes import Note

from helpers import add_basic, card_ids, deck_id, suspended_ids
from lecture_switch import health, pace, switching
from lecture_switch.cards import set_suspended
from lecture_switch.decks import OFF_KEY, switch_deck
from lecture_switch.grouping import by_subdeck, load_deck, switch_folder
from lecture_switch.revert import CONFIG_KEYS, UNDO_LABEL, footprint, revert, tagged_notes
from lecture_switch.switching import LEDGER_KEY, decode_ids, encode_ids, read_ledger
from lecture_switch.tags import switch_tag


def _card(note: Note) -> int:
    return int(card_ids(note.col, note)[0])


def _tag(col: Collection, note: Note, *tags: str) -> None:
    note.tags = [*note.tags, *tags]
    col.update_note(note)


@pytest.fixture
def course(collection: Collection) -> dict[str, Note]:
    """Two lessons in one course, a vocabulary deck, and a card the student parked."""
    notes = {
        "back": add_basic(collection, "Trapezius", "Elevates scapula", "Anatomy::Back"),
        "back2": add_basic(collection, "Latissimus", "Thoracodorsal", "Anatomy::Back"),
        "arm": add_basic(collection, "Biceps", "Musculocutaneous", "Anatomy::Arm"),
        "vocab": add_basic(collection, "안녕", "hello", "Korean"),
        "parked": add_basic(collection, "Leech", "Never sticks", "Anatomy::Back"),
    }
    _tag(collection, notes["vocab"], "Vocab")
    # Suspended in Anki before Lecture Switch touched anything: it stays that way.
    collection.sched.suspend_cards(card_ids(collection, notes["parked"]))
    return notes


class TestLedger:
    @pytest.mark.parametrize(
        "ids",
        [
            set(),
            {1},
            {1_700_000_000_000 + offset for offset in range(12_000)},
            {1_700_000_000_000, 1_700_000_000_002, 1_700_000_500_000, 1_800_000_000_000},
        ],
    )
    def test_ids_survive_the_round_trip(self, ids: set[int]) -> None:
        assert decode_ids(encode_ids(ids)) == ids

    def test_a_deck_made_in_one_import_takes_a_few_characters(self) -> None:
        ids = {1_700_000_000_000 + offset for offset in range(12_000)}
        assert len(encode_ids(ids)) < 20

    @pytest.mark.parametrize("text", ["0", "a,-1", "zz+0", "x+y+z", "1,,2", "!"])
    def test_text_it_did_not_write_is_refused(self, text: str) -> None:
        with pytest.raises(ValueError, match=r"ledger|invalid literal"):
            decode_ids(text)

    def test_a_malformed_ledger_reads_as_empty(self, collection: Collection) -> None:
        collection.set_config(LEDGER_KEY, [1, 2, 3])
        assert read_ledger(collection) == set()
        collection.set_config(LEDGER_KEY, "not,a,ledger!")
        assert read_ledger(collection) == set()

    def test_turning_off_enters_cards_and_turning_on_takes_them_out(
        self, collection: Collection, course: dict[str, Note]
    ) -> None:
        switch_deck(collection, deck_id(collection, "Anatomy::Back"), on=False)
        back = {_card(course["back"]), _card(course["back2"])}
        # The parked card was suspended already, so it isn't the add-on's.
        assert read_ledger(collection) == back
        switch_deck(collection, deck_id(collection, "Anatomy::Back"), on=True)
        assert read_ledger(collection) == set()

    def test_a_card_menu_change_is_one_named_step_only_when_something_changes(
        self, collection: Collection, course: dict[str, Note]
    ) -> None:
        ids = [_card(course["arm"]), _card(course["parked"])]
        _, label = set_suspended(collection, ids, suspended=True)
        assert label == "Turn off 1 card"
        assert read_ledger(collection) == {_card(course["arm"])}
        _, nothing = set_suspended(collection, [_card(course["arm"])], suspended=True)
        assert nothing is None
        collection.undo()
        assert _card(course["arm"]) not in suspended_ids(collection)
        assert read_ledger(collection) == set()


class TestRevert:
    def test_everything_the_add_on_did_is_taken_back_in_one_step(
        self, collection: Collection, course: dict[str, Note]
    ) -> None:
        switch_deck(collection, deck_id(collection, "Anatomy::Back"), on=False)
        switch_tag(collection, "Vocab", on=False)
        set_suspended(collection, [_card(course["arm"])], suspended=True)
        collection.tags.bulk_add([course["arm"].id], "LectureSwitch::Extra_copy")
        preset = collection.decks.config_dict_for_deck_id(DeckId(deck_id(collection, "Korean")))
        new_before = int(preset["new"]["perDay"])
        pace.save_pace(collection, deck_id(collection, "Korean"), 3, 50, None)
        parked = {_card(course["parked"])}

        found = footprint(collection, [])
        assert (found.cards, found.notes, found.presets) == (4, 1, 1)

        _, done = revert(collection, [])

        assert done.cards == 4
        assert suspended_ids(collection) == parked
        assert tagged_notes(collection) == []
        assert not any(tag.startswith("LectureSwitch") for tag in collection.tags.all())
        assert "Vocab" in collection.tags.all()
        restored = collection.decks.config_dict_for_deck_id(DeckId(deck_id(collection, "Korean")))
        assert int(restored["new"]["perDay"]) == new_before
        for key in CONFIG_KEYS:
            assert collection.get_config(key, default=None) is None
        assert collection.undo_status().undo == UNDO_LABEL
        assert footprint(collection, []).empty

    def test_anki_undo_puts_it_all_back(
        self, collection: Collection, course: dict[str, Note]
    ) -> None:
        switch_deck(collection, deck_id(collection, "Anatomy::Back"), on=False)
        before = suspended_ids(collection)
        revert(collection, [])
        collection.undo()
        assert suspended_ids(collection) == before
        assert collection.get_config(OFF_KEY, default=None) is not None
        assert read_ledger(collection) == before - {_card(course["parked"])}

    def test_switches_turned_off_before_the_ledger_existed_come_back_on(
        self, collection: Collection, course: dict[str, Note]
    ) -> None:
        switch_deck(collection, deck_id(collection, "Anatomy::Back"), on=False)
        switch_tag(collection, "Vocab", on=False)
        collection.remove_config(LEDGER_KEY)

        revert(collection, [])

        assert suspended_ids(collection) == {_card(course["parked"])}

    def test_a_folder_turned_off_before_the_ledger_existed_comes_back_on(
        self, collection: Collection, course: dict[str, Note]
    ) -> None:
        data = load_deck(collection, deck_id(collection, "Anatomy"))
        switch_folder(collection, data, by_subdeck(data), "subdeck", ("Arm",), on=False)
        assert _card(course["arm"]) in suspended_ids(collection)
        collection.remove_config(LEDGER_KEY)

        revert(collection, [])

        assert suspended_ids(collection) == {_card(course["parked"])}

    def test_clean_up_records_from_before_the_ledger_are_read(
        self, collection: Collection, course: dict[str, Note]
    ) -> None:
        arm = _card(course["arm"])
        collection.sched.suspend_cards([arm])  # type: ignore[list-item]
        collection.set_config(health.CLEAN_KEY, {"off": [arm], "keep": []})
        revert(collection, [])
        assert arm not in suspended_ids(collection)

    def test_a_card_suspended_in_anki_is_never_touched(
        self, collection: Collection, course: dict[str, Note]
    ) -> None:
        parked = {_card(course["parked"])}
        found = footprint(collection, [])
        assert found.empty
        revert(collection, [])
        assert suspended_ids(collection) == parked

    def test_a_card_turned_off_twice_is_turned_on_once(
        self, collection: Collection, course: dict[str, Note]
    ) -> None:
        # The tag switch suspends the card; the deck switch then finds it suspended.
        _tag(collection, course["back"], "Vocab")
        switch_tag(collection, "Vocab", on=False)
        switch_deck(collection, deck_id(collection, "Anatomy::Back"), on=False)
        revert(collection, [])
        assert suspended_ids(collection) == {_card(course["parked"])}
        assert switching.read_record(collection, OFF_KEY) == {}
