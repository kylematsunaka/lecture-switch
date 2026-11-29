"""Ways to file one deck's cards into folders, so the Cards tab fits any deck.

A grouping is a rule that gives each card a folder path. Nothing moves: the
folders are views, and every card stays in its deck.

    subdeck        its deck path below the top-level deck
    tag:<branch>   the tags it carries under one branch ("" is every tag)
    field:<name>   the value of one field ("Header", "Chapter")
    added          the sitting it was made in, by date
    type           question and answer, fill in the blank, or picture
    topic          the word or phrase it shares with the most other notes
    week           its week and lesson, from a curriculum pack

`fit.py` scores each one against a deck and picks which to open with. Here a
grouping only says where each card goes; a folder is then a set of cards, so
it can be listed, searched and switched like any other set.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta, tzinfo
from itertools import pairwise
from typing import Any, Final

from anki.collection import Collection, OpChanges
from anki.consts import QUEUE_TYPE_SUSPENDED
from anki.decks import DeckId
from anki.models import NotetypeId

from . import switching
from .cards import NoteRow, NoteTypeInfo, describe, plain_text, read_notetype
from .curriculum import PackCards
from .decks import OFF_KEY, park_before_off, read_off_record, top_deck_ids
from .topics import topic_paths

KINDS: Final = ("week", "subdeck", "tag", "field", "added", "type", "topic", "none")
# The folder for cards a grouping gives no folder: an untagged note, an empty field.
OTHER: Final = "__other__"
OUTSIDE_NAME: Final = "Not in the objectives"
# Collection config: {folder key: [cards suspended before the folder went off]}.
FOLDERS_OFF_KEY: Final = "lectureSwitchFoldersOff"
MAX_GROUPING_CHARS = 300
MAX_PATH_PARTS = 8
MAX_PART_CHARS = 200
# A tag on this share of a deck's notes says nothing about where a note goes.
UNIVERSAL_SHARE = 0.9
# A tag branch or a field is offered when it files at least this share of the notes.
MIN_SHARE = 0.5
MAX_TAG_BRANCHES = 6
MAX_FIELDS = 3
# A field's value is a folder name when it is short and several notes share it.
MAX_VALUE_CHARS = 60
MIN_VALUES = 3
MIN_NOTES_PER_VALUE = 3
MAX_LONG_SHARE = 0.1
# Notes made more than this long after the one before start a new sitting.
SITTING_GAP = timedelta(hours=2)
# More sittings than this are filed under their month first.
MAX_FLAT_SITTINGS = 30
TYPE_NAMES: Final = {
    "basic": "Question and answer",
    "cloze": "Fill in the blank",
    "picture": "Picture",
}
_SEPARATOR: Final = "::"
_OWN_TAG_ROOT: Final = "lectureswitch"
_FIELD_SEPARATOR: Final = "\x1f"
_CHUNK = 500
_DIGITS = re.compile(r"(\d+)")
_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_MONTH_NAMES = (
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
)
# Fields that hold ids, masks or pictures: never a folder name.
_NOT_FOLDER_FIELDS: Final = frozenset(
    {
        "id (hidden)",
        "ankihub_id",
        "noteid",
        "note id",
        "question mask",
        "answer mask",
        "original mask",
        "svg",
        "occlusion",
        "image",
        "original image",
        "occludedimage",
        "labelledimage",
        "audio",
        "picture",
    }
)

FolderPath = tuple[str, ...]


class GroupingError(ValueError):
    """A grouping request that can't be carried out."""


@dataclass(frozen=True)
class CardRow:
    id: int
    note_id: int
    # The card's home deck (a card in a filtered deck counts at home).
    deck_id: int
    ordinal: int


@dataclass(frozen=True)
class NoteInfo:
    notetype_id: int
    tags: tuple[str, ...]
    fields: tuple[str, ...]


