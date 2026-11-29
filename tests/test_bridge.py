from __future__ import annotations

import base64
import json
from datetime import date
from pathlib import Path
from typing import Any

import pytest
from anki.collection import Collection
from anki.notes import Note

from helpers import add_basic, add_note, card_ids, deck_id
from lecture_switch import bridge
from lecture_switch.adding import AddError
from lecture_switch.bridge import (
    PREFIX,
    BridgeError,
    Request,
    bool_arg,
    failure,
    int_arg,
    optional_int_arg,
    parse_request,
    run_op,
    run_sync,
    str_arg,
)
from lecture_switch.curriculum import CurriculumError, resolve
from lecture_switch.decks import DeckError
from lecture_switch.grouping import GroupingError


def deck_id_or_create(collection: Collection, name: str) -> int:
    created = collection.decks.id(name)
    assert created is not None
    return int(created)


def message(body: Any) -> str:
    return PREFIX + json.dumps(body)


def request(message_type: str, **args: Any) -> Request:
    return Request(id=1, type=message_type, args=args)


class TestParseRequest:
    def test_reads_a_well_formed_message(self) -> None:
        parsed = parse_request(message({"id": 7, "type": "home", "args": {"x": 1}}))
        assert parsed == Request(id=7, type="home", args={"x": 1})

    def test_args_default_to_empty(self) -> None:
        assert parse_request(message({"id": 0, "type": "decks"})).args == {}

    @pytest.mark.parametrize(
        ("raw", "problem"),
        [
            ('other:{"id": 1}', "not a Lecture Switch message"),
            (PREFIX + "{nope", "not JSON"),
            (message([1, 2]), "JSON object"),
            (message({"id": "1", "type": "home"}), '"id"'),
            (message({"id": True, "type": "home"}), '"id"'),
            (message({"id": -1, "type": "home"}), '"id"'),
            (message({"id": 1, "type": "deleteEverything"}), "unknown message type"),
            (message({"id": 1, "type": "home", "args": []}), '"args"'),
            (message({"id": 1, "type": "home", "args": {"x": " " * 100_000}}), "over 100000"),
            (PREFIX + " " * (bridge.MAX_PICTURE_MESSAGE_CHARS + 1), "over"),
        ],
    )
    def test_refuses_what_breaks_the_protocol(self, raw: str, problem: str) -> None:
        with pytest.raises(BridgeError, match=problem):
            parse_request(raw)


class TestArguments:
    def test_int_arg_bounds_and_defaults(self) -> None:
        assert int_arg({"n": 5}, "n", minimum=1, maximum=10) == 5
        assert int_arg({}, "n", minimum=1, default=3) == 3
        for bad in ({"n": 0}, {"n": 11}, {"n": True}, {"n": 2.5}, {}):
            with pytest.raises(BridgeError, match='"n"'):
                int_arg(bad, "n", minimum=1, maximum=10)

    def test_optional_int_arg_allows_null(self) -> None:
        assert optional_int_arg({"deckId": None}, "deckId", minimum=1) is None
        assert optional_int_arg({}, "deckId", minimum=1) is None
        assert optional_int_arg({"deckId": 4}, "deckId", minimum=1) == 4

    def test_str_and_bool_args(self) -> None:
        assert str_arg({"s": "ok"}, "s", max_chars=5) == "ok"
        assert bool_arg({"b": False}, "b") is False
        with pytest.raises(BridgeError):
            str_arg({"s": "too long"}, "s", max_chars=5)
        with pytest.raises(BridgeError):
            bool_arg({"b": "yes"}, "b")


def test_failure_keeps_an_add_error_code_for_the_screen() -> None:
    assert failure(AddError("duplicate", "exists")) == {
        "ok": False,
        "code": "duplicate",
        "error": "exists",
    }
    assert failure(BridgeError("bad"))["code"] == "BridgeError"


