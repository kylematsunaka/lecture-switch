from __future__ import annotations

import copy
import json
from collections.abc import Callable
from datetime import date
from pathlib import Path
from typing import Any

import pytest

from lecture_switch import pack
from lecture_switch.pack import MAX_PROBLEMS, NoteRef, PackError, load_pack, parse_pack

PRIVATE_PACKS = Path(__file__).resolve().parent.parent / "fixtures" / "private" / "packs"


def valid_pack() -> dict[str, Any]:
    """A small, complete pack. Each test gets its own copy to mutate."""
    return copy.deepcopy(
        {
            "format": "curriculum-pack",
            "version": 1,
            "module": {"key": "x", "name": "Module X", "start": "2026-10-26", "end": "2026-12-11"},
            "weeks": [
                {"week": 1, "title": "Skin", "start": "2026-10-26"},
                {"week": 2, "title": "Nerve", "start": "2026-11-02"},
            ],
            "sessions": [
                {
                    "id": "ses.x.w1.s01",
                    "week": 1,
                    "session": 1,
                    "order": 3,
                    "title": "Skin infections",
                    "kind": "lecture",
                    "available": "2026-10-26",
                    "notes": [{"guid": "AbC123+/xy"}, {"guid": "Shared#1"}],
                },
                {
                    "id": "ses.x.w2.s01",
                    "week": 2,
                    "session": 1,
                    "order": 0,
                    "title": "Synapse",
                    "kind": "lecture",
                    "available": "2026-11-02",
                    "notes": [{"guid": "Shared#1"}],
                },
            ],
        }
    )


def session(raw: dict[str, Any], index: int = 0) -> dict[str, Any]:
    result: dict[str, Any] = raw["sessions"][index]
    return result


class TestValidPacks:
    def test_parses_every_field(self) -> None:
        parsed = parse_pack(valid_pack())
        assert parsed.version == 1
        assert parsed.module.key == "x"
        assert parsed.module.starts == date(2026, 10, 26)
        assert [week.number for week in parsed.weeks] == [1, 2]
        first = parsed.sessions[0]
        assert first.id == "ses.x.w1.s01"
        assert first.order == 3
        assert first.available == date(2026, 10, 26)
        assert first.notes == (NoteRef("AbC123+/xy"), NoteRef("Shared#1"))

    def test_a_note_may_belong_to_two_sessions(self) -> None:
        parsed = parse_pack(valid_pack())
        assert NoteRef("Shared#1") in parsed.sessions[0].notes
        assert NoteRef("Shared#1") in parsed.sessions[1].notes

    def test_an_unmapped_session_has_no_notes(self) -> None:
        raw = valid_pack()
        session(raw)["notes"] = []
        assert parse_pack(raw).sessions[0].notes == ()

    def test_unknown_fields_are_ignored(self) -> None:
        raw = valid_pack()
        raw["generator"] = "smooth-brain"
        session(raw)["notes"][0]["fingerprint"] = "later"
        assert parse_pack(raw).sessions[0].notes[0] == NoteRef("AbC123+/xy")

    def test_a_note_can_be_narrowed_to_some_of_its_cards(self) -> None:
        raw = valid_pack()
        session(raw)["notes"][0]["cards"] = [3, 0]
        assert parse_pack(raw).sessions[0].notes[0] == NoteRef("AbC123+/xy", cards=(0, 3))

    def test_outside_lists_checked_cards_no_session_names(self) -> None:
        raw = valid_pack()
        raw["outside"] = [{"guid": "Other#9", "cards": [2]}, {"guid": "Whole#1"}]
        assert parse_pack(raw).outside == (NoteRef("Other#9", cards=(2,)), NoteRef("Whole#1"))
        assert parse_pack(valid_pack()).outside == ()

    def test_session_and_week_boundaries_on_the_module_dates_are_inside(self) -> None:
        raw = valid_pack()
        session(raw)["available"] = "2026-12-11"
        assert parse_pack(raw).sessions[0].available == date(2026, 12, 11)