@dataclass(eq=False)
class DeckCards:
    """Everything the groupings read about one deck and its subdecks, loaded once."""

    deck_id: int
    name: str
    cards: tuple[CardRow, ...]
    notes: Mapping[int, NoteInfo]
    deck_names: Mapping[int, str]
    # Values worked out from the above and kept: the tag index, each note's text.
    memo: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Grouped:
    """Where a grouping puts each card.

    `paths` maps a card to its folders; a card with none is left out. Only a
    card's deepest folders are listed: one in "Back::Muscles" isn't also listed
    under "Back". `rank` orders folders that shouldn't sort by name (dates,
    weeks); the rest sort by name, numbers as numbers.
    """

    paths: Mapping[int, tuple[FolderPath, ...]]
    rank: Mapping[FolderPath, int] = field(default_factory=dict)


@dataclass(frozen=True)
class FolderNode:
    path: FolderPath
    cards: int
    active: int
    # Folders directly inside this one.
    folders: int


@dataclass(frozen=True)
class TagBranch:
    """A tag whose children could be a deck's folders. `key` is "" for every tag."""

    key: str
    name: str


_deck_cache: dict[tuple[object, ...], DeckCards] = {}
_grouped_cache: dict[tuple[object, ...], Grouped] = {}


def stamp(col: Collection) -> tuple[object, ...]:
    """Changes when anything a grouping reads changes: notes, decks, where cards live.

    Suspending or reviewing a card doesn't change it, so switching a folder
    keeps what was worked out.
    """
    if col.db is None:
        raise RuntimeError("the collection is closed")
    return (
        col.path,
        *_row(col, "select count(), max(mod) from notes"),
        *_row(col, "select count(), sum(did % 1000003), sum(odid % 1000003), sum(ord) from cards"),
        *_row(col, "select count(), max(mtime_secs) from decks"),
        *_row(col, "select count(), max(mtime_secs) from notetypes"),
    )


def _row(col: Collection, sql: str) -> tuple[object, ...]:
    if col.db is None:
        raise RuntimeError("the collection is closed")
    return tuple(col.db.first(sql) or ())


def load_deck(col: Collection, deck_id: int) -> DeckCards:
    """The deck's cards and their notes, subdecks included. Kept until the collection changes."""
    if col.db is None:
        raise RuntimeError("the collection is closed")
    key = (stamp(col), deck_id)
    cached = _deck_cache.get(key)
    if cached is not None:
        return cached
    name = col.decks.name_if_exists(DeckId(deck_id))
    if name is None:
        raise GroupingError(f"no deck with id {deck_id}")
    deck_ids = sorted(int(each) for each in col.decks.deck_and_child_ids(DeckId(deck_id)))
    cards: list[CardRow] = []
    for start in range(0, len(deck_ids), _CHUNK):
        chunk = deck_ids[start : start + _CHUNK]
        placeholders = ",".join("?" for _ in chunk)
        rows = col.db.all(
            "select id, nid, case when odid != 0 then odid else did end as home, ord "  # noqa: S608
            f"from cards where home in ({placeholders})",
            *chunk,
        )
        cards.extend(CardRow(int(c), int(n), int(home), int(o)) for c, n, home, o in rows)
    cards.sort(key=lambda card: card.id)
    notes: dict[int, NoteInfo] = {}
    note_ids = sorted({card.note_id for card in cards})
    for start in range(0, len(note_ids), _CHUNK):
        chunk = note_ids[start : start + _CHUNK]
        placeholders = ",".join("?" for _ in chunk)
        for note_id, notetype_id, tags, fields in col.db.all(
            f"select id, mid, tags, flds from notes where id in ({placeholders})",  # noqa: S608
            *chunk,
        ):
            notes[int(note_id)] = NoteInfo(
                int(notetype_id),
                tuple(str(tags).split()),
                tuple(str(fields).split(_FIELD_SEPARATOR)),
            )
    deck_names = {each: col.decks.name_if_exists(DeckId(each)) or "" for each in deck_ids}
    data = DeckCards(deck_id, name, tuple(cards), notes, deck_names)
    # One collection's decks at a time: a changed stamp makes every old entry stale.
    for stale in [each for each in _deck_cache if each[0] != key[0]]:
        del _deck_cache[stale]
    for stale in [each for each in _grouped_cache if each[0] != key[0]]:
        del _grouped_cache[stale]
    _deck_cache[key] = data
    return data