class TestSyncMessages:
    def test_home_reports_decks_and_the_due_total(self, collection: Collection) -> None:
        add_basic(collection, "q", "a", "Anatomy")
        data = run_sync(collection, request("home"))
        assert data["dueTotal"] == 1
        assert data["decks"][0] | {"id": 0} == {
            "id": 0,
            "name": "Anatomy",
            "new": 1,
            "learning": 0,
            "review": 0,
            "due": 1,
            "subdecks": 0,
        }
        assert data["suggestedDeckId"] == deck_id(collection, "Anatomy")

    def test_decks_lists_every_deck_that_can_hold_cards(self, collection: Collection) -> None:
        add_basic(collection, "q", "a", "Anatomy::Upper limb")
        data = run_sync(collection, request("decks"))
        assert [d["name"] for d in data["decks"]] == ["Anatomy", "Anatomy::Upper limb"]
        assert data["currentDeckId"] in {d["id"] for d in data["decks"]}

    def test_search_cards_wire_format(self, collection: Collection) -> None:
        add_basic(collection, "Brachial plexus", "C5-T1", "Anatomy")
        data = run_sync(collection, request("searchCards", text="plexus", state="all"))
        assert (data["totalGroups"], data["totalCards"], data["complete"]) == (1, 1, True)
        assert set(data["groups"][0]) == {
            "key",
            "noteIds",
            "cardIds",
            "deck",
            "kind",
            "question",
            "answer",
            "image",
            "copies",
            "occlusion",
            "tags",
            "nextIn",
            "interval",
            "lapses",
            "reviews",
            "states",
            "due",
        }
        group = data["groups"][0]
        assert group["states"] == {"new": 1}
        # A new card isn't scheduled and has no history yet.
        assert (group["nextIn"], group["interval"], group["lapses"], group["reviews"]) == (
            None,
            0,
            0,
            0,
        )

    @pytest.mark.parametrize(("arg", "value"), [("state", "mastered"), ("kind", "video")])
    def test_search_cards_rejects_an_unknown_filter(
        self, collection: Collection, arg: str, value: str
    ) -> None:
        with pytest.raises(BridgeError, match=f'"{arg}"'):
            run_sync(collection, request("searchCards", **{arg: value}))

    def test_deck_tree_wire_format(self, collection: Collection) -> None:
        add_basic(collection, "q", "a", "Anatomy::Back")
        decks = run_sync(collection, request("deckTree"))["decks"]
        assert [deck["name"] for deck in decks] == ["Anatomy", "Anatomy::Back"]
        assert decks[1]["parentId"] == decks[0]["id"]
        assert set(decks[0]) == {
            "id",
            "name",
            "parentId",
            "filtered",
            "new",
            "learning",
            "review",
            "due",
            "ownCards",
            "ownActive",
            "cards",
            "active",
        }

    def test_pace_round_trip(self, collection: Collection) -> None:
        add_basic(collection, "q", "a", "Anatomy")
        anatomy = deck_id(collection, "Anatomy")
        saved = run_sync(
            collection,
            request("savePace", deckId=anatomy, newPerDay=40, reviewsPerDay=400, retention=None),
        )
        assert saved["newPerDay"] == 40
        assert run_sync(collection, request("readPace", deckId=anatomy))["reviewsPerDay"] == 400

    def test_save_pace_rejects_a_retention_that_is_not_a_number(
        self, collection: Collection
    ) -> None:
        add_basic(collection, "q", "a", "Anatomy")
        args = {"deckId": deck_id(collection, "Anatomy"), "newPerDay": 1, "reviewsPerDay": 1}
        with pytest.raises(BridgeError, match='"retention"'):
            run_sync(collection, Request(id=1, type="savePace", args=args | {"retention": "90%"}))

    def test_an_op_is_not_run_as_sync(self, collection: Collection) -> None:
        with pytest.raises(BridgeError, match="not a sync message"):
            run_sync(collection, request("addCard"))


