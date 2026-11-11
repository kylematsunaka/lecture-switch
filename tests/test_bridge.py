from __future__ import annotations

import json
from typing import Any

import pytest
from anki.collection import Collection

from helpers import add_basic, card_ids, deck_id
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
            (PREFIX + " " * 100_001, "over 100000"),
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
        assert data["total"] == 1
        assert set(data["cards"][0]) == {
            "cardId",
            "noteId",
            "deck",
            "question",
            "answer",
            "image",
            "state",
        }

    def test_search_cards_rejects_an_unknown_state(self, collection: Collection) -> None:
        with pytest.raises(BridgeError, match='"state"'):
            run_sync(collection, request("searchCards", state="mastered"))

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
        with pytest.raises(BridgeError, match="cardIds"):
            run_op(collection, request("setSuspended", cardIds=["1"], suspended=True))

    def test_a_sync_message_is_not_run_as_an_op(self, collection: Collection) -> None:
        with pytest.raises(BridgeError, match="not an op message"):
            run_op(collection, request("home"))


def test_every_message_type_has_exactly_one_kind() -> None:
    kinds = [bridge.SYNC_TYPES, bridge.OP_TYPES, bridge.ACTION_TYPES]
    assert sum(len(kind) for kind in kinds) == len(set().union(*kinds))
