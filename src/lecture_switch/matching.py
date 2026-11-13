"""Sort a deck's cards into lessons by rule, from the names each lesson's objectives list.

This is the curator's tool, and it is rules, not a model. A lesson (a lab, a
lecture) comes with the names its objectives list: "Trapezius", "Dorsal
scapular nerve". Each card's answer is compared with those names:

1. A card whose answer is one of a lesson's names belongs to that lesson.
2. A subdeck belongs to the lesson its cards' answers name most often, so
   cards with no answer text (a mask over a printed label) follow their
   subdeck.
3. A card whose answer is a checkable name that no lesson lists is "outside":
   not in the objectives.

Names are compared as words: lower-cased, plurals and filler words ("muscle",
"of", "cut & reflected") dropped, bracketed alternatives tried both ways. The
same input always gives the same answer, and `LessonPlacement` records why
each subdeck landed where it did so a person can check it and overrule it.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence, Set
from dataclasses import dataclass, field
from typing import Final

from anki.collection import Collection, SearchNode
from anki.consts import MODEL_CLOZE
from anki.decks import DeckId
from anki.models import NotetypeId

from .cards import load_notes
from .detail import TemplateInfo, card_label, is_masked, read_templates

MAX_NAME_CHARS = 60
MAX_NAME_WORDS = 8
# A subdeck follows the names its cards use: at least this much agreement, and
# this much more than the runner-up.
MIN_VOTES = 3.0
MIN_LEAD = 1.25
MIN_TITLE_WORDS = 2
_CHUNK = 500
_WORD = re.compile(r"[a-z0-9]+")
_LEADING_NUMBER = re.compile(r"^\s*\d+\s*[.)]\s*")
_BRACKETS = re.compile(r"\(([^)]*)\)")
# " - " or an en dash between parts ("Biceps Femoris \u2013 Long Head"), "/", ",", ";", "&".
_SPLIT = re.compile("\\s[\u2013-]\\s|/|,|;|&")
# Words that say what kind of thing it is or how it was dissected, not which one.
_FILLER: Final = frozenset(
    [
        "of",
        "the",
        "and",
        "a",
        "an",
        "to",
        "m",
        "n",
        "v",
        "mm",
        "nn",
        "aa",
        "vv",
        "left",
        "right",
        "l",
        "r",
        "muscle",
        "muscles",
        "nerve",
        "nerves",
        "artery",
        "arteries",
        "vein",
        "veins",
        "bone",
        "tendon",
        "cut",
        "reflected",
        "stump",
        "edge",
        "end",
        "distal",
        "proximal",
    ]
)


class MatchingError(ValueError):
    """A request the matcher can't act on."""


@dataclass(frozen=True)
class Unit:
    """One lesson and the names its objectives list. "a|b" lists names for one thing."""

    id: str
    title: str
    terms: tuple[str, ...]


@dataclass(frozen=True)
class LessonPlacement:
    """Where one subdeck landed and why."""

    deck_id: int
    deck: str
    unit_id: str | None
    # "names": its cards' answers; "title": its name; "chosen": a person's override.
    how: str
    votes: tuple[tuple[str, float], ...]
    named: int
    outside: int
    unchecked: int


@dataclass
class Placement:
    lessons: list[LessonPlacement] = field(default_factory=list)
    # unit id -> note GUID -> the card template numbers that belong to it.
    by_unit: dict[str, dict[str, set[int]]] = field(default_factory=dict)
    outside: dict[str, set[int]] = field(default_factory=dict)
    # Every card each note has (skipped ones too), so only a full set is written without a list.
    all_cards: dict[str, set[int]] = field(default_factory=dict)
    # Cards left out because the caller said to skip them (broken cards).
    skipped: int = 0


def name_keys(text: str) -> frozenset[tuple[str, ...]]:
    """The word sequences a name could be matched by.

    "Fibularis (Peroneus) Longus Muscle" gives ("fibularis", "longus") and
    ("peroneus", "longus"); "14. Trapezius muscle" gives ("trapezius",).
    """
    label = _LEADING_NUMBER.sub("", text)
    bare = _BRACKETS.sub(" ", label)
    candidates = {label, bare, *_SPLIT.split(bare)}
    for match in _BRACKETS.finditer(label):
        before, after = label[: match.start()], label[match.end() :]
        candidates.add(match.group(1))
        candidates.add(f"{before} {after}")
        words = before.split()
        if words:
            # The bracket renames the word before it: "Fibularis (Peroneus)".
            candidates.add(f"{' '.join(words[:-1])} {match.group(1)} {after}")
    keys = {tuple(_words(candidate)) for candidate in candidates}
    keys.discard(())
    return frozenset(keys)