class TestOpMessages:
    def test_add_card_reports_the_note_and_deck(self, collection: Collection) -> None:
        anatomy = collection.decks.id("Anatomy")
        assert anatomy is not None
        _, data = run_op(
            collection,
            request("addCard", kind="basic", deckId=int(anatomy), front="q", tags="msk  w1"),
        )
        assert data["deckName"] == "Anatomy"
        assert collection.get_note(data["noteId"]).tags == ["msk", "w1"]

    def test_set_suspended_checks_the_ids(self, collection: Collection) -> None:
        note = add_basic(collection, "q", "a", "Anatomy")
        ids = card_ids(collection, note)
        _, data = run_op(collection, request("setSuspended", cardIds=ids, suspended=True))
        assert data["suspended"] is True
        assert data["states"] == {str(ids[0]): "suspended"}
        _, data = run_op(collection, request("setSuspended", cardIds=ids, suspended=False))
        assert data["states"] == {str(ids[0]): "new"}
        for bad in (["1"], [], [0]):
            with pytest.raises(BridgeError, match="cardIds"):
                run_op(collection, request("setSuspended", cardIds=bad, suspended=True))

    def test_switch_deck_reports_what_changed(self, collection: Collection) -> None:
        add_basic(collection, "q", "a", "Anatomy::Back")
        back = deck_id(collection, "Anatomy::Back")
        _, data = run_op(collection, request("switchDeck", deckId=back, on=False))
        assert data == {"deckId": back, "on": False, "changed": 1, "undo": "Turn off Back"}
        with pytest.raises(DeckError, match="no deck"):
            run_op(collection, request("switchDeck", deckId=999_999, on=True))

    def test_add_card_with_a_picture(self, collection: Collection) -> None:
        anatomy = deck_id_or_create(collection, "Anatomy")
        png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16
        picture = {"data": base64.b64encode(png).decode(), "mime": "image/png", "caption": "A"}
        _, data = run_op(
            collection,
            request("addCard", kind="basic", deckId=anatomy, front="Name A", picture=picture),
        )
        assert "<img" in collection.get_note(data["noteId"]).fields[0]

    @pytest.mark.parametrize(
        ("picture", "problem"),
        [
            ("png", '"picture" must be an object'),
            ({"data": "not base64!", "mime": "image/png"}, "not base64"),
            ({"data": "", "mime": 3}, '"mime"'),
        ],
    )
    def test_add_card_refuses_a_malformed_picture(
        self, collection: Collection, picture: object, problem: str
    ) -> None:
        anatomy = deck_id_or_create(collection, "Anatomy")
        with pytest.raises(BridgeError, match=problem):
            run_op(
                collection,
                request("addCard", kind="basic", deckId=anatomy, front="q", picture=picture),
            )

    def test_a_sync_message_is_not_run_as_an_op(self, collection: Collection) -> None:
        with pytest.raises(BridgeError, match="not an op message"):
            run_op(collection, request("home"))


def pack_file(folder: Path, sessions: list[dict[str, Any]], outside: list[dict[str, Any]]) -> Path:
    path = folder / "download.json"
    path.write_text(
        json.dumps(
            {
                "format": "curriculum-pack",
                "version": 1,
                "module": {
                    "key": "m",
                    "name": "Module M",
                    "start": "2026-10-26",
                    "end": "2026-12-11",
                },
                "weeks": [{"week": 1, "title": "Skin", "start": "2026-10-26"}],
                "sessions": sessions,
                "outside": outside,
            }
        ),
        encoding="utf-8",
    )
    return path


def lab(session_id: str, guids: list[str]) -> dict[str, Any]:
    return {
        "id": session_id,
        "week": 1,
        "session": 1,
        "order": 0,
        "title": f"Lab {session_id}",
        "kind": "lab",
        "available": "2026-10-27",
        "notes": [{"guid": guid} for guid in guids],
    }


class TestTagMessages:
    def test_tree_switch_and_edit(self, collection: Collection) -> None:
        note = add_basic(collection, "trapezius", "back", "Deck")
        _, edited = run_op(
            collection, request("editTags", noteIds=[note.id], add=["Anatomy::Back"], remove=[])
        )
        assert edited == {"tags": ["Anatomy::Back"], "undo": "Change tags"}

        tree = run_sync(collection, request("tagTree"))
        assert tree["tags"] == [
            {"name": "Anatomy", "notes": 1, "cards": 1, "active": 1},
            {"name": "Anatomy::Back", "notes": 1, "cards": 1, "active": 1},
        ]

        _, switched = run_op(collection, request("switchTag", tag="Anatomy", on=False))
        assert switched == {"tag": "Anatomy", "on": False, "changed": 1, "undo": "Turn off Anatomy"}
        found = run_sync(collection, request("searchCards", tag="Anatomy", state="suspended"))
        assert found["totalGroups"] == 1

    @pytest.mark.parametrize(
        "args",
        [
            {"noteIds": [], "add": ["A"]},
            {"noteIds": [1], "add": "A"},
            {"noteIds": [1], "add": ["x" * 101]},
            {"noteIds": [1], "add": [""]},
        ],
    )
    def test_edit_tags_checks_its_arguments(
        self, collection: Collection, args: dict[str, Any]
    ) -> None:
        with pytest.raises(BridgeError):
            run_op(collection, request("editTags", **args))


