from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from typing import Any

import pytest
from anki.collection import Collection

import build_lab_pack
from build_lab_pack import LabPackError, build_pack, lab_days, main, read_units, report_lines
from helpers import add_basic, make_collection
from lecture_switch.matching import LessonPlacement, Placement, Unit
from lecture_switch.pack import parse_pack

SMOOTH_BRAIN = Path(
    "/Users/kylematsunaka/Documents/Claude/Projects/Smooth Brain/content/module-2-msk2"
)
PRIVATE = Path(__file__).resolve().parent.parent / "fixtures" / "private"

OBJECTIVES = {
    "sections": [
        {
            "id": "lab-02",
            "title": "Lab 2: The back",
            "groups": [
                {"title": "Scapula", "bone": "Scapula", "items": ["Acromion", "Spine of scapula"]},
                {
                    "title": "Back muscles",
                    "items": ["Trapezius", "Rhomboid major|Greater rhomboid"],
                },
            ],
        },
        {"id": "knee-prosection", "title": "Knee prosection", "groups": [{"items": ["Patella"]}]},
        {"id": "le-joints", "title": "Lower limb joints", "groups": [{"items": ["Hip joint"]}]},
    ]
}
CALENDAR = {
    "events": [
        {"date": "2026-11-24", "kind": "lab", "title": "Knee Prosection"},
        {"date": "2026-10-28", "kind": "lab", "title": "Lab 2 & 3 Dissection: Back"},
        {"date": "2026-10-29", "kind": "lecture", "title": "Lab 2 review lecture"},
        {"date": "2026-10-30", "kind": "lab", "title": "Lab 12 Dissection: Thigh"},
    ]
}
SKELETON: dict[str, Any] = {
    "format": "curriculum-pack",
    "version": 1,
    "module": {"key": "msk2", "name": "Module 2", "start": "2026-10-26", "end": "2026-12-11"},
    "weeks": [
        {"week": 1, "title": "Skin", "start": "2026-10-26"},
        {"week": 5, "title": "Week 5", "start": "2026-11-23"},
    ],
    "sessions": [
        {
            "id": "ses.msk2.w1.s01",
            "week": 1,
            "session": 1,
            "order": 0,
            "title": "A lecture",
            "kind": "lecture",
            "available": "2026-10-26",
            "notes": [],
        }
    ],
}


class TestReadUnits:
    def test_a_unit_s_names_are_its_items_headings_and_bones(self) -> None:
        units = read_units(OBJECTIVES)
        assert [unit.id for unit in units] == ["lab-02", "knee-prosection", "le-joints"]
        assert units[0].terms == (
            "Scapula",
            "Scapula",
            "Acromion",
            "Spine of scapula",
            "Back muscles",
            "Trapezius",
            "Rhomboid major|Greater rhomboid",
        )

    @pytest.mark.parametrize(
        "objectives",
        [{}, {"sections": []}, {"sections": [{"title": "No id"}]}, {"sections": [{"id": "x"}]}],
    )
    def test_refuses_a_file_without_sections_ids_or_titles(self, objectives: object) -> None:
        with pytest.raises(LabPackError):
            read_units(objectives)


class TestLabDays:
    def test_reads_numbered_labs_named_labs_and_carries_a_day_forward(self) -> None:
        days = lab_days(CALENDAR, read_units(OBJECTIVES))
        assert days == {
            "lab-02": date(2026, 10, 28),
            "knee-prosection": date(2026, 11, 24),
            # No event of its own: the day of the lab before it.
            "le-joints": date(2026, 11, 24),
        }

    def test_lab_2_is_not_lab_12(self) -> None:
        calendar = {"events": [{"date": "2026-10-30", "kind": "lab", "title": "Lab 12 Dissection"}]}
        assert lab_days(calendar, [Unit("lab-02", "Lab 2", ())]) == {}

    def test_refuses_a_calendar_without_events(self) -> None:
        with pytest.raises(LabPackError):
            lab_days({}, [])


class TestBuildPack:
    def placement(self) -> Placement:
        return Placement(
            by_unit={"lab-02": {"guidA": {0, 1}}, "knee-prosection": {"guidB": {2}}},
            outside={"guidA": {2}},
            all_cards={"guidA": {0, 1, 2}, "guidB": {2}},
        )

    def test_adds_a_session_per_lab_with_cards_and_the_outside_list(self) -> None:
        units = read_units(OBJECTIVES)
        pack = build_pack(SKELETON, units, lab_days(CALENDAR, units), self.placement())

        labs = [session for session in pack["sessions"] if session["kind"] == "lab"]
        assert [(lab["id"], lab["week"], lab["available"]) for lab in labs] == [
            ("lab.msk2.lab-02", 1, "2026-10-28"),
            ("lab.msk2.knee-prosection", 5, "2026-11-24"),
        ]
        assert labs[0]["notes"] == [{"guid": "guidA", "cards": [0, 1]}]
        assert labs[1]["notes"] == [{"guid": "guidB"}]
        assert pack["outside"] == [{"guid": "guidA", "cards": [2]}]
        assert pack["sessions"][0]["id"] == "ses.msk2.w1.s01", "the lectures are kept"
        assert parse_pack(pack).module.key == "msk2"

    def test_holds_no_objective_text(self) -> None:
        units = read_units(OBJECTIVES)
        text = json.dumps(build_pack(SKELETON, units, lab_days(CALENDAR, units), self.placement()))
        for name in ("Acromion", "Trapezius", "Rhomboid", "Patella"):
            assert name not in text

    def test_building_twice_does_not_double_the_labs(self) -> None:
        units = read_units(OBJECTIVES)
        days = lab_days(CALENDAR, units)
        once = build_pack(SKELETON, units, days, self.placement())
        twice = build_pack(once, units, days, self.placement())
        assert len(twice["sessions"]) == len(once["sessions"])