Mutation = Callable[[dict[str, Any]], None]


def set_path(*path: str | int, value: Any) -> Mutation:
    def mutate(raw: dict[str, Any]) -> None:
        target: Any = raw
        for step in path[:-1]:
            target = target[step]
        target[path[-1]] = value

    return mutate


def delete_path(*path: str | int) -> Mutation:
    def mutate(raw: dict[str, Any]) -> None:
        target: Any = raw
        for step in path[:-1]:
            target = target[step]
        del target[path[-1]]

    return mutate


def append_session_copy(raw: dict[str, Any]) -> None:
    raw["sessions"].append(copy.deepcopy(raw["sessions"][0]))


def append_week_copy(raw: dict[str, Any]) -> None:
    raw["weeks"].append(copy.deepcopy(raw["weeks"][0]))


def repeat_first_guid(raw: dict[str, Any]) -> None:
    notes = raw["sessions"][0]["notes"]
    notes.append(dict(notes[0]))


INVALID = [
    ("wrong format", set_path("format", value="anki-deck"), '"format" must be'),
    ("newer version", set_path("version", value=2), "Update the add-on"),
    ("version zero", set_path("version", value=0), "not supported"),
    ("version as text", set_path("version", value="1"), '"version" must be an integer'),
    ("version as bool", set_path("version", value=True), '"version" must be an integer'),
    ("no module", delete_path("module"), '"module" must be an object'),
    ("module key blank", set_path("module", "key", value="  "), '"key" must be non-empty'),
    ("module ends first", set_path("module", "end", value="2026-10-01"), "before it starts"),
    ("month 13", set_path("module", "start", value="2026-13-01"), "not a real date"),
    ("february 30", set_path("module", "end", value="2026-02-30"), "not a real date"),
    ("compact date", set_path("module", "start", value="20261026"), "YYYY-MM-DD"),
    ("weeks empty", set_path("weeks", value=[]), '"weeks" must be a non-empty list'),
    ("week repeated", append_week_copy, "listed twice"),
    ("week zero", set_path("weeks", 0, "week", value=0), "integer >= 1"),
    ("week outside", set_path("weeks", 1, "start", value="2027-01-04"), "outside the module"),
    ("sessions empty", set_path("sessions", value=[]), '"sessions" must be a non-empty list'),
    ("session repeated", append_session_copy, 'id "ses.x.w1.s01" is listed twice'),
    ("unlisted week", set_path("sessions", 0, "week", value=9), "not listed in"),
    ("negative order", set_path("sessions", 0, "order", value=-1), "integer >= 0"),
    ("session as bool", set_path("sessions", 0, "session", value=True), "integer >= 1"),
    ("blank title", set_path("sessions", 0, "title", value=""), '"title" must be non-empty'),
    ("too early", set_path("sessions", 0, "available", value="2026-10-25"), "outside"),
    ("notes missing", delete_path("sessions", 0, "notes"), '"notes" must be a list'),
    ("note not object", set_path("sessions", 0, "notes", value=["AbC"]), "must be an object"),
    ("guid spaced", set_path("sessions", 0, "notes", 0, "guid", value="a b"), "Anki GUID"),
    ("guid control", set_path("sessions", 0, "notes", 0, "guid", value="a\x1fb"), "Anki GUID"),
    ("guid long", set_path("sessions", 0, "notes", 0, "guid", value="g" * 65), "Anki GUID"),
    ("guid empty", set_path("sessions", 0, "notes", 0, "guid", value=""), "Anki GUID"),
    ("guid repeated", repeat_first_guid, "listed twice in this session"),
    ("cards empty", set_path("sessions", 0, "notes", 0, "cards", value=[]), '"cards" must list'),
    ("cards repeated", set_path("sessions", 0, "notes", 0, "cards", value=[1, 1]), '"cards"'),
    ("cards negative", set_path("sessions", 0, "notes", 0, "cards", value=[-1]), '"cards"'),
    ("cards too high", set_path("sessions", 0, "notes", 0, "cards", value=[500]), '"cards"'),
    ("cards as text", set_path("sessions", 0, "notes", 0, "cards", value="0"), '"cards"'),
    ("cards as bool", set_path("sessions", 0, "notes", 0, "cards", value=[True]), '"cards"'),
    ("outside not a list", set_path("outside", value={}), '"outside" must be a list'),
    ("outside bad guid", set_path("outside", value=[{"guid": "a b"}]), "Anki GUID"),
]