class TestDetailAndCleanUp:
    def test_group_detail_wire_format(self, collection: Collection) -> None:
        note = add_basic(collection, "Nerve to deltoid?", "Axillary", "Deck")
        detail = run_sync(collection, request("groupDetail", noteIds=[note.id]))
        (card,) = card_ids(collection, note)
        assert detail == {
            "noteType": "Basic",
            "shape": "front-back",
            "fields": [
                {"name": "Front", "text": "Nerve to deltoid?"},
                {"name": "Back", "text": "Axillary"},
            ],
            "cards": [
                {"id": card, "noteId": note.id, "label": "Axillary", "state": "new", "due": False}
            ],
            "totalCards": 1,
            "tags": [],
            "decks": ["Deck"],
        }

    def test_check_up_then_clean_up_then_restore(self, collection: Collection) -> None:
        add_basic(collection, "Q", "A", "Deck")
        copy = add_basic(collection, "Q", "A", "Deck")
        (extra,) = card_ids(collection, copy)

        before = run_sync(collection, request("checkUp"))
        assert before == {
            "reasons": [{"reason": "extra-copy", "cards": 1, "on": 1}],
            "cards": 1,
            "on": 1,
            "mediaIncomplete": False,
        }
        _, cleaned = run_op(collection, request("cleanUp"))
        assert cleaned == {
            "suspended": 1,
            "byReason": {"extra-copy": 1},
            "undo": "Clean up cards",
        }
        assert run_sync(collection, request("checkUp"))["on"] == 0

        scoped = run_sync(
            collection, request("searchCards", scope={"kind": "problems", "reason": "extra-copy"})
        )
        assert [group["cardIds"] for group in scoped["groups"]] == [[extra]]

        _, restored = run_op(collection, request("restoreCards", cardIds=[extra]))
        assert restored == {"restored": 1, "undo": "Turn cards back on"}

    @pytest.mark.parametrize(
        "scope",
        [
            "problems",
            {"kind": "nope"},
            {"kind": "problems", "reason": "made-up"},
            {"kind": "outside"},
        ],
    )
    def test_search_refuses_a_malformed_scope(self, collection: Collection, scope: object) -> None:
        with pytest.raises(BridgeError):
            run_sync(collection, request("searchCards", scope=scope))


class TestActOnSearch:
    def test_changes_everything_the_search_finds(self, collection: Collection) -> None:
        for index in range(3):
            add_basic(collection, f"brachial plexus {index}", "back", "Deck")
        other = add_basic(collection, "femur", "back", "Deck")

        _, off = run_op(collection, request("actOnSearch", text="brachial", action="suspend"))
        assert off == {"groups": 3, "cards": 3, "changed": 3, "undo": "Turn off 3 search results"}
        assert card_ids(collection, other)[0] not in collection.find_cards("is:suspended")

        _, tagged = run_op(
            collection, request("actOnSearch", text="brachial", action="addTag", tagName="Week 2")
        )
        assert tagged["changed"] == 3
        assert len(collection.find_notes("tag:Week_2")) == 3

        _, on = run_op(collection, request("actOnSearch", text="brachial", action="unsuspend"))
        assert on["changed"] == 3

    def test_refuses_an_unknown_action_or_an_empty_search(self, collection: Collection) -> None:
        add_basic(collection, "femur", "back", "Deck")
        with pytest.raises(BridgeError, match="action"):
            run_op(collection, request("actOnSearch", text="femur", action="delete"))
        with pytest.raises(BridgeError, match="no cards match"):
            run_op(collection, request("actOnSearch", text="nothing here", action="suspend"))