def group(
    col: Collection,
    data: DeckCards,
    grouping_id: str,
    packs: Sequence[PackCards] = (),
    zone: tzinfo | None = None,
) -> Grouped:
    """The folders one grouping gives the deck. Raises GroupingError for an unknown one."""
    if not isinstance(grouping_id, str) or len(grouping_id) > MAX_GROUPING_CHARS:
        raise GroupingError(f"a grouping is a name of up to {MAX_GROUPING_CHARS} characters")
    kind, _, name = grouping_id.partition(":")
    if kind == "week":
        # Packs are files outside the collection, so nothing says when they change.
        return by_week(data, packs)
    key = (stamp(col), data.deck_id, grouping_id, zone)
    cached = _grouped_cache.get(key)
    if cached is not None:
        return cached
    if grouping_id == "subdeck":
        grouped = by_subdeck(data)
    elif kind == "tag" and grouping_id.startswith("tag:"):
        grouped = by_tag(data, name)
    elif kind == "field" and name:
        grouped = by_field(col, data, name)
    elif grouping_id == "added":
        grouped = by_added(data, zone)
    elif grouping_id == "type":
        grouped = by_type(col, data)
    elif grouping_id == "topic":
        grouped = by_topic(col, data)
    else:
        raise GroupingError(f'"{grouping_id}" is not a way to file cards')
    _grouped_cache[key] = grouped
    return grouped


# Subdecks.


def by_subdeck(data: DeckCards) -> Grouped:
    """Each card under its deck path, below the deck being filed."""
    depth = len(data.name.split(_SEPARATOR))
    paths: dict[int, tuple[FolderPath, ...]] = {}
    for card in data.cards:
        parts = tuple(data.deck_names.get(card.deck_id, "").split(_SEPARATOR)[depth:])
        if parts:
            paths[card.id] = (parts,)
    return Grouped(paths)


# Tags.


@dataclass
class _TagIndex:
    # Tag (case-folded, full path) -> the notes carrying it or one of its children.
    under: dict[str, set[int]]
    # Tag -> its direct children. "" holds the top-level tags.
    children: dict[str, set[str]]
    # The first spelling seen of each tag's last part.
    spelling: dict[str, str]


def _tag_index(data: DeckCards) -> _TagIndex:
    cached = data.memo.get("tags")
    if isinstance(cached, _TagIndex):
        return cached
    index = _TagIndex({}, {}, {})
    for note_id, note in data.notes.items():
        for tag in note.tags:
            parts = tag.split(_SEPARATOR)
            if parts[0].casefold() == _OWN_TAG_ROOT or any(not part for part in parts):
                continue
            parent = ""
            for part in parts:
                key = f"{parent}{_SEPARATOR}{part.casefold()}" if parent else part.casefold()
                index.under.setdefault(key, set()).add(note_id)
                index.children.setdefault(parent, set()).add(key)
                index.spelling.setdefault(key, part)
                parent = key
    data.memo["tags"] = index
    return index


def _telling_children(index: _TagIndex, branch: str, total_notes: int) -> list[str]:
    """A branch's children that split the deck: the ones not on nearly every note."""
    limit = total_notes * UNIVERSAL_SHARE
    return sorted(
        child for child in index.children.get(branch, ()) if len(index.under[child]) < limit
    )


def tag_branches(data: DeckCards) -> list[TagBranch]:
    """Tags whose children file at least half the deck's notes, the widest cover first.

    One deck can carry several tag layouts at once (a shared deck's own tree
    beside a board-exam tree), so each branch is its own way to file the deck.
    """
    index = _tag_index(data)
    total = len(data.notes)
    found: list[tuple[int, int, str]] = []
    for branch in ["", *index.under]:
        children = _telling_children(index, branch, total)
        if len(children) < 2:
            continue
        covered = len(set().union(*(index.under[child] for child in children)))
        if covered >= total * MIN_SHARE:
            found.append((-covered, branch.count(_SEPARATOR), branch))
    found.sort()
    return [
        TagBranch(branch, _tag_name(index, branch)) for _, _, branch in found[:MAX_TAG_BRANCHES]
    ]


