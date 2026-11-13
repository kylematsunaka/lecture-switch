from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from anki.collection import Collection
from anki.notes import Note

from helpers import add_basic, add_cloze, add_note, card_ids, deck_id, suspended_ids
from lecture_switch.curriculum import resolve
from lecture_switch.grouping import (
    FOLDERS_OFF_KEY,
    OTHER,
    CardRow,
    DeckCards,
    FolderNode,
    GroupingError,
    NoteInfo,
    by_added,
    by_field,
    by_subdeck,
    by_tag,
    by_type,
    by_week,
    cards_in,
    check_path,
    field_names,
    folders_in,
    group,
    load_deck,
    natural_key,
    switch_folder,
    tag_branches,
)
from lecture_switch.pack import parse_pack

DECK = "Anatomy"


def tagged(col: Collection, front: str, *tags: str, deck: str = DECK) -> Note:
    note = add_basic(col, front, f"back of {front}", deck)
    note.tags = list(tags)
    col.update_note(note)
    return note


def loaded(col: Collection, name: str = DECK) -> DeckCards:
    return load_deck(col, deck_id(col, name))


def card(note: Note) -> int:
    return int(card_ids(note.col, note)[0])


def made_at(*moments: datetime, cards_each: int = 1) -> DeckCards:
    """A deck whose notes were made at those moments, built without a collection."""
    notes: dict[int, NoteInfo] = {}
    cards: list[CardRow] = []
    for moment in moments:
        note_id = int(moment.timestamp() * 1000)
        notes[note_id] = NoteInfo(1, (), ("front", "back"))
        cards.extend(
            CardRow(note_id * 10 + ordinal, note_id, 1, ordinal) for ordinal in range(cards_each)
        )
    return DeckCards(1, "Deck", tuple(cards), notes, {1: "Deck"})


class TestLoadDeck:
    def test_holds_the_deck_and_its_subdecks_and_nothing_else(self, collection: Collection) -> None:
        top = add_basic(collection, "top", "a", DECK)
        inner = add_basic(collection, "inner", "a", f"{DECK}::Back")
        add_basic(collection, "elsewhere", "a", "Other")

        data = loaded(collection)

        assert {each.id for each in data.cards} == {card(top), card(inner)}
        assert set(data.notes) == {top.id, inner.id}
        assert data.name == DECK

    def test_an_unknown_deck_is_refused(self, collection: Collection) -> None:
        with pytest.raises(GroupingError, match="no deck"):
            load_deck(collection, 987654321)

    def test_is_read_again_after_a_note_changes_but_not_after_a_card_is_suspended(
        self, collection: Collection
    ) -> None:
        note = tagged(collection, "one", "A")
        first = loaded(collection)
        collection.sched.suspend_cards(card_ids(collection, note))
        assert loaded(collection) is first
        tagged(collection, "two", "B")
        assert loaded(collection) is not first


class TestSubdecks:
    def test_each_card_sits_under_its_deck_path(self, collection: Collection) -> None:
        top = add_basic(collection, "top", "a", DECK)
        back = add_basic(collection, "back", "a", f"{DECK}::MSK::Back")

        grouped = by_subdeck(loaded(collection))

        assert grouped.paths == {card(back): (("MSK", "Back"),)}
        assert card(top) not in grouped.paths


class TestTags:
    def test_a_branch_whose_children_split_the_deck_is_offered(
        self, collection: Collection
    ) -> None:
        for front in ("a", "b", "c"):
            tagged(collection, front, "Shared", "Unit::Back")
        for front in ("d", "e", "f"):
            tagged(collection, front, "Shared", "Unit::Shoulder")

        branches = tag_branches(loaded(collection))

        # "Shared" is on every note, so the top level has nothing to split by.
        assert [(each.key, each.name) for each in branches] == [("unit", "Unit")]

    def test_flat_tags_are_offered_as_the_top_level(self, collection: Collection) -> None:
        tagged(collection, "a", "cardio")
        tagged(collection, "b", "renal")
        tagged(collection, "c")
        assert [each.key for each in tag_branches(loaded(collection))] == [""]

    def test_a_branch_covering_under_half_the_notes_is_not_offered(
        self, collection: Collection
    ) -> None:
        tagged(collection, "a", "x::one")
        tagged(collection, "b", "x::two")
        for front in ("c", "d", "e"):
            tagged(collection, front)
        assert tag_branches(loaded(collection)) == []

    def test_the_add_on_s_own_tags_are_never_a_branch(self, collection: Collection) -> None:
        tagged(collection, "a", "LectureSwitch::Broken::Blank_front")
        tagged(collection, "b", "LectureSwitch::Extra_copy")
        assert tag_branches(loaded(collection)) == []

    def test_cards_sit_under_their_deepest_tags_below_the_branch(
        self, collection: Collection
    ) -> None:
        deep = tagged(collection, "deep", "Unit", "Unit::Back", "Unit::Back::Muscles")
        two = tagged(collection, "two", "unit::back", "UNIT::Shoulder")
        bare = tagged(collection, "bare", "Unit")

        grouped = by_tag(loaded(collection), "Unit")

        assert grouped.paths == {
            card(deep): (("Back", "Muscles"),),
            card(two): (("Back",), ("Shoulder",)),
        }
        assert card(bare) not in grouped.paths

    def test_a_branch_no_note_carries_is_refused(self, collection: Collection) -> None:
        tagged(collection, "a", "Unit::Back")
        with pytest.raises(GroupingError, match="tagged under"):
            by_tag(loaded(collection), "Missing")