class TestPackMessages:
    def test_install_list_switch_and_remove(self, collection: Collection, tmp_path: Path) -> None:
        inside = add_basic(collection, "in the lab", "A", "Deck")
        outside = add_basic(collection, "not named", "A", "Deck")
        bridge.configure(tmp_path / "packs")
        source = pack_file(tmp_path, [lab("lab-1", [inside.guid])], [{"guid": outside.guid}])

        installed = bridge.install_pack(collection, source)
        assert installed["key"] == "m"
        assert installed["sessions"][0] == {
            "id": "lab-1",
            "week": 1,
            "order": 0,
            "title": "Lab lab-1",
            "kind": "lab",
            "available": "2026-10-27",
            "taught": True,
            "cards": 1,
            "active": 1,
            "due": 0,
        }
        assert installed["outside"] == {"cards": 1, "active": 1, "due": 0}
        assert (installed["listedNotes"], installed["foundNotes"]) == (2, 2)

        listed = run_sync(collection, request("curriculum"))
        assert [pack["key"] for pack in listed["packs"]] == ["m"]

        scope = {"kind": "sessions", "pack": "m", "sessionIds": ["lab-1"]}
        found = run_sync(collection, request("searchCards", scope=scope))
        assert [group["question"] for group in found["groups"]] == ["in the lab"]

        _, switched = run_op(
            collection, request("switchSessions", pack="m", sessionIds=["lab-1"], on=False)
        )
        assert switched == {"on": False, "changed": 1, "undo": "Turn off Lab lab-1"}
        _, hidden = run_op(collection, request("switchOutside", pack="m", on=False))
        assert hidden == {
            "on": False,
            "changed": 1,
            "undo": "Turn off cards not in the objectives",
        }
        scoped = run_sync(
            collection, request("searchCards", scope={"kind": "outside", "pack": "m"})
        )
        assert [group["question"] for group in scoped["groups"]] == ["not named"]

        assert run_sync(collection, request("removePack", key="m")) == {}
        assert run_sync(collection, request("curriculum")) == {"packs": []}
        with pytest.raises(CurriculumError):
            run_op(collection, request("switchOutside", pack="m", on=True))

    def test_taught_follows_the_day(self, collection: Collection, tmp_path: Path) -> None:
        note = add_basic(collection, "in the lab", "A", "Deck")
        bridge.configure(tmp_path / "packs")
        bridge.install_pack(collection, pack_file(tmp_path, [lab("lab-1", [note.guid])], []))
        resolved = resolve(collection, bridge.pack_store().get("m"))
        early = bridge.pack_message(resolved, today=date(2026, 10, 26))
        assert early["sessions"][0]["taught"] is False


class TestRevertMessages:
    def test_revert_takes_back_lessons_through_the_pack_then_deletes_it(
        self, collection: Collection, tmp_path: Path
    ) -> None:
        inside = add_basic(collection, "in the lab", "A", "Deck")
        outside = add_basic(collection, "not named", "A", "Deck")
        bridge.configure(tmp_path / "packs")
        bridge.install_pack(
            collection,
            pack_file(tmp_path, [lab("lab-1", [inside.guid])], [{"guid": outside.guid}]),
        )
        run_op(collection, request("switchSessions", pack="m", sessionIds=["lab-1"], on=False))
        run_op(collection, request("switchOutside", pack="m", on=False))
        # As if turned off before the ledger existed: only the pack can say which cards.
        collection.remove_config("lectureSwitchSuspended")

        preview = run_sync(collection, request("revertPreview"))
        assert preview == {"cards": 2, "notes": 1, "presets": 0, "records": 1, "packs": 1}

        _, done = run_op(collection, request("revertAll"))

        assert done == {
            "cards": 2,
            "notes": 1,
            "presets": 0,
            "records": 1,
            "packs": 1,
            "undo": None,
        }
        assert collection.find_cards("is:suspended") == []
        assert run_sync(collection, request("curriculum")) == {"packs": []}
        assert list((tmp_path / "packs").glob("*.json")) == []


def test_a_reviewed_card_says_when_it_comes_up_and_how_it_has_gone(
    collection: Collection,
) -> None:
    note = add_basic(collection, "Brachial plexus", "C5-T1", "Anatomy")
    collection.sched.set_due_date(card_ids(collection, note), "4")
    note.tags = ["Week_1", "Upper_limb"]
    collection.update_note(note)
    group = run_sync(collection, request("searchCards", text="plexus"))["groups"][0]
    assert group["nextIn"] == 4
    assert group["interval"] >= 1
    assert group["tags"] == ["Upper_limb", "Week_1"]