@pytest.mark.parametrize(
    ("mutate", "message"),
    [pytest.param(mutate, message, id=label) for label, mutate, message in INVALID],
)
def test_rejects_a_pack_that_breaks_the_contract(mutate: Mutation, message: str) -> None:
    raw = valid_pack()
    mutate(raw)
    with pytest.raises(PackError) as raised:
        parse_pack(raw)
    assert any(message in problem for problem in raised.value.problems), raised.value.problems


@pytest.mark.parametrize("raw", [[], "pack", None, 3])
def test_rejects_anything_but_an_object(raw: object) -> None:
    with pytest.raises(PackError, match="a pack is a JSON object"):
        parse_pack(raw)


def test_reports_every_problem_at_once() -> None:
    raw = valid_pack()
    session(raw, 0)["title"] = ""
    session(raw, 1)["order"] = -5
    raw["weeks"][0]["title"] = ""
    with pytest.raises(PackError) as raised:
        parse_pack(raw)
    assert len(raised.value.problems) == 3


def test_a_bad_week_is_reported_once_not_again_for_its_sessions() -> None:
    raw = valid_pack()
    raw["weeks"][0]["title"] = ""
    with pytest.raises(PackError) as raised:
        parse_pack(raw)
    assert raised.value.problems == ("weeks[0]: \"title\" must be non-empty text, got ''",)


def test_caps_the_number_of_problems_reported() -> None:
    raw = valid_pack()
    session(raw)["notes"] = [{"guid": ""} for _ in range(MAX_PROBLEMS + 20)]
    with pytest.raises(PackError) as raised:
        parse_pack(raw)
    assert len(raised.value.problems) == MAX_PROBLEMS


class TestLoadPack:
    def test_round_trips_a_valid_file(self, tmp_path: Path) -> None:
        path = tmp_path / "module.json"
        path.write_text(json.dumps(valid_pack()), encoding="utf-8")
        assert load_pack(path).module.name == "Module X"

    def test_refuses_a_file_over_the_size_limit(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        path = tmp_path / "module.json"
        path.write_text(json.dumps(valid_pack()), encoding="utf-8")
        monkeypatch.setattr(pack, "MAX_PACK_BYTES", 10)
        with pytest.raises(PackError, match="at most 10"):
            load_pack(path)

    @pytest.mark.parametrize("payload", [b"{not json", b"\xff\xfe\x00"])
    def test_refuses_a_file_that_is_not_utf8_json(self, tmp_path: Path, payload: bytes) -> None:
        path = tmp_path / "module.json"
        path.write_bytes(payload)
        with pytest.raises(PackError, match="not UTF-8 JSON"):
            load_pack(path)

    def test_a_missing_file_fails_loudly(self, tmp_path: Path) -> None:
        with pytest.raises(FileNotFoundError):
            load_pack(tmp_path / "missing.json")

    def test_refuses_a_path_given_as_text(self) -> None:
        with pytest.raises(TypeError, match=r"pathlib\.Path"):
            load_pack("module.json")  # type: ignore[arg-type]


@pytest.mark.private_fixture
def test_every_pack_exported_from_smooth_brain_loads() -> None:
    paths = sorted(PRIVATE_PACKS.glob("*.json")) if PRIVATE_PACKS.is_dir() else []
    if not paths:
        pytest.skip("no packs in fixtures/private/packs; export one from Smooth Brain (README)")
    for path in paths:
        parsed = load_pack(path)
        assert parsed.sessions, path.name
