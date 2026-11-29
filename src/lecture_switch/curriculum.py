"""Curriculum packs in use: weeks and lessons as folders, each with a switch.

A student adds a pack (one JSON file per module). The pack's notes are found in
the collection by GUID, so it works on any copy of the deck it was made for,
whatever the deck is called and wherever its cards were moved.

- A lesson's switch turns its cards on or off. A card two lessons share stays
  on while either lesson is on.
- "Not in the objectives" holds the cards the pack's curator checked and found
  in no lesson. Its switch turns them off and tags their notes.

Packs are kept as files beside the add-on (not in the collection), so they
survive add-on updates and never sync a school's schedule to AnkiWeb.
"""

from __future__ import annotations

import re
import shutil
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Final

from anki.collection import Collection, OpChanges
from anki.consts import (
    QUEUE_TYPE_DAY_LEARN_RELEARN,
    QUEUE_TYPE_LRN,
    QUEUE_TYPE_REV,
    QUEUE_TYPE_SUSPENDED,
)
from anki.notes import NoteId

from . import switching
from .pack import NoteRef, Pack, PackError, Session, load_pack

# Collection config: {"<pack>/<session>": [cards suspended before it went off]}.
SESSIONS_OFF_KEY: Final = "lectureSwitchSessionsOff"
OUTSIDE_TAG: Final = "LectureSwitch::Not_in_objectives"
MAX_PACKS = 40
MAX_SESSIONS_PER_SWITCH = 200
_PACK_KEY = re.compile(r"[a-z0-9][a-z0-9_-]{0,39}")
_CHUNK = 500


class CurriculumError(ValueError):
    """A pack request that can't be carried out."""


@dataclass(frozen=True)
class Counts:
    cards: int
    active: int
    due: int


@dataclass(frozen=True)
class SessionCards:
    session: Session
    card_ids: frozenset[int]
    counts: Counts


@dataclass(frozen=True)
class PackCards:
    """A pack matched against the collection."""

    pack: Pack
    sessions: tuple[SessionCards, ...]
    outside: frozenset[int]
    outside_counts: Counts
    # Notes the pack lists, and how many of them this collection has.
    listed_notes: int
    found_notes: int

    def session(self, session_id: str) -> SessionCards:
        for each in self.sessions:
            if each.session.id == session_id:
                return each
        raise CurriculumError(f'pack "{self.pack.module.key}" has no session "{session_id}"')


class PackStore:
    """The folder of installed packs: one validated file per module."""

    def __init__(self, folder: Path) -> None:
        if not isinstance(folder, Path):
            raise TypeError(f"folder must be a pathlib.Path, got {type(folder).__name__}")
        self.folder = folder

    def install(self, source: Path) -> Pack:
        """Validate the file and keep a copy. Replaces an installed pack for the same module."""
        pack = load_pack(source)
        key = pack.module.key
        if not _PACK_KEY.fullmatch(key):
            raise PackError(
                [f'module key "{key}" must be lower-case letters, digits, - or _, up to 40']
            )
        installed = {each.module.key for each in self.load_all()}
        if key not in installed and len(installed) >= MAX_PACKS:
            raise CurriculumError(f"{MAX_PACKS} packs are installed; remove one first")
        self.folder.mkdir(parents=True, exist_ok=True)
        target = self._path(key)
        if source.resolve() != target.resolve():
            shutil.copyfile(source, target)
        return pack

    def remove(self, key: str) -> None:
        if not _PACK_KEY.fullmatch(key):
            raise CurriculumError(f'"{key}" is not a pack key')
        self._path(key).unlink(missing_ok=True)

    def remove_all(self) -> int:
        """Delete every pack file, readable or not. Returns how many went."""
        if not self.folder.is_dir():
            return 0
        removed = 0
        for path in self.folder.glob("*.json"):
            path.unlink(missing_ok=True)
            removed += 1
        return removed

    def load_all(self) -> tuple[Pack, ...]:
        """Every readable pack, by module key. A file that no longer validates is skipped."""
        if not self.folder.is_dir():
            return ()
        packs: list[Pack] = []
        for path in sorted(self.folder.glob("*.json"))[:MAX_PACKS]:
            try:
                packs.append(load_pack(path))
            except (PackError, OSError):
                # Edited by hand or written by a newer add-on: leave the file, show the rest.
                continue
        return tuple(packs)

    def get(self, key: str) -> Pack:
        for pack in self.load_all():
            if pack.module.key == key:
                return pack
        raise CurriculumError(f'no pack "{key}" is installed')

    def _path(self, key: str) -> Path:
        return self.folder / f"{key}.json"