def add_sourced_type(col: Collection) -> None:
    notetype = col.models.new("Sourced")
    for name in ("Front", "Back", "Chapter", "ankihub_id"):
        col.models.add_field(notetype, col.models.new_field(name))
    template = col.models.new_template("Card 1")
    template["qfmt"] = "{{Front}}"
    template["afmt"] = "{{Back}}"
    col.models.add_template(notetype, template)
    col.models.add(notetype)


def sourced(col: Collection, front: str, chapter: str) -> Note:
    fields = {"Front": front, "Back": "same answer", "Chapter": chapter, "ankihub_id": "id"}
    return add_note(col, "Sourced", DECK, fields)


class TestFields:
    def test_a_field_whose_values_repeat_is_offered(self, collection: Collection) -> None:
        add_sourced_type(collection)
        for chapter in ("<b>Heart</b>", "Lung", "Kidney"):
            for number in range(3):
                sourced(collection, f"{chapter} {number}", chapter)

        data = loaded(collection)

        # Not Front (the question), not Back (one value), not the id field.
        assert field_names(collection, data) == ["Chapter"]

    def test_a_field_with_a_different_value_on_every_note_is_not_offered(
        self, collection: Collection
    ) -> None:
        add_sourced_type(collection)
        for number in range(9):
            sourced(collection, f"front {number}", f"chapter {number}")
        assert field_names(collection, loaded(collection)) == []

    def test_cards_sit_under_their_note_s_value(self, collection: Collection) -> None:
        add_sourced_type(collection)
        heart = sourced(collection, "one", "<i>Heart</i>")
        again = sourced(collection, "two", "heart")
        empty = sourced(collection, "three", "")
        long = sourced(collection, "four", "a sentence far too long to be a folder name " * 3)
        plain = add_basic(collection, "no such field", "a", DECK)

        grouped = by_field(collection, loaded(collection), "chapter")

        # The first spelling seen names the folder; case doesn't split it.
        assert grouped.paths == {card(heart): (("Heart",),), card(again): (("Heart",),)}
        assert not {card(empty), card(long), card(plain)} & set(grouped.paths)

    def test_a_field_no_note_has_is_refused(self, collection: Collection) -> None:
        add_basic(collection, "a", "b", DECK)
        with pytest.raises(GroupingError, match="field called"):
            by_field(collection, loaded(collection), "Chapter")


class TestAdded:
    def test_notes_made_within_two_hours_of_the_last_are_one_sitting(self) -> None:
        start = datetime(2025, 10, 27, 9, 0, tzinfo=UTC)
        data = made_at(
            start,
            start + timedelta(minutes=90),
            start + timedelta(minutes=200),
            start + timedelta(days=2),
            cards_each=2,
        )

        grouped = by_added(data, UTC)

        assert sorted(set(grouped.paths.values())) == [
            (("Oct 27, 2025",),),
            (("Oct 29, 2025",),),
        ]
        assert sum(1 for paths in grouped.paths.values() if paths == (("Oct 27, 2025",),)) == 6

    def test_two_sittings_on_one_day_are_told_apart_by_time(self) -> None:
        morning = datetime(2025, 10, 27, 9, 5, tzinfo=UTC)
        data = made_at(morning, morning + timedelta(hours=5))
        names = [paths[0][0] for paths in by_added(data, UTC).paths.values()]
        assert names == ["Oct 27, 2025, 9:05 AM", "Oct 27, 2025, 2:05 PM"]

    def test_many_sittings_are_filed_under_their_month_in_date_order(self) -> None:
        start = datetime(2025, 1, 20, 12, 0, tzinfo=UTC)
        data = made_at(*(start + timedelta(days=day) for day in range(45)))

        grouped = by_added(data, UTC)

        months = sorted(
            {paths[0][:1] for paths in grouped.paths.values()}, key=lambda path: grouped.rank[path]
        )
        assert months == [("January 2025",), ("February 2025",), ("March 2025",)]
        assert grouped.rank[("February 2025",)] < grouped.rank[("March 2025",)]
        assert all(len(paths[0]) == 2 for paths in grouped.paths.values())

    def test_an_empty_deck_has_no_sittings(self) -> None:
        assert by_added(made_at()).paths == {}


