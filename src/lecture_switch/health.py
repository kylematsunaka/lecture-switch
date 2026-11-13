"""The clean-up: find cards that can't be studied and extra copies, and turn them off.

A card is broken when a student can't answer it as written:

- blank-front      the front shows nothing: Anki's own empty-card check, plus
                   cards whose front holds only an id link because the label
                   or question that card asks was left empty
- no-blank         a fill-in-the-blank note with no blank marked
- missing-picture  it shows a picture whose file isn't in the collection
- no-answer        everything only the back shows is empty
- extra-copy       an exact copy of another note; the copy with the most
                   reviews stays on

Nothing is deleted. The clean-up suspends the card and tags its note, so the
"broken" group is an ordinary tag a student can open in Anki's browser too. A
card the student turns back on is remembered and never suspended again.

Every rule reads the note itself; none of them guesses. When most pictures are
missing the media simply hasn't downloaded yet, so missing pictures are
reported but left alone.
"""

from __future__ import annotations

import html
import os
import re
import unicodedata
from collections.abc import Collection as Group
from collections.abc import Sequence, Set
from dataclasses import dataclass
from pathlib import Path
from typing import Final
from urllib.parse import unquote

from anki.collection import Collection, OpChanges
from anki.consts import MODEL_CLOZE
from anki.models import NotetypeId
from anki.notes import NoteId

from . import switching
from .cards import (
    NoteRow,
    NoteTypeInfo,
    describe,
    first_image,
    load_notes,
    plain_text,
    read_notetype,
)
from .detail import TemplateInfo, front_shows_nothing, read_templates

REASONS: Final = ("blank-front", "no-blank", "missing-picture", "no-answer", "extra-copy")
REASON_TAGS: Final = {
    "blank-front": "LectureSwitch::Broken::Blank_front",
    "no-blank": "LectureSwitch::Broken::No_blank",
    "missing-picture": "LectureSwitch::Broken::Missing_picture",
    "no-answer": "LectureSwitch::Broken::No_answer",
    "extra-copy": "LectureSwitch::Extra_copy",
}
# When a card has two problems, the one that says more wins: Anki also calls a
# fill-in with no blank "empty", but "no blank marked" tells the student what to fix.
_PRIORITY: Final = ("no-blank", "blank-front", "missing-picture", "no-answer", "extra-copy")
# Collection config: {"off": [cards the clean-up suspended], "keep": [cards turned back on]}.
CLEAN_KEY: Final = "lectureSwitchClean"
MAX_REMEMBERED = 50_000
MAX_RESTORE = 5000
# Below this many pictures the share that's missing says nothing about syncing.
MIN_PICTURES_FOR_SYNC_CHECK = 20
MAX_MISSING_SHARE = 0.2
_CHUNK = 500
_CLOZE_START = re.compile(r"\{\{c\d+::")
_IMG_SRC = re.compile(
    r"""<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))""", re.IGNORECASE
)
_SOUND = re.compile(r"\[sound:[^\]]+\]")
_REMOTE = re.compile(r"^(?:[a-z][a-z0-9+.-]*:|//)", re.IGNORECASE)
_EXACT_COPY_KEY = "t\x1f"


class HealthError(ValueError):
    """A clean-up request that breaks the contract."""


@dataclass(frozen=True)
class Problem:
    card_id: int
    note_id: int
    reason: str


@dataclass(frozen=True)
class HealthReport:
    problems: tuple[Problem, ...]
    pictures: int
    pictures_missing: int

    @property
    def media_incomplete(self) -> bool:
        """True when so many pictures are missing that media hasn't synced yet."""
        return (
            self.pictures >= MIN_PICTURES_FOR_SYNC_CHECK
            and self.pictures_missing > self.pictures * MAX_MISSING_SHARE
        )

    def cards(self, reason: str | None = None) -> set[int]:
        return {
            problem.card_id
            for problem in self.problems
            if reason is None or problem.reason == reason
        }


@dataclass(frozen=True)
class ReasonCount:
    reason: str
    cards: int
    on: int


@dataclass(frozen=True)
class CleanResult:
    suspended: int
    by_reason: dict[str, int]


_cache: dict[tuple[object, ...], HealthReport] = {}


def find_problems(
    col: Collection, media: Set[str] | None = None, *, check_pictures: bool = True
) -> HealthReport:
    """Every broken card and extra copy in the collection, one reason per card.

    `media` is the set of media filenames; left out, the media folder is read.
    With `check_pictures` off, picture files aren't looked for at all (a copy
    of a collection without its media folder). The answer is kept until a note
    or the media folder changes.
    """
    if col.db is None:
        raise RuntimeError("the collection is closed")
    if not check_pictures:
        names = None
    elif media is None:
        names = media_names(col)
    else:
        names = frozenset(_nfc(name) for name in media)
    stamp = (
        col.path,
        col.db.scalar("select count() from notes"),
        col.db.scalar("select max(mod) from notes"),
        col.db.scalar("select count() from cards"),
        names,
    )
    cached = _cache.get(stamp)
    if cached is not None:
        return cached
    report = _scan(col, names)
    _cache.clear()
    _cache[stamp] = report
    return report