def test_every_message_type_has_exactly_one_kind() -> None:
    kinds = [bridge.SYNC_TYPES, bridge.OP_TYPES, bridge.ACTION_TYPES, bridge.APP_TYPES]
    assert sum(len(kind) for kind in kinds) == len(set().union(*kinds))


class TestGroupingMessages:
    def tagged(self, collection: Collection, front: str, tag: str) -> Note:
        note = add_basic(collection, front, "back", "Deck")
        note.tags = [tag]
        collection.update_note(note)
        return note

    def test_choices_folders_scope_and_switch(self, collection: Collection) -> None:
        # The fronts share no words within a tag, so only the tags file these cards.
        for system in ("cardio", "renal", "neuro"):
            for word in ("one", "two", "three", "four"):
                self.tagged(collection, word, f"System::{system}")
        deck = deck_id_or_create(collection, "Deck")

        found = run_sync(collection, request("groupings", deckId=deck))
        assert (found["deckId"], found["cards"], found["auto"]) == (deck, 12, "tag:system")
        assert found["choices"][0] == {
            "id": "tag:system",
            "kind": "tag",
            "name": "System",
            "folders": 3,
            "covered": 12,
            "total": 12,
            "score": 1.0,
            "fits": True,
            "same": [],
        }
        assert found["choices"][-1]["id"] == "none"

        folders = run_sync(collection, request("groupFolders", deckId=deck, grouping="tag:system"))
        assert folders == {
            "folders": [
                {"path": [name], "cards": 4, "active": 4, "folders": 0}
                for name in ("cardio", "neuro", "renal")
            ]
        }

        scope = {"kind": "group", "deckId": deck, "grouping": "tag:system", "path": ["renal"]}
        listed = run_sync(collection, request("searchCards", scope=scope))
        assert sorted(group["question"] for group in listed["groups"]) == [
            "four",
            "one",
            "three",
            "two",
        ]
        assert listed["totalCards"] == 4

        _, switched = run_op(
            collection,
            request("switchFolder", deckId=deck, grouping="tag:system", path=["renal"], on=False),
        )
        assert switched == {"on": False, "changed": 4, "undo": "Turn off renal"}
        after = run_sync(collection, request("groupFolders", deckId=deck, grouping="tag:system"))
        assert [each["active"] for each in after["folders"]] == [4, 4, 0]

    def test_weeks_are_offered_only_when_asked_for(
        self, collection: Collection, tmp_path: Path
    ) -> None:
        notes = [add_basic(collection, f"front {number}", "A", "Deck") for number in range(6)]
        bridge.configure(tmp_path / "packs")
        bridge.install_pack(
            collection,
            pack_file(
                tmp_path,
                [lab("lab-1", [note.guid for note in notes[:3]])],
                [{"guid": note.guid} for note in notes[3:]],
            ),
        )
        deck = deck_id_or_create(collection, "Deck")

        without = run_sync(collection, request("groupings", deckId=deck))
        with_weeks = run_sync(collection, request("groupings", deckId=deck, weeks=True))

        assert "week" not in [choice["kind"] for choice in without["choices"]]
        assert with_weeks["choices"][0]["kind"] == "week"
        folders = run_sync(collection, request("groupFolders", deckId=deck, grouping="week"))
        assert [each["path"] for each in folders["folders"]] == [
            ["Week 1"],
            ["Not in the objectives"],
        ]
        inside = run_sync(
            collection, request("groupFolders", deckId=deck, grouping="week", path=["Week 1"])
        )
        assert inside["folders"] == [
            {"path": ["Week 1", "Lab lab-1"], "cards": 3, "active": 3, "folders": 0}
        ]

    @pytest.mark.parametrize(
        "args",
        [
            {"deckId": 0, "grouping": "added"},
            {"deckId": 987654321, "grouping": "added"},
            {"grouping": "added"},
            {"deckId": 1, "grouping": "sideways"},
            {"deckId": 1, "grouping": "added", "path": "Back"},
            {"deckId": 1, "grouping": "x" * 301},
        ],
    )
    def test_refuses_a_malformed_folder_request(
        self, collection: Collection, args: dict[str, Any]
    ) -> None:
        with pytest.raises((BridgeError, GroupingError)):
            run_sync(collection, request("groupFolders", **args))
        with pytest.raises((BridgeError, GroupingError)):
            run_sync(collection, request("searchCards", scope={"kind": "group", **args}))

    def test_a_folder_switch_names_a_folder(self, collection: Collection) -> None:
        add_basic(collection, "front", "back", "Deck")
        deck = deck_id_or_create(collection, "Deck")
        with pytest.raises(GroupingError, match="name a folder"):
            run_op(
                collection,
                request("switchFolder", deckId=deck, grouping="added", path=[], on=False),
            )