class TestMain:
    def files(self, tmp_path: Path) -> list[str]:
        collection = tmp_path / "source" / "collection.anki2"
        make_collection(collection, [], deck_name="Anatomy::MSK")
        col = Collection(str(collection))
        try:
            for name in ("Trapezius", "Acromion", "Rhomboid major", "Sartorius"):
                add_basic(col, "Probe?", name, "Anatomy::MSK::01_Back")
        finally:
            col.close()
        paths = {}
        for name, content in (
            ("pack", SKELETON),
            ("objectives", OBJECTIVES),
            ("calendar", CALENDAR),
        ):
            paths[name] = tmp_path / f"{name}.json"
            paths[name].write_text(json.dumps(content), encoding="utf-8")
        return [
            "--pack", str(paths["pack"]),
            "--objectives", str(paths["objectives"]),
            "--calendar", str(paths["calendar"]),
            "--collection", str(collection),
            "--deck", "MSK",
            "--out", str(tmp_path / "out.json"),
        ]  # fmt: skip

    def test_writes_a_pack_and_never_touches_the_collection(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        args = self.files(tmp_path)
        collection = tmp_path / "source" / "collection.anki2"
        before = collection.read_bytes()

        assert main(args) == 0

        assert collection.read_bytes() == before
        pack = json.loads((tmp_path / "out.json").read_text(encoding="utf-8"))
        (lab,) = [session for session in pack["sessions"] if session["kind"] == "lab"]
        assert len(lab["notes"]) == 3
        assert len(pack["outside"]) == 1
        printed = capsys.readouterr().out
        assert "01_Back -> Lab 2: The back (names; 3 / 1 / 0" in printed
        assert (
            "3 cards in labs, 1 not in the objectives, 0 not placed. 0 broken cards left out."
            in printed
        )

    def test_will_not_overwrite_without_being_told(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        args = self.files(tmp_path)
        assert main(args) == 0
        assert main(args) == 1
        assert "--replace" in capsys.readouterr().err
        assert main([*args, "--replace"]) == 0

    def test_reports_a_deck_it_cannot_find(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        args = self.files(tmp_path)
        args[args.index("--deck") + 1] = "Nowhere"
        assert main(args) == 1
        assert "exactly one deck" in capsys.readouterr().err


def test_report_names_a_subdeck_the_rules_could_not_place() -> None:
    placement = Placement()
    placement.lessons.append(LessonPlacement(1, "Anatomy::Extra", None, "none", (), 0, 0, 4))
    assert "Extra -> NOT PLACED (none; 0 / 0 / 4; )" in report_lines(placement, [])[1]


@pytest.mark.private_fixture
def test_every_msk_subdeck_of_the_anatomy_deck_lands_in_a_lab(tmp_path: Path) -> None:
    objectives = SMOOTH_BRAIN / "anatomy-review" / "objectives.json"
    collection = PRIVATE / "anatomy" / "collection.anki2"
    skeleton = PRIVATE / "packs" / "msk2.json"
    if not (objectives.is_file() and collection.is_file() and skeleton.is_file()):
        pytest.skip("needs Smooth Brain's lab objectives and the private fixtures")
    units = read_units(json.loads(objectives.read_text(encoding="utf-8")))
    placement = build_lab_pack.place(collection, "2 - MSK/I", units, {})
    assert len(placement.lessons) == 29
    assert all(lesson.unit_id is not None for lesson in placement.lessons)
    by_leaf = {lesson.deck.split("::")[-1]: lesson.unit_id for lesson in placement.lessons}
    assert by_leaf["01_-_Back"] == "lab-02"
    assert by_leaf["04_-_Flexor_Region_of_Forearm"] == "lab-07"
    assert by_leaf["17_-_Plantar_Foot"] == "lab-14"
    placed = sum(len(cards) for notes in placement.by_unit.values() for cards in notes.values())
    outside = sum(len(cards) for cards in placement.outside.values())
    assert placed > 1800
    assert outside < placed / 4
