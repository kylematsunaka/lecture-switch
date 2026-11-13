from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from anki.cards import CardId
from anki.collection import Collection
from anki.notes import Note

from helpers import (
    add_basic,
    add_label_notetype,
    add_picture,
    card_ids,
    cards_by_ordinal,
    suspended_ids,
)
from lecture_switch.curriculum import (
    OUTSIDE_TAG,
    SESSIONS_OFF_KEY,
    Counts,
    CurriculumError,
    PackStore,
    resolve,
    switch_outside,
    switch_sessions,
)
from lecture_switch.pack import Pack, PackError, parse_pack


def session(
    session_id: str, week: int, notes: list[dict[str, Any]], order: int = 0
) -> dict[str, Any]:
    return {
        "id": session_id,
        "week": week,
        "session": 1,
        "order": order,
        "title": f"Title of {session_id}",
        "kind": "lab",
        "available": "2026-10-26" if week == 1 else "2026-11-02",
        "notes": notes,
    }


def raw_pack(
    sessions: list[dict[str, Any]], outside: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    raw: dict[str, Any] = {
        "format": "curriculum-pack",
        "version": 1,
        "module": {"key": "msk2", "name": "Module 2", "start": "2026-10-26", "end": "2026-12-11"},
        "weeks": [
            {"week": 1, "title": "Skin", "start": "2026-10-26"},
            {"week": 2, "title": "Nerve", "start": "2026-11-02"},
        ],
        "sessions": sessions,
    }
    if outside is not None:
        raw["outside"] = outside
    return raw


def ref(note: Note, cards: list[int] | None = None) -> dict[str, Any]:
    return {"guid": note.guid} if cards is None else {"guid": note.guid, "cards": cards}


def pack_of(sessions: list[dict[str, Any]], outside: list[dict[str, Any]] | None = None) -> Pack:
    return parse_pack(raw_pack(sessions, outside))


class TestPackStore:
    def write(self, folder: Path, raw: dict[str, Any], name: str = "download.json") -> Path:
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / name
        path.write_text(json.dumps(raw), encoding="utf-8")
        return path

    def test_keeps_a_copy_named_for_the_module_and_lists_it(self, tmp_path: Path) -> None:
        store = PackStore(tmp_path / "packs")
        source = self.write(tmp_path / "downloads", raw_pack([session("a", 1, [])]))

        installed = store.install(source)

        assert installed.module.key == "msk2"
        assert (tmp_path / "packs" / "msk2.json").is_file()
        assert [pack.module.key for pack in store.load_all()] == ["msk2"]
        assert store.get("msk2").module.name == "Module 2"

    def test_a_newer_file_for_the_same_module_replaces_the_old_one(self, tmp_path: Path) -> None:
        store = PackStore(tmp_path / "packs")
        store.install(self.write(tmp_path / "d", raw_pack([session("a", 1, [])])))
        store.install(self.write(tmp_path / "d", raw_pack([session("b", 1, [])]), "newer.json"))
        assert [each.id for each in store.get("msk2").sessions] == ["b"]

    def test_refuses_a_broken_pack_and_keeps_nothing(self, tmp_path: Path) -> None:
        store = PackStore(tmp_path / "packs")
        with pytest.raises(PackError):
            store.install(self.write(tmp_path / "d", {"format": "something else"}))
        assert store.load_all() == ()

    def test_refuses_a_module_key_that_is_not_a_safe_filename(self, tmp_path: Path) -> None:
        raw = raw_pack([session("a", 1, [])])
        raw["module"]["key"] = "../evil"
        with pytest.raises(PackError, match="module key"):
            PackStore(tmp_path / "packs").install(self.write(tmp_path / "d", raw))

    def test_remove_and_a_file_that_stops_validating(self, tmp_path: Path) -> None:
        store = PackStore(tmp_path / "packs")
        store.install(self.write(tmp_path / "d", raw_pack([session("a", 1, [])])))
        (tmp_path / "packs" / "old.json").write_text("{not json", encoding="utf-8")
        assert [pack.module.key for pack in store.load_all()] == ["msk2"]
        store.remove("msk2")
        store.remove("msk2")
        assert store.load_all() == ()
        with pytest.raises(CurriculumError):
            store.get("msk2")
        with pytest.raises(CurriculumError):
            store.remove("../x")

    def test_no_folder_yet_means_no_packs(self, tmp_path: Path) -> None:
        assert PackStore(tmp_path / "never made").load_all() == ()


class TestResolve:
    def test_finds_cards_by_guid_and_keeps_to_the_listed_cards(
        self, collection: Collection
    ) -> None:
        add_label_notetype(collection)
        photo = add_picture(collection, "Any deck name", "p", ["Trapezius", "Rhomboid", "Levator"])
        basic = add_basic(collection, "Q", "A", "Elsewhere")
        cards = cards_by_ordinal(collection, photo)
        collection.sched.suspend_cards([CardId(cards[2])])
        pack = pack_of(
            [
                session("lab-1", 1, [ref(photo, [0, 2]), {"guid": "not-in-this-collection"}]),
                session("lab-2", 2, [ref(basic)]),
            ],
            outside=[ref(photo, [1])],
        )

        resolved = resolve(collection, pack)

        assert resolved.session("lab-1").card_ids == {cards[0], cards[2]}
        assert resolved.session("lab-1").counts == Counts(cards=2, active=1, due=0)
        assert resolved.session("lab-2").card_ids == set(card_ids(collection, basic))
        assert resolved.outside == {cards[1]}
        assert (resolved.listed_notes, resolved.found_notes) == (3, 2)
        with pytest.raises(CurriculumError, match="no session"):
            resolved.session("lab-9")


class TestSwitchSessions:
    def test_off_then_on_keeps_parked_cards_parked(self, collection: Collection) -> None:
        one = add_basic(collection, "one", "A", "Deck")
        leech = add_basic(collection, "leech", "A", "Deck")
        pack = pack_of([session("lab-1", 1, [ref(one), ref(leech)])])
        parked = set(card_ids(collection, leech))
        collection.sched.suspend_cards(list(parked))

        _, changed = switch_sessions(collection, pack, ["lab-1"], on=False)
        assert changed == 1
        _, changed = switch_sessions(collection, pack, ["lab-1"], on=True)
        assert changed == 1
        assert suspended_ids(collection) == parked
        assert collection.get_config(SESSIONS_OFF_KEY) == {}

    def test_a_shared_card_stays_on_while_the_other_lesson_is_on(
        self, collection: Collection
    ) -> None:
        own_a = add_basic(collection, "only a", "A", "Deck")
        own_b = add_basic(collection, "only b", "A", "Deck")
        shared = add_basic(collection, "shared", "A", "Deck")
        pack = pack_of(
            [
                session("a", 1, [ref(own_a), ref(shared)]),
                session("b", 1, [ref(own_b), ref(shared)], order=1),
            ]
        )
        ids = {
            name: card_ids(collection, note)[0]
            for name, note in {"a": own_a, "b": own_b, "shared": shared}.items()
        }

        switch_sessions(collection, pack, ["a"], on=False)
        assert suspended_ids(collection) == {ids["a"]}

        switch_sessions(collection, pack, ["b"], on=False)
        assert suspended_ids(collection) == set(ids.values()), (
            "nothing holds the shared card on now"
        )

        switch_sessions(collection, pack, ["a", "b"], on=True)
        assert suspended_ids(collection) == set()

    def test_a_week_of_lessons_is_one_step_to_undo(self, collection: Collection) -> None:
        notes = [add_basic(collection, f"q{index}", "A", "Deck") for index in range(3)]
        pack = pack_of([session(f"s{i}", 1, [ref(note)], order=i) for i, note in enumerate(notes)])
        _, changed = switch_sessions(collection, pack, ["s0", "s1", "s2"], on=False)
        assert changed == 3
        collection.undo()
        assert suspended_ids(collection) == set()

    def test_refuses_an_unknown_session_or_none(self, collection: Collection) -> None:
        pack = pack_of([session("a", 1, [])])
        with pytest.raises(CurriculumError):
            switch_sessions(collection, pack, ["nope"], on=False)
        with pytest.raises(CurriculumError):
            switch_sessions(collection, pack, [], on=False)


class TestSwitchOutside:
    def test_off_suspends_and_tags_and_on_undoes_both(self, collection: Collection) -> None:
        inside = add_basic(collection, "in", "A", "Deck")
        outside = add_basic(collection, "out", "A", "Deck")
        pack = pack_of([session("a", 1, [ref(inside)])], outside=[ref(outside)])

        _, changed = switch_outside(collection, pack, on=False)
        assert changed == 1
        assert suspended_ids(collection) == set(card_ids(collection, outside))
        assert collection.get_note(outside.id).has_tag(OUTSIDE_TAG)

        switch_outside(collection, pack, on=True)
        assert suspended_ids(collection) == set()
        assert not collection.get_note(outside.id).tags

    def test_refuses_a_pack_with_no_outside_list(self, collection: Collection) -> None:
        with pytest.raises(CurriculumError, match="outside"):
            switch_outside(collection, pack_of([session("a", 1, [])]), on=False)