def count_by_reason(col: Collection, report: HealthReport) -> tuple[ReasonCount, ...]:
    """Per reason: the cards found and how many of them are still on."""
    active, _ = switching.split_by_state(col, report.cards())
    still_on = set(active)
    counts = []
    for reason in REASONS:
        cards = report.cards(reason)
        if cards:
            counts.append(ReasonCount(reason, len(cards), len(cards & still_on)))
    return tuple(counts)


def clean_up(col: Collection) -> tuple[OpChanges, CleanResult]:
    """Suspend and tag every broken card and extra copy that's still on, as one undoable step."""
    report = find_problems(col)
    state = read_clean_state(col)
    kept = set(state["keep"])
    wanted = [
        problem
        for problem in report.problems
        if problem.card_id not in kept
        and not (problem.reason == "missing-picture" and report.media_incomplete)
    ]
    active, _ = switching.split_by_state(col, [problem.card_id for problem in wanted])
    still_on = set(active)
    acting = [problem for problem in wanted if problem.card_id in still_on]
    position = col.add_custom_undo_entry("Clean up cards")
    switching.suspend(col, [problem.card_id for problem in acting])
    by_reason: dict[str, int] = {}
    for reason in REASONS:
        notes = sorted({problem.note_id for problem in acting if problem.reason == reason})
        if notes:
            by_reason[reason] = sum(1 for problem in acting if problem.reason == reason)
            col.tags.bulk_add([NoteId(note) for note in notes], REASON_TAGS[reason])
    state["off"] = sorted(set(state["off"]) | {problem.card_id for problem in acting})[
        :MAX_REMEMBERED
    ]
    col.set_config(CLEAN_KEY, state, undoable=True)
    return col.merge_undo_entries(position), CleanResult(len(acting), by_reason)


def restore(col: Collection, card_ids: Sequence[int]) -> tuple[OpChanges, int]:
    """Turn cleaned-up cards back on for good: the clean-up won't suspend them again."""
    if not 1 <= len(card_ids) <= MAX_RESTORE:
        raise HealthError(f"give 1 to {MAX_RESTORE} card ids, got {len(card_ids)}")
    if col.db is None:
        raise RuntimeError("the collection is closed")
    state = read_clean_state(col)
    _, suspended = switching.split_by_state(col, card_ids)
    position = col.add_custom_undo_entry("Turn cards back on")
    switching.unsuspend(col, suspended)
    notes: set[int] = set()
    for start in range(0, len(card_ids), _CHUNK):
        chunk = list(card_ids[start : start + _CHUNK])
        placeholders = ",".join("?" for _ in chunk)
        notes.update(
            int(note)
            for note in col.db.list(
                f"select distinct nid from cards where id in ({placeholders})",  # noqa: S608
                *chunk,
            )
        )
    if notes:
        col.tags.bulk_remove(
            [NoteId(note) for note in sorted(notes)], " ".join(REASON_TAGS.values())
        )
    restored = set(card_ids)
    state["keep"] = sorted(set(state["keep"]) | restored)[:MAX_REMEMBERED]
    state["off"] = sorted(set(state["off"]) - restored)
    col.set_config(CLEAN_KEY, state, undoable=True)
    return col.merge_undo_entries(position), len(suspended)


def read_clean_state(col: Collection) -> dict[str, list[int]]:
    """The clean-up's memory, with anything malformed dropped."""
    raw = col.get_config(CLEAN_KEY, default={})
    state: dict[str, list[int]] = {"off": [], "keep": []}
    if not isinstance(raw, dict):
        return state
    for key in state:
        value = raw.get(key)
        if isinstance(value, list):
            state[key] = [
                card for card in value if isinstance(card, int) and not isinstance(card, bool)
            ][:MAX_REMEMBERED]
    return state


def media_names(col: Collection) -> frozenset[str] | None:
    """The media folder's filenames, or None when the folder can't be read."""
    folder = Path(col.media.dir())
    try:
        with os.scandir(folder) as entries:
            return frozenset(_nfc(entry.name) for entry in entries)
    except OSError:
        return None


def pictures_in(field: str) -> list[str]:
    """Local picture filenames a field shows. Web addresses and inline data are left out."""
    if "<img" not in field and "<IMG" not in field:
        return []
    found = []
    for double, single, bare in _IMG_SRC.findall(field):
        name = html.unescape(double or single or bare).strip()
        if name and not _REMOTE.match(name):
            found.append(name)
    return found


