"""Fill a module's curriculum pack with its anatomy labs, by rule.

    uv run python scripts/build_lab_pack.py \
        --pack fixtures/private/packs/msk2.json \
        --objectives "<Smooth Brain>/content/module-2-msk2/anatomy-review/objectives.json" \
        --calendar "<Smooth Brain>/content/module-2-msk2/calendar.json" \
        --collection fixtures/private/anatomy/collection.anki2 \
        --deck "2 - MSK/I" \
        --out fixtures/private/packs/msk2-labs.json

Reads the lab objectives (per lab, the structures it names) and the class
calendar, sorts the deck's cards into labs with `lecture_switch.matching`, and
writes the pack with one session per lab: its week, its day, and the cards
that belong to it. Cards whose answer is a structure no lab names go into the
pack's "outside" list.

The objectives are the school's text. They are read here, on the curator's
machine, and never written out: the pack holds session titles, dates and note
GUIDs only (docs/pack-format.md).

The collection is copied to a temporary folder first, so the real one is never
opened or changed. Broken cards (empty fronts) are left out of the pack.

`--choose "05_-_Palm_of_Hand=lab-07"` overrules where a subdeck lands, for the
ones the rules can't place; the report printed at the end shows each subdeck,
where it went and why.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
import tempfile
from collections.abc import Mapping, Sequence
from datetime import date
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from anki.collection import Collection

from lecture_switch import health
from lecture_switch.matching import (
    MatchingError,
    Placement,
    Unit,
    note_refs,
    place_cards,
)
from lecture_switch.pack import PackError, parse_pack

LAB_KIND = "lab"
# Labs sort after a week's lectures.
LAB_ORDER_START = 100
_LAB_NUMBERS = re.compile(r"^lab\s+(\d+(?:\s*&\s*\d+)*)", re.IGNORECASE)
_LAB_ID = re.compile(r"lab-(\d+)")
_WORD = re.compile(r"[a-z0-9]+")


class LabPackError(RuntimeError):
    """An input that can't make a lab pack, with the reason."""


def read_units(objectives: object) -> list[Unit]:
    """One unit per section of the objectives file, in its order."""
    sections = objectives.get("sections") if isinstance(objectives, dict) else None
    if not isinstance(sections, list) or not sections:
        raise LabPackError('the objectives file needs a non-empty "sections" list')
    units: list[Unit] = []
    for index, section in enumerate(sections):
        if not isinstance(section, dict) or not _is_text(section.get("id")):
            raise LabPackError(f"sections[{index}] needs an id")
        if not _is_text(section.get("title")):
            raise LabPackError(f'section "{section["id"]}" needs a title')
        terms: list[str] = []
        for group in section.get("groups") or []:
            if not isinstance(group, dict):
                continue
            # A group's heading and bone are names too: "Scapula" heads a list of its parts.
            named = [group.get("title"), group.get("bone"), *(group.get("items") or [])]
            terms.extend(str(text) for text in named if _is_text(text))
        units.append(Unit(str(section["id"]), str(section["title"]), tuple(terms)))
    return units


def lab_days(calendar: object, units: Sequence[Unit]) -> dict[str, date]:
    """The day each lab is held, read from the calendar's lab events.

    "lab-05" is the event titled "Lab 5 ..." or "Lab 5 & 6 ..."; any other id
    ("knee-prosection") is the first lab event whose title holds each of its
    words. A lab with no event takes the day of the lab before it.
    """
    events = calendar.get("events") if isinstance(calendar, dict) else None
    if not isinstance(events, list):
        raise LabPackError('the calendar file needs an "events" list')
    labs = [
        (date.fromisoformat(event["date"]), str(event["title"]))
        for event in events
        if isinstance(event, dict)
        and event.get("kind") == LAB_KIND
        and _is_text(event.get("title"))
        and _is_text(event.get("date"))
    ]
    labs.sort()
    days: dict[str, date] = {}
    previous: date | None = None
    for unit in units:
        found = _event_day(unit.id, labs)
        day = found if found is not None else previous
        if day is not None:
            days[unit.id] = day
            previous = day
    return days


def build_pack(
    skeleton: dict[str, Any],
    units: Sequence[Unit],
    days: Mapping[str, date],
    placement: Placement,
) -> dict[str, Any]:
    """The skeleton with a session per lab that has cards, and the outside list."""
    parsed = parse_pack(skeleton)
    weeks = sorted(parsed.weeks, key=lambda week: week.starts)
    key = parsed.module.key
    sessions = [session for session in skeleton["sessions"] if session.get("kind") != LAB_KIND]
    for position, unit in enumerate(units):
        notes = placement.by_unit.get(unit.id)
        if not notes:
            continue
        day = min(
            max(days.get(unit.id, parsed.module.starts), parsed.module.starts), parsed.module.ends
        )
        week = next((each for each in reversed(weeks) if each.starts <= day), weeks[0])
        sessions.append(
            {
                "id": f"lab.{key}.{unit.id}",
                "week": week.number,
                "session": position + 1,
                "order": LAB_ORDER_START + position,
                "title": unit.title,
                "kind": LAB_KIND,
                "available": day.isoformat(),
                "notes": note_refs(notes, placement.all_cards),
            }
        )
    pack = {
        **skeleton,
        "sessions": sessions,
        "outside": note_refs(placement.outside, placement.all_cards),
    }
    parse_pack(pack)  # the add-on must accept what this writes
    return pack