def resolve(col: Collection, pack: Pack, today: int | None = None) -> PackCards:
    """Find the pack's cards in this collection and count them."""
    if col.db is None:
        raise RuntimeError("the collection is closed")
    refs = [ref for session in pack.sessions for ref in session.notes] + list(pack.outside)
    guids = sorted({ref.guid for ref in refs})
    note_of: dict[str, int] = {}
    for start in range(0, len(guids), _CHUNK):
        chunk = guids[start : start + _CHUNK]
        placeholders = ",".join("?" for _ in chunk)
        for note_id, guid in col.db.all(
            f"select id, guid from notes where guid in ({placeholders})",  # noqa: S608
            *chunk,
        ):
            note_of[str(guid)] = int(note_id)
    cards_of: dict[int, list[tuple[int, int]]] = {}
    states: dict[int, tuple[int, int]] = {}
    note_ids = sorted(note_of.values())
    for start in range(0, len(note_ids), _CHUNK):
        chunk_ids = note_ids[start : start + _CHUNK]
        placeholders = ",".join("?" for _ in chunk_ids)
        for card_id, note_id, ordinal, queue, due in col.db.all(
            f"select id, nid, ord, queue, due from cards where nid in ({placeholders})",  # noqa: S608
            *chunk_ids,
        ):
            cards_of.setdefault(int(note_id), []).append((int(ordinal), int(card_id)))
            states[int(card_id)] = (int(queue), int(due))
    day = int(col.sched.today) if today is None else today

    def cards_for(note_refs: Iterable[NoteRef]) -> frozenset[int]:
        found: set[int] = set()
        for ref in note_refs:
            note_id = note_of.get(ref.guid)
            if note_id is None:
                continue
            for ordinal, card_id in cards_of.get(note_id, ()):
                if ref.cards is None or ordinal in ref.cards:
                    found.add(card_id)
        return frozenset(found)

    def count(card_ids: Iterable[int]) -> Counts:
        cards = active = due = 0
        for card_id in card_ids:
            queue, due_day = states[card_id]
            cards += 1
            active += queue != QUEUE_TYPE_SUSPENDED
            due += queue == QUEUE_TYPE_LRN or (
                queue in (QUEUE_TYPE_REV, QUEUE_TYPE_DAY_LEARN_RELEARN) and due_day <= day
            )
        return Counts(cards, active, due)

    sessions = []
    for session in pack.sessions:
        card_ids = cards_for(session.notes)
        sessions.append(SessionCards(session, card_ids, count(card_ids)))
    outside = cards_for(pack.outside)
    return PackCards(
        pack=pack,
        sessions=tuple(sessions),
        outside=outside,
        outside_counts=count(outside),
        listed_notes=len(guids),
        found_notes=len(note_of),
    )


def switch_sessions(
    col: Collection, pack: Pack, session_ids: Sequence[str], on: bool
) -> tuple[OpChanges, int]:
    """Turn lessons on or off, as one undoable step. Returns the cards changed."""
    if not 1 <= len(session_ids) <= MAX_SESSIONS_PER_SWITCH:
        raise CurriculumError(f"give 1 to {MAX_SESSIONS_PER_SWITCH} sessions")
    resolved = resolve(col, pack)
    chosen = [resolved.session(session_id) for session_id in dict.fromkeys(session_ids)]
    chosen_ids = {each.session.id for each in chosen}
    record = switching.read_record(col, SESSIONS_OFF_KEY)
    title = chosen[0].session.title if len(chosen) == 1 else f"{len(chosen)} lessons"
    position = col.add_custom_undo_entry(f"Turn {'on' if on else 'off'} {title}")
    changed = 0
    if on:
        for each in chosen:
            changed += switching.turn_on(col, record, record_key(pack, each.session), each.card_ids)
    else:
        switching_off = frozenset().union(*(each.card_ids for each in chosen))
        shared = _held_on_by_others(col, resolved, chosen_ids, switching_off)
        for each in chosen:
            changed += switching.turn_off(
                col, record, record_key(pack, each.session), each.card_ids - shared
            )
    col.set_config(SESSIONS_OFF_KEY, record, undoable=True)
    return col.merge_undo_entries(position), changed


def switch_outside(col: Collection, pack: Pack, on: bool) -> tuple[OpChanges, int]:
    """Turn the pack's "not in the objectives" cards on or off, and tag or untag their notes."""
    resolved = resolve(col, pack)
    if not resolved.outside:
        raise CurriculumError("this pack lists no cards outside the objectives")
    if col.db is None:
        raise RuntimeError("the collection is closed")
    record = switching.read_record(col, SESSIONS_OFF_KEY)
    key = f"{pack.module.key}/outside"
    position = col.add_custom_undo_entry(
        f"Turn {'on' if on else 'off'} cards not in the objectives"
    )
    notes: set[int] = set()
    ordered = sorted(resolved.outside)
    for start in range(0, len(ordered), _CHUNK):
        chunk = ordered[start : start + _CHUNK]
        placeholders = ",".join("?" for _ in chunk)
        notes.update(
            int(note)
            for note in col.db.list(
                f"select distinct nid from cards where id in ({placeholders})",  # noqa: S608
                *chunk,
            )
        )
    note_ids = [NoteId(note) for note in sorted(notes)]
    if on:
        changed = switching.turn_on(col, record, key, resolved.outside)
        col.tags.bulk_remove(note_ids, OUTSIDE_TAG)
    else:
        changed = switching.turn_off(col, record, key, resolved.outside)
        col.tags.bulk_add(note_ids, OUTSIDE_TAG)
    col.set_config(SESSIONS_OFF_KEY, record, undoable=True)
    return col.merge_undo_entries(position), changed


def is_taught(session: Session, today: date) -> bool:
    return session.available <= today


def _held_on_by_others(
    col: Collection, resolved: PackCards, switching_ids: set[str], switching_off: frozenset[int]
) -> frozenset[int]:
    """Cards to leave on: shared with a lesson that isn't being switched and is on.

    Such a lesson is on when a card of its own, one this switch doesn't touch,
    can be studied. Otherwise two lessons that share cards would each keep the
    other's alive and neither could be turned off.
    """
    held: set[int] = set()
    for other in resolved.sessions:
        if other.session.id in switching_ids:
            continue
        overlap = other.card_ids & switching_off
        if not overlap:
            continue
        own_active, _ = switching.split_by_state(col, other.card_ids - switching_off)
        if own_active:
            held |= overlap
    return frozenset(held)


def record_key(pack: Pack, session: Session) -> str:
    return f"{pack.module.key}/{session.id}"