def is_checkable(label: str) -> bool:
    """True for a short name; False for a sentence, a prompt or nothing."""
    text = label.strip()
    return (
        bool(text)
        and len(text) <= MAX_NAME_CHARS
        and text[-1] not in "?:."
        and len(text.split()) <= MAX_NAME_WORDS
    )


class TermIndex:
    """Looks a card's answer up in every lesson's names."""

    def __init__(self, units: Sequence[Unit]) -> None:
        if not units:
            raise MatchingError("give at least one lesson")
        if len({unit.id for unit in units}) != len(units):
            raise MatchingError("each lesson needs its own id")
        self.order = {unit.id: position for position, unit in enumerate(units)}
        self.exact: dict[tuple[str, ...], set[str]] = {}
        for unit in units:
            for term in unit.terms:
                for alias in term.split("|"):
                    for key in name_keys(alias):
                        self.exact.setdefault(key, set()).add(unit.id)
        self.contained = [
            (frozenset(key), unit_ids) for key, unit_ids in self.exact.items() if len(key) >= 2
        ]

    def match(self, label: str) -> tuple[str, ...]:
        """The lessons that name it, in lesson order: the whole name, else a name inside it."""
        keys = name_keys(label)
        found: set[str] = set()
        for key in keys:
            found |= self.exact.get(key, set())
        if not found:
            # "Triceps brachii" inside "Triceps brachii (long head)".
            for key in keys:
                words = frozenset(key)
                for term, unit_ids in self.contained:
                    if term <= words:
                        found |= unit_ids
        return tuple(sorted(found, key=self.order.__getitem__))


def place_cards(
    col: Collection,
    deck_id: int,
    units: Sequence[Unit],
    *,
    skip: Set[int] = frozenset(),
    chosen: Mapping[str, str] | None = None,
) -> Placement:
    """Sort every card under a deck into the lessons, by the rules above.

    `skip` holds cards to leave out (broken ones). `chosen` maps a subdeck's
    last name part to a lesson id: a person's override of rule 2.
    """
    name = col.decks.name_if_exists(DeckId(deck_id))
    if name is None:
        raise MatchingError(f"no deck with id {deck_id}")
    index = TermIndex(units)
    unit_ids = set(index.order)
    overrides = dict(chosen or {})
    unknown = sorted(set(overrides.values()) - unit_ids)
    if unknown:
        raise MatchingError(f"no lesson with id {', '.join(unknown)}")
    placement = Placement()
    cards = _read_cards(col, name, index, skip, placement.all_cards)
    placement.skipped = sum(len(each) for each in placement.all_cards.values()) - len(cards)
    lessons = _place_lessons(col, cards, units, index, overrides)
    placement.lessons = sorted(lessons.values(), key=lambda lesson: lesson.deck)
    for card in cards:
        lesson_unit = lessons[card.deck_id].unit_id
        if card.matched is None:
            unit_id = lesson_unit
        elif card.matched:
            unit_id = lesson_unit if lesson_unit in card.matched else card.matched[0]
        else:
            placement.outside.setdefault(card.guid, set()).add(card.ordinal)
            continue
        if unit_id is not None:
            placement.by_unit.setdefault(unit_id, {}).setdefault(card.guid, set()).add(card.ordinal)
    return placement


def note_refs(
    mapping: Mapping[str, Set[int]], all_cards: Mapping[str, Set[int]]
) -> list[dict[str, object]]:
    """Pack entries for those cards: a bare GUID when it covers the whole note."""
    refs: list[dict[str, object]] = []
    for guid in sorted(mapping):
        cards = sorted(mapping[guid])
        if set(cards) == set(all_cards.get(guid, ())):
            refs.append({"guid": guid})
        else:
            refs.append({"guid": guid, "cards": cards})
    return refs


@dataclass(frozen=True)
class _Card:
    guid: str
    ordinal: int
    deck_id: int
    # None: nothing to check. (): a name no lesson lists. Else the lessons naming it.
    matched: tuple[str, ...] | None