def _tag_name(index: _TagIndex, key: str) -> str:
    """A tag's full path in the spelling the notes use."""
    if not key:
        return ""
    parts = key.split(_SEPARATOR)
    return _SEPARATOR.join(
        index.spelling.get(_SEPARATOR.join(parts[: depth + 1]), parts[depth])
        for depth in range(len(parts))
    )


def by_tag(data: DeckCards, branch: str) -> Grouped:
    """Each card under the tags its note carries below `branch` ("" for every tag)."""
    index = _tag_index(data)
    root = branch.casefold().strip()
    if root and root not in index.under:
        raise GroupingError(f'no card in this deck is tagged under "{branch}"')
    telling = set(_telling_children(index, root, len(data.notes)))
    prefix = f"{root}{_SEPARATOR}" if root else ""
    depth = root.count(_SEPARATOR) + 1 if root else 0
    note_paths: dict[int, tuple[FolderPath, ...]] = {}
    for note_id, note in data.notes.items():
        found: set[FolderPath] = set()
        for tag in note.tags:
            key = tag.casefold()
            if not key.startswith(prefix):
                continue
            parts = key.split(_SEPARATOR)
            if len(parts) <= depth or _SEPARATOR.join(parts[: depth + 1]) not in telling:
                continue
            found.add(
                tuple(
                    index.spelling.get(_SEPARATOR.join(parts[: level + 1]), parts[level])
                    for level in range(depth, len(parts))
                )
            )
        if found:
            note_paths[note_id] = _deepest(found)
    return Grouped(_card_paths(data, note_paths))


def _deepest(paths: Iterable[FolderPath]) -> tuple[FolderPath, ...]:
    """Drop a folder that only holds another one listed: "Back" beside "Back::Muscles"."""
    ordered = sorted(set(paths))
    return tuple(
        path
        for path in ordered
        if not any(other != path and other[: len(path)] == path for other in ordered)
    )


def _card_paths(
    data: DeckCards, note_paths: Mapping[int, tuple[FolderPath, ...]]
) -> dict[int, tuple[FolderPath, ...]]:
    return {card.id: note_paths[card.note_id] for card in data.cards if card.note_id in note_paths}


# Fields.


def _field_layout(col: Collection, data: DeckCards) -> dict[int, dict[str, tuple[int, str]]]:
    """Per note type: {field name, case-folded: (its position, its spelling)}."""
    cached = data.memo.get("fields")
    if isinstance(cached, dict):
        return cached
    layout: dict[int, dict[str, tuple[int, str]]] = {}
    for notetype_id in {note.notetype_id for note in data.notes.values()}:
        notetype = col.models.get(NotetypeId(notetype_id))
        if notetype is None:
            continue
        sort_index = int(notetype["sortf"])
        layout[notetype_id] = {
            str(entry["name"]).casefold(): (position, str(entry["name"]))
            for position, entry in enumerate(notetype["flds"])
            # The sort field is the question: one value per note, never a folder.
            if position != sort_index and str(entry["name"]).casefold() not in _NOT_FOLDER_FIELDS
        }
    data.memo["fields"] = layout
    return layout


def _field_value(raw: str) -> str | None:
    """A field as a folder name: "" when empty, None when too long to be one."""
    if not raw.strip():
        return ""
    if len(raw) > MAX_VALUE_CHARS * 40:
        return None
    text = plain_text(raw)
    return text if len(text) <= MAX_VALUE_CHARS else None


def field_names(col: Collection, data: DeckCards) -> list[str]:
    """Fields whose values repeat like folder names, the widest cover first.

    A field qualifies when at least half the notes have a short value in it,
    there are several values, and each is shared by a few notes on average.
    """
    layout = _field_layout(col, data)
    total = len(data.notes)
    raw_values: dict[str, list[str]] = {}
    spelling: dict[str, str] = {}
    for note in data.notes.values():
        for key, (position, name) in layout.get(note.notetype_id, {}).items():
            if position < len(note.fields) and note.fields[position].strip():
                raw_values.setdefault(key, []).append(note.fields[position])
                spelling.setdefault(key, name)
    found: list[tuple[int, str]] = []
    for key, raws in raw_values.items():
        # Cheap checks first: reading a field's HTML is the slow part.
        if len(raws) < total * MIN_SHARE or len(set(raws)) * MIN_NOTES_PER_VALUE > len(raws):
            continue
        values = [_field_value(raw) for raw in raws]
        short = [value.casefold() for value in values if value]
        long = sum(1 for value in values if value is None)
        distinct = len(set(short))
        if (
            len(short) >= total * MIN_SHARE
            and distinct >= MIN_VALUES
            and distinct * MIN_NOTES_PER_VALUE <= len(short)
            and long <= len(short) * MAX_LONG_SHARE
        ):
            found.append((-len(short), key))
    found.sort()
    return [spelling[key] for _, key in found[:MAX_FIELDS]]