def _scan(col: Collection, media: frozenset[str] | None) -> HealthReport:
    if col.db is None:
        raise RuntimeError("the collection is closed")
    reasons: dict[int, Problem] = {}

    def flag(card_id: int, note_id: int, reason: str) -> None:
        current = reasons.get(card_id)
        if current is None or _PRIORITY.index(reason) < _PRIORITY.index(current.reason):
            reasons[card_id] = Problem(card_id, note_id, reason)

    for empty in col.get_empty_cards().notes:
        for card_id in empty.card_ids:
            flag(int(card_id), int(empty.note_id), "blank-front")

    note_ids = [int(note_id) for note_id in col.db.list("select id from notes order by id")]
    infos: dict[int, tuple[NoteTypeInfo, tuple[TemplateInfo, ...], bool]] = {}
    copies: dict[str, list[NoteRow]] = {}
    verdicts: dict[tuple[int, int, tuple[bool, ...]], str | None] = {}
    referenced: set[str] = set()
    missing: set[str] = set()
    for start in range(0, len(note_ids), _CHUNK * 4):
        for note in load_notes(col, note_ids[start : start + _CHUNK * 4]):
            if note.notetype_id not in infos:
                raw = col.models.get(NotetypeId(note.notetype_id))
                infos[note.notetype_id] = (
                    read_notetype(col, note.notetype_id),
                    read_templates(col, note.notetype_id),
                    raw is not None and int(raw["type"]) == MODEL_CLOZE,
                )
            info, templates, cloze = infos[note.notetype_id]
            for reason in _note_problems(note, info, cloze, media, referenced, missing):
                for card in note.cards:
                    flag(card[0], note.id, reason)
            if not cloze:
                blank = [_is_blank(value) for value in note.fields]
                for card, ordinal in zip(note.cards, note.ordinals, strict=True):
                    verdict = _card_problem(blank, templates, ordinal, verdicts, note.notetype_id)
                    if verdict is not None:
                        flag(card[0], note.id, verdict)
            key = describe(note, info).key
            if key.startswith(_EXACT_COPY_KEY):
                copies.setdefault(key, []).append(note)

    for card_id, note_id in _extra_copies(col, copies):
        flag(card_id, note_id, "extra-copy")
    ordered = sorted(reasons.values(), key=lambda problem: problem.card_id)
    return HealthReport(tuple(ordered), len(referenced), len(missing))


def _note_problems(
    note: NoteRow,
    info: NoteTypeInfo,
    cloze: bool,
    media: frozenset[str] | None,
    referenced: set[str],
    missing: set[str],
) -> list[str]:
    found: list[str] = []
    if cloze and not any(_CLOZE_START.search(value) for value in note.fields):
        found.append("no-blank")
    pictures = [name for value in note.fields for name in pictures_in(value)]
    if media is not None:
        absent = [name for name in pictures if not _in_media(name, media)]
        referenced.update(pictures)
        missing.update(absent)
        if absent:
            found.append("missing-picture")
    if info.picture and not pictures and not any(first_image(value) for value in note.fields):
        found.append("missing-picture")
    return found


def _card_problem(
    blank: Sequence[bool],
    templates: Sequence[TemplateInfo],
    ordinal: int,
    verdicts: dict[tuple[int, int, tuple[bool, ...]], str | None],
    notetype_id: int,
) -> str | None:
    """A card's own problem, read from its template and which fields are empty.

    Notes of one type with the same fields filled get the same verdict, so it
    is worked out once per pattern.
    """
    if not 0 <= ordinal < len(templates):
        return None
    key = (notetype_id, ordinal, tuple(blank))
    if key not in verdicts:
        template = templates[ordinal]
        if front_shows_nothing(template, blank):
            verdicts[key] = "blank-front"
        elif template.answer_only and all(
            blank[index] for index in template.answer_only if index < len(blank)
        ):
            # The back adds fields of its own and every one of them is empty.
            verdicts[key] = "no-answer"
        else:
            verdicts[key] = None
    return verdicts[key]


def _extra_copies(col: Collection, copies: dict[str, list[NoteRow]]) -> list[tuple[int, int]]:
    """(card, note) for every card of a note that exactly copies another, keeper left out."""
    groups = [notes for notes in copies.values() if len(notes) > 1]
    if not groups or col.db is None:
        return []
    reviews = {
        int(note_id): int(total or 0)
        for note_id, total in col.db.all("select nid, sum(reps) from cards group by nid")
    }
    extra: list[tuple[int, int]] = []
    for notes in groups:
        # The copy a student has studied most stays; ties go to the older note.
        keeper = min(notes, key=lambda note: (-reviews.get(note.id, 0), note.id))
        extra.extend(
            (card[0], note.id) for note in notes if note is not keeper for card in note.cards
        )
    return extra


def _is_blank(field: str) -> bool:
    return not plain_text(field) and "<img" not in field.lower() and not _SOUND.search(field)


def _in_media(name: str, media: Group[str]) -> bool:
    return _nfc(name) in media or _nfc(unquote(name)) in media


def _nfc(name: str) -> str:
    return unicodedata.normalize("NFC", name)