def place(
    collection: Path, deck_part: str, units: Sequence[Unit], chosen: Mapping[str, str]
) -> Placement:
    """Run the matcher on a temporary copy of the collection."""
    if not collection.is_file():
        raise LabPackError(f"no collection at {collection}")
    with tempfile.TemporaryDirectory() as folder:
        copy = Path(folder) / "collection.anki2"
        shutil.copyfile(collection, copy)
        col = Collection(str(copy))
        try:
            matches = [
                entry
                for entry in col.decks.all_names_and_ids()
                if deck_part in entry.name.split("::")[-1]
            ]
            if len(matches) != 1:
                names = ", ".join(entry.name for entry in matches) or "none"
                raise LabPackError(
                    f'--deck "{deck_part}" must match exactly one deck\'s last part; found: {names}'
                )
            report = health.find_problems(col, check_pictures=False)
            broken = {
                problem.card_id for problem in report.problems if problem.reason != "extra-copy"
            }
            return place_cards(col, int(matches[0].id), units, skip=broken, chosen=chosen)
        finally:
            col.close()


def report_lines(placement: Placement, units: Sequence[Unit]) -> list[str]:
    titles = {unit.id: unit.title for unit in units}
    lines = ["Subdeck -> lab (why; cards named / not named / no text to check)"]
    for lesson in placement.lessons:
        where = titles.get(lesson.unit_id or "", "NOT PLACED")
        votes = ", ".join(f"{unit} {weight}" for unit, weight in lesson.votes)
        lines.append(
            f"  {lesson.deck.split('::')[-1]} -> {where} "
            f"({lesson.how}; {lesson.named} / {lesson.outside} / {lesson.unchecked}; {votes})"
        )
    placed = sum(len(cards) for notes in placement.by_unit.values() for cards in notes.values())
    outside = sum(len(cards) for cards in placement.outside.values())
    total = sum(len(cards) for cards in placement.all_cards.values())
    unplaced = total - placed - outside - placement.skipped
    lines.append(
        f"{placed} cards in labs, {outside} not in the objectives, {unplaced} not placed. "
        f"{placement.skipped} broken cards left out."
    )
    return lines


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    for name in ("pack", "objectives", "calendar", "collection", "out"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    parser.add_argument("--deck", required=True, help="the last part of the module's deck name")
    parser.add_argument("--choose", action="append", default=[], metavar="SUBDECK=LAB")
    parser.add_argument("--replace", action="store_true", help="overwrite --out if it exists")
    args = parser.parse_args(argv)
    try:
        chosen = dict(_parse_choice(choice) for choice in args.choose)
        skeleton = _read_json(args.pack)
        units = read_units(_read_json(args.objectives))
        days = lab_days(_read_json(args.calendar), units)
        placement = place(args.collection, args.deck, units, chosen)
        pack = build_pack(skeleton, units, days, placement)
        text = json.dumps(pack, indent=2, ensure_ascii=False) + "\n"
        # 'x' refuses to write over a pack that may have been edited by hand.
        with args.out.open("w" if args.replace else "x", encoding="utf-8") as handle:
            handle.write(text)
    except FileExistsError:
        print(f"error: {args.out} exists; pass --replace to overwrite it", file=sys.stderr)
        return 1
    except (LabPackError, MatchingError, PackError, OSError, ValueError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    print("\n".join(report_lines(placement, units)))
    print(f"wrote {args.out}")
    return 0


def _event_day(unit_id: str, labs: Sequence[tuple[date, str]]) -> date | None:
    numbered = _LAB_ID.fullmatch(unit_id)
    if numbered is not None:
        wanted = int(numbered.group(1))
        for day, title in labs:
            match = _LAB_NUMBERS.match(title)
            if match is not None and wanted in {int(n) for n in re.findall(r"\d+", match.group(1))}:
                return day
        return None
    words = set(_WORD.findall(unit_id.lower()))
    for day, title in labs:
        if words and words <= set(_WORD.findall(title.lower())):
            return day
    return None


def _parse_choice(choice: str) -> tuple[str, str]:
    subdeck, separator, unit_id = choice.partition("=")
    if not separator or not subdeck.strip() or not unit_id.strip():
        raise LabPackError(f'--choose takes SUBDECK=LAB, got "{choice}"')
    return subdeck.strip(), unit_id.strip()


def _read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise LabPackError(f"{path} is not JSON: {error}") from error


def _is_text(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


if __name__ == "__main__":
    raise SystemExit(main())