def by_field(col: Collection, data: DeckCards, name: str) -> Grouped:
    """Each card under its note's value in the field called `name`."""
    layout = _field_layout(col, data)
    key = name.casefold().strip()
    if not any(key in fields for fields in layout.values()):
        raise GroupingError(f'no note in this deck has a field called "{name}"')
    spelling: dict[str, str] = {}
    note_paths: dict[int, tuple[FolderPath, ...]] = {}
    for note_id, note in data.notes.items():
        entry = layout.get(note.notetype_id, {}).get(key)
        if entry is None or entry[0] >= len(note.fields):
            continue
        value = _field_value(note.fields[entry[0]])
        if value:
            shown = spelling.setdefault(value.casefold(), value)
            note_paths[note_id] = ((shown,),)
    return Grouped(_card_paths(data, note_paths))


# Date added.


def by_added(data: DeckCards, zone: tzinfo | None = None) -> Grouped:
    """Each card under the sitting its note was made in.

    A note's id is the moment it was made. Notes made within two hours of the
    one before are one sitting: for a deck built lecture by lecture, that's the
    lecture. Many sittings are filed under their month first.
    """
    note_ids = sorted(data.notes)
    if not note_ids:
        return Grouped({})
    sittings: list[list[int]] = [[note_ids[0]]]
    gap = SITTING_GAP.total_seconds() * 1000
    for previous, note_id in pairwise(note_ids):
        if note_id - previous > gap:
            sittings.append([])
        sittings[-1].append(note_id)
    starts = [_moment(sitting[0], zone) for sitting in sittings]
    per_day: dict[tuple[int, int, int], int] = {}
    for start in starts:
        day = (start.year, start.month, start.day)
        per_day[day] = per_day.get(day, 0) + 1
    by_month = len(sittings) > MAX_FLAT_SITTINGS
    note_paths: dict[int, tuple[FolderPath, ...]] = {}
    rank: dict[FolderPath, int] = {}
    for position, (sitting, start) in enumerate(zip(sittings, starts, strict=True)):
        label = f"{_MONTHS[start.month - 1]} {start.day}, {start.year}"
        if per_day[(start.year, start.month, start.day)] > 1:
            label = f"{label}, {_clock(start)}"
        path: FolderPath = (label,)
        if by_month:
            month = (f"{_MONTH_NAMES[start.month - 1]} {start.year}",)
            rank.setdefault(month, position)
            path = (*month, label)
        rank[path] = position
        for note_id in sitting:
            note_paths[note_id] = (path,)
    return Grouped(_card_paths(data, note_paths), rank)


def _moment(note_id: int, zone: tzinfo | None) -> datetime:
    try:
        return datetime.fromtimestamp(note_id / 1000, zone)
    except (OverflowError, OSError, ValueError):
        # An id that isn't a time (a hand-made or damaged note): file it at the start.
        return datetime.fromtimestamp(0, zone)


def _clock(moment: datetime) -> str:
    """ "2:05 PM", written out by hand so it reads the same on every system."""
    hour = moment.hour % 12 or 12
    return f"{hour}:{moment.minute:02d} {'AM' if moment.hour < 12 else 'PM'}"


# Type and topic, both read from how a note shows in the list.