class TestTypeAndTopic:
    def test_cards_sit_under_what_kind_of_card_they_are(self, collection: Collection) -> None:
        basic = add_basic(collection, "front", "back", DECK)
        cloze = add_cloze(collection, "The {{c1::heart}} pumps {{c2::blood}}", DECK)

        grouped = by_type(collection, loaded(collection))

        assert grouped.paths[card(basic)] == (("Question and answer",),)
        assert {grouped.paths[int(each)] for each in card_ids(collection, cloze)} == {
            (("Fill in the blank",),)
        }

    def test_topic_folders_come_from_shared_words(self, collection: Collection) -> None:
        plexus = [
            add_basic(collection, f"brachial plexus: part {number}", "answer", DECK)
            for number in range(5)
        ]
        for number in range(30):
            add_basic(collection, f"unrelated {number}", "x", DECK)

        grouped = group(collection, loaded(collection), "topic")

        assert {grouped.paths[card(note)] for note in plexus} == {(("Brachial plexus",),)}
        assert len(grouped.paths) == 5


def pack_for(sessions: list[dict[str, Any]], outside: list[str]) -> Any:
    return parse_pack(
        {
            "format": "curriculum-pack",
            "version": 1,
            "module": {"key": "m", "name": "Module M", "start": "2026-10-26", "end": "2026-12-11"},
            "weeks": [
                {"week": 1, "title": "Skin", "start": "2026-10-26"},
                {"week": 2, "title": "Nerve", "start": "2026-11-02"},
            ],
            "sessions": sessions,
            "outside": [{"guid": guid} for guid in outside],
        }
    )


def lesson(session_id: str, week: int, order: int, guids: list[str]) -> dict[str, Any]:
    return {
        "id": session_id,
        "week": week,
        "session": 1,
        "order": order,
        "title": f"Lab {session_id}",
        "kind": "lab",
        "available": "2026-10-27" if week == 1 else "2026-11-03",
        "notes": [{"guid": guid} for guid in guids],
    }


class TestWeeks:
    def test_cards_sit_under_their_week_and_lesson(self, collection: Collection) -> None:
        first = add_basic(collection, "first", "a", DECK)
        second = add_basic(collection, "second", "a", DECK)
        extra = add_basic(collection, "extra", "a", DECK)
        unlisted = add_basic(collection, "unlisted", "a", DECK)
        elsewhere = add_basic(collection, "elsewhere", "a", "Other")
        pack = pack_for(
            [
                lesson("b", 2, 0, [second.guid, elsewhere.guid]),
                lesson("a", 1, 0, [first.guid]),
            ],
            [extra.guid],
        )
        data = loaded(collection)

        grouped = by_week(data, [resolve(collection, pack)])

        assert grouped.paths == {
            card(first): (("Week 1", "Lab a"),),
            card(second): (("Week 2", "Lab b"),),
            card(extra): (("Not in the objectives",),),
        }
        assert card(unlisted) not in grouped.paths
        names = [node.path[-1] for node in folders_in(collection, data, grouped)]
        assert names == ["Week 1", "Week 2", "Not in the objectives", OTHER]

    def test_a_pack_with_no_cards_in_the_deck_adds_nothing(self, collection: Collection) -> None:
        add_basic(collection, "here", "a", DECK)
        away = add_basic(collection, "away", "a", "Other")
        pack = pack_for([lesson("a", 1, 0, [away.guid])], [])
        assert by_week(loaded(collection), [resolve(collection, pack)]).paths == {}


