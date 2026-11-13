"""Load and validate curriculum packs (format "curriculum-pack", version 1).

A pack is the one file a student imports: a module's weeks and sessions, and for
each session the notes it switches on. `docs/pack-format.md` is the contract.
This module enforces it, because a pack arrives from outside the collection and
a malformed one would switch the wrong cards on or off.

Every violation is collected and reported together, so a curator fixing a pack
by hand sees the whole list at once instead of one error per attempt.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any, TypeGuard

PACK_FORMAT = "curriculum-pack"
SUPPORTED_VERSION = 1
# A module's pack is well under 1 MB; anything near this is not a pack.
MAX_PACK_BYTES = 20 * 1024 * 1024
# Anki GUIDs are about ten characters; this leaves room without accepting prose.
MAX_GUID_LENGTH = 64
# Enough to show a curator the shape of the damage without flooding the dialog.
MAX_PROBLEMS = 50
# Anki allows up to 500 cards per note.
MAX_CARD_ORDINAL = 499


class _Invalid:
    """Marks a value that was present but wrong, where None already means "absent"."""


_INVALID = _Invalid()
_ISO_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")


class PackError(ValueError):
    """A pack that breaks the contract. `problems` lists every violation found."""

    def __init__(self, problems: list[str]) -> None:
        self.problems = tuple(problems)
        listed = "\n".join(f"- {problem}" for problem in problems)
        super().__init__(f"invalid curriculum pack:\n{listed}")


@dataclass(frozen=True)
class NoteRef:
    """One note a session switches on, identified by its Anki GUID.

    `cards` narrows it to some of the note's cards by template number (0 is
    the first card); None means every card. A picture with fifteen labels can
    then sit in a lesson for the three labels that lesson names.
    """

    guid: str
    cards: tuple[int, ...] | None = None


@dataclass(frozen=True)
class ModuleInfo:
    key: str
    name: str
    starts: date
    ends: date


@dataclass(frozen=True)
class Week:
    number: int
    title: str
    starts: date


@dataclass(frozen=True)
class Session:
    id: str
    week: int
    number: int
    order: int
    title: str
    kind: str
    available: date
    notes: tuple[NoteRef, ...]


@dataclass(frozen=True)
class Pack:
    version: int
    module: ModuleInfo
    weeks: tuple[Week, ...]
    sessions: tuple[Session, ...]
    # Cards the curator checked that no session names: "not in the objectives".
    outside: tuple[NoteRef, ...] = ()


class _Problems:
    """The violations found so far, capped at MAX_PROBLEMS."""

    def __init__(self) -> None:
        self.items: list[str] = []

    def add(self, message: str) -> None:
        if len(self.items) < MAX_PROBLEMS:
            self.items.append(message)


def load_pack(path: Path) -> Pack:
    """Read and validate the pack at `path`.

    Raises FileNotFoundError when the file is missing and PackError when it is
    too large, not UTF-8 JSON, or breaks the contract.
    """
    if not isinstance(path, Path):
        raise TypeError(f"path must be a pathlib.Path, got {type(path).__name__}")
    size = path.stat().st_size
    if size > MAX_PACK_BYTES:
        raise PackError([f"{path.name} is {size} bytes; a pack is at most {MAX_PACK_BYTES}"])
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise PackError([f"{path.name} is not UTF-8 JSON: {error}"]) from error
    return parse_pack(raw)


def parse_pack(raw: object) -> Pack:
    """Validate an already-decoded pack. Raises PackError listing every violation."""
    if not isinstance(raw, dict):
        raise PackError([f"a pack is a JSON object, got {type(raw).__name__}"])
    problems = _Problems()
    _check_header(raw, problems)
    if problems.items:
        # A different format or version may give the remaining fields other
        # meanings, so reading further would only produce misleading errors.
        raise PackError(problems.items)
    module = _parse_module(raw.get("module"), problems)
    weeks, declared_weeks = _parse_weeks(raw.get("weeks"), module, problems)
    sessions = _parse_sessions(raw.get("sessions"), module, declared_weeks, problems)
    outside = (
        _parse_notes(raw["outside"], '"outside"', problems, what="outside")
        if "outside" in raw
        else ()
    )
    if problems.items:
        raise PackError(problems.items)
    # R12 invariant, not input validation: a module that failed to parse has
    # always recorded a problem above.
    assert module is not None, "module failed to parse without a problem"  # noqa: S101
    return Pack(
        version=SUPPORTED_VERSION,
        module=module,
        weeks=weeks,
        sessions=sessions,
        outside=outside or (),
    )


def _check_header(raw: dict[str, Any], problems: _Problems) -> None:
    if raw.get("format") != PACK_FORMAT:
        problems.add(f'"format" must be "{PACK_FORMAT}", got {_show(raw.get("format"))}')
        return
    version = raw.get("version")
    if not _is_int(version):
        problems.add(f'"version" must be an integer, got {_show(version)}')
    elif version > SUPPORTED_VERSION:
        problems.add(
            f"pack version {version} is newer than this add-on reads "
            f"(version {SUPPORTED_VERSION}). Update the add-on."
        )
    elif version != SUPPORTED_VERSION:
        problems.add(f"pack version {version} is not supported (expected {SUPPORTED_VERSION})")


def _parse_module(value: object, problems: _Problems) -> ModuleInfo | None:
    module = _object(value, '"module"', problems)
    if module is None:
        return None
    key = _text(module, "key", "module", problems)
    name = _text(module, "name", "module", problems)
    starts = _iso_date(module, "start", "module", problems)
    ends = _iso_date(module, "end", "module", problems)
    if starts is not None and ends is not None and ends < starts:
        problems.add(f"module: ends {ends} before it starts {starts}")
        return None
    if key is None or name is None or starts is None or ends is None:
        return None
    return ModuleInfo(key=key, name=name, starts=starts, ends=ends)


def _parse_weeks(
    value: object, module: ModuleInfo | None, problems: _Problems
) -> tuple[tuple[Week, ...], set[int]]:
    """The valid weeks, and every week number the pack declares.

    Sessions are checked against the declared numbers, not only the valid
    weeks, so one bad week title is reported once instead of once more for
    every session in that week.
    """
    if not isinstance(value, list) or not value:
        problems.add(f'"weeks" must be a non-empty list, got {_show(value)}')
        return (), set()
    weeks: list[Week] = []
    declared: set[int] = set()
    for index, item in enumerate(value):
        where = f"weeks[{index}]"
        number = item.get("week") if isinstance(item, dict) else None
        if _is_int(number) and number in declared:
            problems.add(f"{where}: week {number} is listed twice")
            continue
        if _is_int(number):
            declared.add(number)
        week = _parse_week(item, where, module, problems)
        if week is not None:
            weeks.append(week)
    return tuple(weeks), declared


def _parse_week(
    item: object, where: str, module: ModuleInfo | None, problems: _Problems
) -> Week | None:
    week = _object(item, where, problems)
    if week is None:
        return None
    number = _integer(week, "week", where, problems, minimum=1)
    title = _text(week, "title", where, problems)
    starts = _iso_date(week, "start", where, problems)
    # Without a valid module there is no range to check; its problem is already recorded.
    if starts is not None and module is not None and not _within_module(starts, module):
        problems.add(f"{where}: starts {starts}, outside the module {_span(module)}")
        return None
    if number is None or title is None or starts is None:
        return None
    return Week(number=number, title=title, starts=starts)


def _parse_sessions(
    value: object, module: ModuleInfo | None, declared_weeks: set[int], problems: _Problems
) -> tuple[Session, ...]:
    if not isinstance(value, list) or not value:
        problems.add(f'"sessions" must be a non-empty list, got {_show(value)}')
        return ()
    sessions: list[Session] = []
    seen: set[str] = set()
    for index, item in enumerate(value):
        session = _parse_session(item, f"sessions[{index}]", module, declared_weeks, problems)
        if session is None:
            continue
        if session.id in seen:
            problems.add(f'sessions[{index}]: id "{session.id}" is listed twice')
            continue
        seen.add(session.id)
        sessions.append(session)
    return tuple(sessions)


def _parse_session(
    item: object,
    where: str,
    module: ModuleInfo | None,
    declared_weeks: set[int],
    problems: _Problems,
) -> Session | None:
    session = _object(item, where, problems)
    if session is None:
        return None
    session_id = _text(session, "id", where, problems)
    if session_id is not None:
        where = f"{where} ({session_id})"
    week = _integer(session, "week", where, problems, minimum=1)
    if week is not None and week not in declared_weeks:
        problems.add(f'{where}: week {week} is not listed in "weeks"')
        week = None
    number = _integer(session, "session", where, problems, minimum=1)
    order = _integer(session, "order", where, problems, minimum=0)
    title = _text(session, "title", where, problems)
    kind = _text(session, "kind", where, problems)
    available = _iso_date(session, "available", where, problems)
    if available is not None and module is not None and not _within_module(available, module):
        problems.add(f"{where}: available {available}, outside the module {_span(module)}")
        available = None
    notes = _parse_notes(session.get("notes"), where, problems)
    if (
        session_id is None
        or week is None
        or number is None
        or order is None
        or title is None
        or kind is None
        or available is None
        or notes is None
    ):
        return None
    return Session(session_id, week, number, order, title, kind, available, notes)


def _parse_notes(
    value: object, where: str, problems: _Problems, *, what: str = "notes"
) -> tuple[NoteRef, ...] | None:
    if not isinstance(value, list):
        problems.add(f'{where}: "{what}" must be a list (empty until mapped), got {_show(value)}')
        return None
    refs: list[NoteRef] = []
    seen: set[str] = set()
    for index, item in enumerate(value):
        entry_where = f"{where} {what}[{index}]"
        entry = _object(item, entry_where, problems)
        if entry is None:
            continue
        guid = entry.get("guid")
        if not _is_guid(guid):
            problems.add(f'{entry_where}: "guid" must be an Anki GUID, got {_show(guid)}')
            continue
        if guid in seen:
            scope = "session" if what == "notes" else "list"
            problems.add(f'{entry_where}: guid "{guid}" is listed twice in this {scope}')
            continue
        cards = _parse_cards(entry, entry_where, problems)
        if isinstance(cards, _Invalid):
            continue
        seen.add(guid)
        refs.append(NoteRef(guid=guid, cards=cards))
    return tuple(refs)


def _parse_cards(
    entry: dict[str, Any], where: str, problems: _Problems
) -> tuple[int, ...] | _Invalid | None:
    """The optional "cards" of a note: template numbers, each once. Absent means all."""
    if "cards" not in entry:
        return None
    value = entry["cards"]
    if (
        not isinstance(value, list)
        or not value
        or not all(_is_int(card) and 0 <= card <= MAX_CARD_ORDINAL for card in value)
        or len(set(value)) != len(value)
    ):
        problems.add(
            f'{where}: "cards" must list template numbers 0 to {MAX_CARD_ORDINAL}, '
            f"each once, got {_show(value)}"
        )
        return _INVALID
    return tuple(sorted(value))


def _object(value: object, where: str, problems: _Problems) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        problems.add(f"{where} must be an object, got {_show(value)}")
        return None
    return value


def _text(obj: dict[str, Any], key: str, where: str, problems: _Problems) -> str | None:
    value = obj.get(key)
    if not isinstance(value, str) or not value.strip():
        problems.add(f'{where}: "{key}" must be non-empty text, got {_show(value)}')
        return None
    return value


def _integer(
    obj: dict[str, Any], key: str, where: str, problems: _Problems, *, minimum: int
) -> int | None:
    value = obj.get(key)
    if not _is_int(value) or value < minimum:
        problems.add(f'{where}: "{key}" must be an integer >= {minimum}, got {_show(value)}')
        return None
    return value


def _iso_date(obj: dict[str, Any], key: str, where: str, problems: _Problems) -> date | None:
    value = obj.get(key)
    if not isinstance(value, str) or not _ISO_DATE.fullmatch(value):
        problems.add(f'{where}: "{key}" must be a YYYY-MM-DD date, got {_show(value)}')
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        problems.add(f'{where}: "{key}" is not a real date: {value}')
        return None


def _within_module(day: date, module: ModuleInfo) -> bool:
    return module.starts <= day <= module.ends


def _span(module: ModuleInfo) -> str:
    return f"({module.starts} to {module.ends})"


def _is_int(value: object) -> TypeGuard[int]:
    # bool is a subclass of int; true/false in a pack is a mistake, not a number.
    return isinstance(value, int) and not isinstance(value, bool)


def _is_guid(value: object) -> TypeGuard[str]:
    if not isinstance(value, str) or not 0 < len(value) <= MAX_GUID_LENGTH:
        return False
    return not any(character.isspace() or ord(character) < 32 for character in value)


def _show(value: object) -> str:
    shown = repr(value)
    return shown if len(shown) <= 60 else f"{shown[:57]}..."