def _descriptions(col: Collection, data: DeckCards) -> dict[int, tuple[str, str]]:
    """Per note: (its kind, its question and answer as one text)."""
    cached = data.memo.get("descriptions")
    if isinstance(cached, dict):
        return cached
    notetypes: dict[int, NoteTypeInfo] = {}
    found: dict[int, tuple[str, str]] = {}
    for note_id, note in data.notes.items():
        if note.notetype_id not in notetypes:
            notetypes[note.notetype_id] = read_notetype(col, note.notetype_id)
        described = describe(
            NoteRow(note_id, note.notetype_id, list(note.fields)), notetypes[note.notetype_id]
        )
        found[note_id] = (described.kind, f"{described.question}\n{described.answer}")
    data.memo["descriptions"] = found
    return found


def by_type(col: Collection, data: DeckCards) -> Grouped:
    """Each card under what kind of card it is, as the Cards tab's Type filter names them."""
    note_paths = {
        note_id: ((TYPE_NAMES[kind],),)
        for note_id, (kind, _) in _descriptions(col, data).items()
        if kind in TYPE_NAMES
    }
    rank: dict[FolderPath, int] = {
        (name,): position for position, name in enumerate(TYPE_NAMES.values())
    }
    return Grouped(_card_paths(data, note_paths), rank)


def by_topic(col: Collection, data: DeckCards) -> Grouped:
    """Each card under the word or phrase its note shares with the most others (`topics.py`)."""
    texts = {note_id: text for note_id, (_, text) in _descriptions(col, data).items()}
    paths = topic_paths(texts)
    return Grouped(_card_paths(data, {note: (path,) for note, path in paths.items()}))


# Weeks, from curriculum packs.


def by_week(data: DeckCards, packs: Sequence[PackCards]) -> Grouped:
    """Each card under its week and lesson, for the packs that cover cards in this deck."""
    in_deck = {card.id for card in data.cards}
    touching = [
        pack
        for pack in packs
        if any(in_deck & each.card_ids for each in pack.sessions) or in_deck & pack.outside
    ]
    found: dict[int, set[FolderPath]] = {}
    rank: dict[FolderPath, int] = {}
    for position, pack in enumerate(touching):
        # One pack needs no folder of its own; two need telling apart.
        base: FolderPath = (pack.pack.module.name,) if len(touching) > 1 else ()
        if base:
            rank[base] = position
        for each in pack.sessions:
            cards = in_deck & each.card_ids
            if not cards:
                continue
            week: FolderPath = (*base, f"Week {each.session.week}")
            lesson: FolderPath = (*week, each.session.title)
            rank[week] = each.session.week
            rank.setdefault(lesson, each.session.order)
            for card in cards:
                found.setdefault(card, set()).add(lesson)
        outside: FolderPath = (*base, OUTSIDE_NAME)
        rank[outside] = 1_000_000
        for card in in_deck & pack.outside:
            found.setdefault(card, set()).add(outside)
    return Grouped({card: tuple(sorted(paths)) for card, paths in found.items()}, rank)


# Folders: what a grouping's paths add up to.


def check_path(path: object) -> FolderPath:
    """A folder path sent by the screen, checked. () is the deck itself."""
    if (
        not isinstance(path, list | tuple)
        or len(path) > MAX_PATH_PARTS
        or not all(isinstance(part, str) and 0 < len(part) <= MAX_PART_CHARS for part in path)
    ):
        raise GroupingError(
            f"a folder path is up to {MAX_PATH_PARTS} names, each up to {MAX_PART_CHARS} characters"
        )
    return tuple(path)


def cards_in(data: DeckCards, grouped: Grouped, path: FolderPath) -> set[int]:
    """The cards in one folder, its subfolders included. () is every card in the deck."""
    if not path:
        return {card.id for card in data.cards}
    if path == (OTHER,):
        return {card.id for card in data.cards if not grouped.paths.get(card.id)}
    depth = len(path)
    return {
        card for card, paths in grouped.paths.items() if any(each[:depth] == path for each in paths)
    }