class TestCardActionMessages:
    def test_count_delete_and_undo(self, collection: Collection) -> None:
        both = add_note(
            collection, "Basic (and reversed card)", "Deck", {"Front": "one", "Back": "two"}
        )
        kept = add_basic(collection, "kept", "back", "Deck")
        ids = [both.id, 987654321]

        assert run_sync(collection, request("noteCounts", noteIds=ids)) == {"notes": 1, "cards": 2}

        _, deleted = run_op(collection, request("deleteNotes", noteIds=ids))
        assert deleted == {"notes": 1, "cards": 2, "undo": "Delete 1 note"}
        assert collection.find_notes("") == [kept.id]

        _, undone = run_op(collection, request("undoChange", label="Delete 1 note"))
        assert undone == {"undo": None}
        assert sorted(collection.find_notes("")) == sorted([both.id, kept.id])

    def test_move_reports_the_deck(self, collection: Collection) -> None:
        note = add_basic(collection, "front", "back", "Deck")
        target = deck_id_or_create(collection, "Anatomy::Back")
        _, moved = run_op(
            collection,
            request(
                "moveCards",
                cardIds=[int(card) for card in card_ids(collection, note)],
                deckId=target,
            ),
        )
        assert moved == {"moved": 1, "deckName": "Anatomy::Back", "undo": "Move cards to Back"}

    def test_note_tags_counts_each_tag(self, collection: Collection) -> None:
        first = add_basic(collection, "one", "back", "Deck")
        second = add_basic(collection, "two", "back", "Deck")
        run_op(collection, request("editTags", noteIds=[first.id, second.id], add=["Shared"]))
        run_op(collection, request("editTags", noteIds=[first.id], add=["Only_one"]))

        found = run_sync(collection, request("noteTags", noteIds=[first.id, second.id]))

        assert found == {
            "notes": 2,
            "tags": [{"name": "Only_one", "notes": 1}, {"name": "Shared", "notes": 2}],
        }

    @pytest.mark.parametrize(
        ("message", "args"),
        [
            ("deleteNotes", {"noteIds": []}),
            ("deleteNotes", {"noteIds": list(range(1, 1002))}),
            ("moveCards", {"cardIds": [1], "deckId": 0}),
            ("moveCards", {"cardIds": [], "deckId": 1}),
            ("undoChange", {"label": "x" * 201}),
        ],
    )
    def test_refuses_malformed_requests(
        self, collection: Collection, message: str, args: dict[str, Any]
    ) -> None:
        with pytest.raises(BridgeError):
            run_op(collection, request(message, **args))


class TestUndoNames:
    def test_a_change_that_makes_no_step_offers_no_undo(self, collection: Collection) -> None:
        note = add_basic(collection, "front", "back", "Deck")
        run_op(collection, request("editTags", noteIds=[note.id], add=["Kept"], remove=[]))
        # Turning on cards that are already on makes no step; Anki still names the tag edit.
        _, data = run_op(
            collection, request("setSuspended", cardIds=card_ids(collection, note), suspended=False)
        )
        assert data["undo"] is None

    def test_every_change_that_makes_a_step_names_it(self, collection: Collection) -> None:
        assert bridge.STEP_TYPES <= bridge.OP_TYPES
        assert {"setSuspended", "addCard", "undoChange"}.isdisjoint(bridge.STEP_TYPES)

    def test_the_name_given_undoes_that_change_and_nothing_older(
        self, collection: Collection
    ) -> None:
        note = add_basic(collection, "front", "back", "Anatomy::Back")
        run_op(collection, request("editTags", noteIds=[note.id], add=["Kept"], remove=[]))
        back = deck_id(collection, "Anatomy::Back")
        _, off = run_op(collection, request("switchDeck", deckId=back, on=False))
        run_op(collection, request("undoChange", label=off["undo"]))
        assert collection.find_cards("is:suspended") == []
        assert collection.get_note(note.id).tags == ["Kept"]