def _read_cards(
    col: Collection,
    deck_name: str,
    index: TermIndex,
    skip: Set[int],
    all_cards: dict[str, set[int]],
) -> list[_Card]:
    """The cards to place. `all_cards` is filled with every card each note has, skipped or not."""
    if col.db is None:
        raise RuntimeError("the collection is closed")
    note_ids = sorted(
        int(note_id)
        for note_id in col.find_notes(col.build_search_string(SearchNode(deck=deck_name)))
    )
    guids: dict[int, str] = {}
    for start in range(0, len(note_ids), _CHUNK):
        chunk = note_ids[start : start + _CHUNK]
        placeholders = ",".join("?" for _ in chunk)
        for note_id, guid in col.db.all(
            f"select id, guid from notes where id in ({placeholders})",  # noqa: S608
            *chunk,
        ):
            guids[int(note_id)] = str(guid)
    types: dict[int, tuple[tuple[TemplateInfo, ...], bool, bool]] = {}
    cards: list[_Card] = []
    for note in load_notes(col, note_ids):
        if note.notetype_id not in types:
            types[note.notetype_id] = _notetype_facts(col, note.notetype_id)
        templates, cloze, masked = types[note.notetype_id]
        for card, ordinal in zip(note.cards, note.ordinals, strict=True):
            # Skipped cards still count as the note's cards, so an entry that
            # leaves them out lists the rest by number instead of "the whole note".
            all_cards.setdefault(guids[note.id], set()).add(ordinal)
            if card[0] in skip:
                continue
            label = "" if masked else card_label(templates, cloze, note.fields, ordinal)
            names = [part for part in label.split("; ") if is_checkable(part)]
            matched: tuple[str, ...] | None = None
            if names:
                found = {unit_id for part in names for unit_id in index.match(part)}
                matched = tuple(sorted(found, key=index.order.__getitem__))
            cards.append(_Card(guids[note.id], ordinal, card[1], matched))
    return cards


def _notetype_facts(
    col: Collection, notetype_id: int
) -> tuple[tuple[TemplateInfo, ...], bool, bool]:
    raw = col.models.get(NotetypeId(notetype_id))
    if raw is None:
        raise RuntimeError(f"note type {notetype_id} is missing")
    return (
        read_templates(col, notetype_id),
        int(raw["type"]) == MODEL_CLOZE,
        is_masked(col, notetype_id),
    )


def _place_lessons(
    col: Collection,
    cards: Sequence[_Card],
    units: Sequence[Unit],
    index: TermIndex,
    overrides: Mapping[str, str],
) -> dict[int, LessonPlacement]:
    votes: dict[int, dict[str, float]] = {}
    tallies: dict[int, list[int]] = {}
    for card in cards:
        tally = tallies.setdefault(card.deck_id, [0, 0, 0])
        ballot = votes.setdefault(card.deck_id, {})
        if card.matched is None:
            tally[2] += 1
        elif not card.matched:
            tally[1] += 1
        else:
            tally[0] += 1
            # A name three lessons share says less about which lesson this is.
            for unit_id in card.matched:
                ballot[unit_id] = ballot.get(unit_id, 0.0) + 1.0 / len(card.matched)
    lessons: dict[int, LessonPlacement] = {}
    for deck_id, ballot in votes.items():
        deck = col.decks.name_if_exists(DeckId(deck_id)) or ""
        leaf = deck.split("::")[-1]
        ranked = sorted(ballot.items(), key=lambda item: (-item[1], index.order[item[0]]))
        placed: str | None
        if leaf in overrides:
            placed, how = overrides[leaf], "chosen"
        else:
            placed, how = _lesson_unit(leaf, ranked, units)
        named, outside, unchecked = tallies[deck_id]
        lessons[deck_id] = LessonPlacement(
            deck_id,
            deck,
            placed,
            how,
            tuple((unit, round(weight, 2)) for unit, weight in ranked[:3]),
            named,
            outside,
            unchecked,
        )
    return lessons


def _lesson_unit(
    leaf: str, ranked: Sequence[tuple[str, float]], units: Sequence[Unit]
) -> tuple[str | None, str]:
    if ranked:
        top = ranked[0][1]
        second = ranked[1][1] if len(ranked) > 1 else 0.0
        if top >= MIN_VOTES and top >= second * MIN_LEAD:
            return ranked[0][0], "names"
    # Too few names to tell: fall back to the words the subdeck and a lesson's
    # title share, when exactly one lesson shares the most.
    words = set(_words(leaf.replace("_", " ")))
    shared = sorted(
        ((len(words & set(_words(unit.title))), unit.id) for unit in units), reverse=True
    )
    if (
        shared
        and shared[0][0] >= MIN_TITLE_WORDS
        and (len(shared) == 1 or shared[0][0] > shared[1][0])
    ):
        return shared[0][1], "title"
    return None, "none"


def _words(text: str) -> list[str]:
    words = []
    for word in _WORD.findall(text.lower()):
        single = (
            word[:-1]
            if len(word) > 4 and word.endswith("s") and not word.endswith(("ss", "is", "us"))
            else word
        )
        if word not in _FILLER and single not in _FILLER:
            words.append(single)
    return words