def folders_in(
    col: Collection, data: DeckCards, grouped: Grouped, path: FolderPath = ()
) -> tuple[FolderNode, ...]:
    """The folders directly inside `path`, in order, with the cards left over last.

    Cards the grouping gives no folder show at the top level as one more
    folder, so every card in the deck can be reached.
    """
    depth = len(path)
    members: dict[str, set[int]] = {}
    inner: dict[str, set[str]] = {}
    for card, paths in grouped.paths.items():
        for each in paths:
            if len(each) > depth and each[:depth] == path:
                members.setdefault(each[depth], set()).add(card)
                if len(each) > depth + 1:
                    inner.setdefault(each[depth], set()).add(each[depth + 1])
    suspended = _suspended(col, data)
    names = sorted(
        members, key=lambda name: (grouped.rank.get((*path, name), 0), natural_key(name))
    )
    nodes = [
        FolderNode(
            (*path, name),
            len(members[name]),
            len(members[name] - suspended),
            len(inner.get(name, ())),
        )
        for name in names
    ]
    if not path and nodes:
        rest = cards_in(data, grouped, (OTHER,))
        if rest:
            nodes.append(FolderNode((OTHER,), len(rest), len(rest - suspended), 0))
    return tuple(nodes)


def natural_key(name: str) -> list[tuple[int, int | str]]:
    """Sorts "Lab 2" before "Lab 10", and ignores case."""
    return [
        (0, int(part)) if part.isdigit() else (1, part.casefold())
        for part in _DIGITS.split(name)
        if part
    ]


def _suspended(col: Collection, data: DeckCards) -> set[int]:
    if col.db is None:
        raise RuntimeError("the collection is closed")
    in_deck = {card.id for card in data.cards}
    return in_deck & {
        int(card)
        for card in col.db.list("select id from cards where queue = ?", QUEUE_TYPE_SUSPENDED)
    }


def switch_folder(
    col: Collection, data: DeckCards, grouped: Grouped, grouping_id: str, path: FolderPath, on: bool
) -> tuple[OpChanges, int]:
    """Turn a folder's cards on or off, as one undoable step. Returns the cards changed."""
    if not path:
        raise GroupingError("name a folder to switch; a whole deck is switched from Decks")
    card_ids = cards_in(data, grouped, path)
    if not card_ids:
        raise GroupingError("that folder has no cards")
    record = switching.read_record(col, FOLDERS_OFF_KEY)
    title = "the cards in no folder" if path == (OTHER,) else path[-1].replace("_", " ")
    position = col.add_custom_undo_entry(f"Turn {'on' if on else 'off'} {title}")
    key = record_key(data.deck_id, grouping_id, path)
    changed = (
        switching.turn_on(col, record, key, card_ids)
        if on
        else switching.turn_off(col, record, key, card_ids)
    )
    col.set_config(FOLDERS_OFF_KEY, record, undoable=True)
    return col.merge_undo_entries(position), changed


def only_folder(
    col: Collection, data: DeckCards, grouped: Grouped, path: FolderPath
) -> tuple[OpChanges, int, int, str]:
    """Turn on one folder's cards and turn off the rest of the deck, as one undo step.

    Cards suspended before stay suspended both ways: the deck switches'
    record is filled first, the way switching the decks off would.
    """
    if not path:
        raise GroupingError("name a folder; a whole deck is switched from Decks")
    wanted = cards_in(data, grouped, path)
    if not wanted:
        raise GroupingError("that folder has no cards")
    record = read_off_record(col)
    deck_ids = top_deck_ids(col, data.deck_id)
    title = "the cards in no folder" if path == (OTHER,) else path[-1].replace("_", " ")
    label = f"Turn on only {title}"
    position = col.add_custom_undo_entry(label)
    kept = park_before_off(col, record, deck_ids)
    active, _ = switching.split_by_state(col, {card.id for card in data.cards} - wanted)
    switching.suspend(col, active)
    _, parked_or_off = switching.split_by_state(col, wanted)
    to_unsuspend = [card for card in parked_or_off if card not in kept]
    switching.unsuspend(col, to_unsuspend)
    col.set_config(OFF_KEY, record, undoable=True)
    return col.merge_undo_entries(position), len(active), len(to_unsuspend), label


def record_key(deck_id: int, grouping_id: str, path: FolderPath) -> str:
    """A short, fixed-length name for one folder in the switch record."""
    text = _FIELD_SEPARATOR.join((str(deck_id), grouping_id, *path))
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:40]