class TestOnlyThis:
    def lessons(self, collection: Collection) -> dict[str, Any]:
        notes = {
            name: add_basic(collection, name, "back", f"Anatomy::MSK::{name}")
            for name in ("Back", "Shoulder", "Arm")
        }
        notes["Other deck"] = add_basic(collection, "other", "back", "Korean")
        return notes

    def test_a_deck_turns_on_alone_within_its_course(self, collection: Collection) -> None:
        notes = self.lessons(collection)
        parked = add_basic(collection, "parked", "back", "Anatomy::MSK::Shoulder")
        collection.sched.suspend_cards(card_ids(collection, parked))
        collection.sched.suspend_cards(card_ids(collection, notes["Back"]))
        back = deck_id(collection, "Anatomy::MSK::Back")

        _, data = run_op(collection, request("onlyThis", kind="deck", deckId=back))

        assert data == {"off": 2, "on": 1, "undo": "Turn on only Back"}
        suspended = set(collection.find_cards("is:suspended"))
        assert set(card_ids(collection, notes["Back"])).isdisjoint(suspended)
        assert set(card_ids(collection, notes["Shoulder"])) <= suspended
        # Another course is left alone.
        assert set(card_ids(collection, notes["Other deck"])).isdisjoint(suspended)

        # Turning the course back on brings everything back except the parked card.
        run_op(collection, request("switchDeck", deckId=deck_id(collection, "Anatomy"), on=True))
        assert set(collection.find_cards("is:suspended")) == set(card_ids(collection, parked))

    def test_one_step_undoes_it(self, collection: Collection) -> None:
        self.lessons(collection)
        back = deck_id(collection, "Anatomy::MSK::Back")
        _, data = run_op(collection, request("onlyThis", kind="deck", deckId=back))
        run_op(collection, request("undoChange", label=data["undo"]))
        assert collection.find_cards("is:suspended") == []

    def test_a_folder_of_a_grouping_turns_on_alone(self, collection: Collection) -> None:
        tagged: dict[str, list[int]] = {}
        for system in ("cardio", "renal", "neuro"):
            for word in ("one", "two", "three", "four"):
                note = add_basic(collection, f"{system} {word}", "back", "Deck")
                note.tags = [f"System::{system}"]
                collection.update_note(note)
                tagged.setdefault(system, []).extend(
                    int(card) for card in card_ids(collection, note)
                )
        deck = deck_id_or_create(collection, "Deck")

        _, data = run_op(
            collection,
            request("onlyThis", kind="folder", deckId=deck, grouping="tag:system", path=["renal"]),
        )

        assert data == {"off": 8, "on": 0, "undo": "Turn on only renal"}
        assert set(collection.find_cards("is:suspended")) == set(tagged["cardio"] + tagged["neuro"])

    def test_a_whole_deck_is_refused(self, collection: Collection) -> None:
        self.lessons(collection)
        with pytest.raises(DeckError, match="whole deck"):
            run_op(
                collection,
                request("onlyThis", kind="deck", deckId=deck_id(collection, "Anatomy")),
            )
        with pytest.raises(BridgeError, match="deck or folder"):
            run_op(collection, request("onlyThis", kind="tag", deckId=1))


class TestNewFilters:
    def test_missed_and_flagged(self, collection: Collection) -> None:
        missed = add_basic(collection, "missed", "back", "Deck")
        flagged = add_basic(collection, "flagged", "back", "Deck")
        add_basic(collection, "plain", "back", "Deck")
        card = missed.cards()[0]
        card.lapses = 2
        collection.update_card(card)
        collection.set_user_flag_for_cards(1, card_ids(collection, flagged))

        found = {
            state: [
                group["question"]
                for group in run_sync(collection, request("searchCards", state=state))["groups"]
            ]
            for state in ("missed", "flagged")
        }

        assert found == {"missed": ["missed"], "flagged": ["flagged"]}