class TestFolders:
    def test_lists_the_folders_inside_a_path_with_their_counts(
        self, collection: Collection
    ) -> None:
        muscles = tagged(collection, "muscles", "Unit::Back::Muscles")
        nerves = tagged(collection, "nerves", "Unit::Back::Nerves")
        tagged(collection, "shoulder", "Unit::Shoulder")
        untagged = tagged(collection, "untagged")
        collection.sched.suspend_cards(card_ids(collection, muscles))
        data = loaded(collection)
        grouped = by_tag(data, "Unit")

        top = folders_in(collection, data, grouped)
        inside = folders_in(collection, data, grouped, ("Back",))

        assert top == (
            FolderNode(("Back",), cards=2, active=1, folders=2),
            FolderNode(("Shoulder",), cards=1, active=1, folders=0),
            # The untagged card is still reachable.
            FolderNode((OTHER,), cards=1, active=1, folders=0),
        )
        assert [node.path for node in inside] == [("Back", "Muscles"), ("Back", "Nerves")]
        assert cards_in(data, grouped, ("Back",)) == {card(muscles), card(nerves)}
        assert cards_in(data, grouped, (OTHER,)) == {card(untagged)}
        assert len(cards_in(data, grouped, ())) == 4

    def test_folders_sort_by_name_with_numbers_as_numbers(self, collection: Collection) -> None:
        for name in ("Lab_10", "lab_2", "Lab_1"):
            tagged(collection, name, name)
        data = loaded(collection)
        names = [node.path[0] for node in folders_in(collection, data, by_tag(data, ""))]
        assert names == ["Lab_1", "lab_2", "Lab_10"]
        assert natural_key("Lab 2") < natural_key("lab 10")
        assert natural_key("2 Neuro") < natural_key("Anatomy")

    def test_check_path_refuses_what_is_not_a_short_list_of_names(self) -> None:
        assert check_path(["Back", "Muscles"]) == ("Back", "Muscles")
        assert check_path([]) == ()
        for bad in ("Back", [""], [1], ["x"] * 9, ["y" * 201], None):
            with pytest.raises(GroupingError, match="folder path"):
                check_path(bad)

    def test_an_unknown_grouping_is_refused(self, collection: Collection) -> None:
        add_basic(collection, "a", "b", DECK)
        data = loaded(collection)
        for bad in ("nonsense", "tag", "field:", "x" * 301):
            with pytest.raises(GroupingError):
                group(collection, data, bad)


class TestSwitchFolder:
    def test_off_then_on_leaves_a_parked_card_parked(self, collection: Collection) -> None:
        parked = tagged(collection, "parked", "Unit::Back")
        active = tagged(collection, "active", "Unit::Back")
        other = tagged(collection, "other", "Unit::Shoulder")
        collection.sched.suspend_cards(card_ids(collection, parked))
        data = loaded(collection)
        grouped = by_tag(data, "Unit")

        _, turned_off = switch_folder(collection, data, grouped, "tag:unit", ("Back",), False)
        assert turned_off == 1
        assert suspended_ids(collection) == {card(parked), card(active)}
        assert collection.get_config(FOLDERS_OFF_KEY) != {}

        _, turned_on = switch_folder(collection, data, grouped, "tag:unit", ("Back",), True)
        assert turned_on == 1
        assert suspended_ids(collection) == {card(parked)}
        assert collection.get_config(FOLDERS_OFF_KEY) == {}
        assert card(other) not in suspended_ids(collection)

    def test_is_one_undo_step(self, collection: Collection) -> None:
        note = tagged(collection, "a", "Unit::Back")
        tagged(collection, "b", "Unit::Shoulder")
        data = loaded(collection)
        switch_folder(collection, data, by_tag(data, "Unit"), "tag:unit", ("Back",), False)
        assert collection.undo_status().undo == "Turn off Back"
        collection.undo()
        assert card(note) not in suspended_ids(collection)

    def test_the_cards_in_no_folder_can_be_switched(self, collection: Collection) -> None:
        tagged(collection, "a", "Unit::Back")
        tagged(collection, "b", "Unit::Shoulder")
        loose = tagged(collection, "loose")
        data = loaded(collection)
        switch_folder(collection, data, by_tag(data, "Unit"), "tag:unit", (OTHER,), False)
        assert suspended_ids(collection) == {card(loose)}

    def test_refuses_the_whole_deck_and_an_empty_folder(self, collection: Collection) -> None:
        tagged(collection, "a", "Unit::Back")
        data = loaded(collection)
        grouped = by_tag(data, "Unit")
        with pytest.raises(GroupingError, match="name a folder"):
            switch_folder(collection, data, grouped, "tag:unit", (), False)
        with pytest.raises(GroupingError, match="no cards"):
            switch_folder(collection, data, grouped, "tag:unit", ("Nowhere",), False)
