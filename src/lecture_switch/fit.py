"""Which way of filing a deck fits it: score every grouping, and pick one to open with.

Each grouping gets five scores from 0 to 1, all counted from the deck:

    coverage   the share of cards that get a folder
    one home   the share of those cards with exactly one folder
    balance    no folder holds most of the deck, and few hold only a card or two
    size       enough folders to be worth it, few enough to read
    names      folder names are short words, not ids or sentences

The fit is their product, so one bad score sinks it: a tag on every card
covers everything and sorts nothing.

The pick:

1. The deck's own organization wins when it fits: its weeks (from a pack), its
   subdecks, a tag branch, or a field. Close scores go in that order.
2. A deck with subdecks that fit nothing better still opens on its subdecks.
3. A flat deck with enough cards opens by topic if its notes share words, by
   the day they were made if not, as long as that makes at least three folders.
4. Anything else is one list.

Two groupings that make the same top-level folders are one choice: the earlier
kind is kept and remembers the other, so the screen can say they agree.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import tzinfo
from typing import Final

from anki.collection import Collection

from .curriculum import PackCards
from .grouping import (
    DeckCards,
    FolderPath,
    Grouped,
    by_subdeck,
    field_names,
    group,
    load_deck,
    stamp,
    tag_branches,
)

# A grouping fits when its score reaches this.
CUT_OFF = 0.5
# Scores this close are a tie, settled by ORDER.
TIE = 0.05
# The order ties go in, and the order choices are listed in.
ORDER: Final = ("week", "subdeck", "tag", "field", "added", "type", "topic")
# Ways a deck can already be organized, as opposed to ways to organize it afresh.
OWN_KINDS: Final = frozenset({"week", "subdeck", "tag", "field"})
# A flat deck smaller than this is easier to read as one list.
MIN_CARDS_TO_FILE = 30
MAX_BIGGEST_SHARE = 0.6
MIN_CARDS_IN_FOLDER = 3
MIN_FOLDERS = 3
MAX_FOLDERS = 80
TWO_FOLDER_SIZE = 0.6
MAX_NAME_CHARS = 60
MAX_NAME_WORDS = 8
_ID_LIKE = re.compile(
    r"[0-9a-f]{8,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{5,}",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class Fit:
    coverage: float
    one_home: float
    balance: float
    size: float
    names: float
    # Folders at the top level, cards with a folder, and cards in the deck.
    folders: int
    covered: int
    total: int

    @property
    def score(self) -> float:
        return self.coverage * self.one_home * self.balance * self.size * self.names


@dataclass(frozen=True)
class Choice:
    """One way to file a deck. `name` is the tag branch or the field; None otherwise."""

    id: str
    kind: str
    name: str | None
    fit: Fit
    # Other groupings that make the same folders: (kind, name).
    same: tuple[tuple[str, str | None], ...] = ()

    @property
    def fits(self) -> bool:
        return self.fit.score >= CUT_OFF


@dataclass(frozen=True)
class Choices:
    deck_id: int
    cards: int
    # The id of the choice the deck opens with, or "none" for one list.
    auto: str
    choices: tuple[Choice, ...]


_NO_FIT: Final = Fit(0.0, 0.0, 0.0, 0.0, 0.0, 0, 0, 0)
_cache: dict[tuple[object, ...], tuple[tuple[Choice, frozenset[frozenset[int]]], ...]] = {}


def measure(data: DeckCards, grouped: Grouped) -> Fit:
    """How well one grouping files one deck."""
    total = len(data.cards)
    covered = 0
    one_home = 0
    top: dict[str, int] = {}
    children: dict[FolderPath, set[str]] = {}
    for card in data.cards:
        paths = grouped.paths.get(card.id)
        if not paths:
            continue
        covered += 1
        one_home += len(paths) == 1
        for name in {path[0] for path in paths}:
            top[name] = top.get(name, 0) + 1
        for path in paths:
            for depth in range(len(path)):
                children.setdefault(path[:depth], set()).add(path[depth])
    if covered == 0 or total == 0:
        return Fit(0.0, 0.0, 0.0, 0.0, 0.0, 0, 0, total)
    biggest = max(top.values()) / covered
    spread = 1.0 if biggest <= MAX_BIGGEST_SHARE else (1 - biggest) / (1 - MAX_BIGGEST_SHARE)
    roomy = sum(1 for count in top.values() if count >= MIN_CARDS_IN_FOLDER) / len(top)
    names = [name for found in children.values() for name in found]
    widest_inside = max((len(found) for parent, found in children.items() if parent), default=0)
    return Fit(
        coverage=covered / total,
        one_home=one_home / covered,
        balance=max(0.0, spread) * roomy,
        size=_size(len(top)) * min(1.0, MAX_FOLDERS / max(widest_inside, 1)),
        names=sum(1 for name in names if good_name(name)) / len(names),
        folders=len(top),
        covered=covered,
        total=total,
    )


def _size(folders: int) -> float:
    if folders < 2:
        return 0.0
    if folders < MIN_FOLDERS:
        return TWO_FOLDER_SIZE
    return 1.0 if folders <= MAX_FOLDERS else MAX_FOLDERS / folders


def good_name(name: str) -> bool:
    """A name a person would give a folder: short words, not an id or a sentence."""
    cleaned = name.replace("_", " ").strip()
    return (
        0 < len(cleaned) <= MAX_NAME_CHARS
        and len(cleaned.split()) <= MAX_NAME_WORDS
        and any(character.isalnum() for character in cleaned)
        and _ID_LIKE.fullmatch(cleaned) is None
    )


def find_choices(
    col: Collection,
    deck_id: int,
    packs: Sequence[PackCards] = (),
    zone: tzinfo | None = None,
) -> Choices:
    """Every grouping worth offering for the deck, scored, and the one to open with."""
    data = load_deck(col, deck_id)
    key = (stamp(col), deck_id, zone)
    scored = _cache.get(key)
    if scored is None:
        candidates: list[tuple[str, str, str | None]] = []
        if by_subdeck(data).paths:
            candidates.append(("subdeck", "subdeck", None))
        candidates.extend((f"tag:{each.key}", "tag", each.name) for each in tag_branches(data))
        candidates.extend((f"field:{name}", "field", name) for name in field_names(col, data))
        candidates.extend((kind, kind, None) for kind in ("added", "type", "topic"))
        scored = tuple(
            _scored(data, group(col, data, grouping_id, zone=zone), grouping_id, kind, name)
            for grouping_id, kind, name in candidates
        )
        for stale in [each for each in _cache if each[0] != key[0]]:
            del _cache[stale]
        _cache[key] = scored
    found = list(scored)
    if packs:
        # Packs are files, so the week grouping is worked out each time.
        found.insert(0, _scored(data, group(col, data, "week", packs), "week", "week", None))
    # Subdecks are always offered where there are any; the rest need two folders to be a choice.
    choices = _merge_same(
        [each for each in found if each[0].kind == "subdeck" or each[0].fit.folders >= 2]
    )
    choices.sort(key=lambda choice: (ORDER.index(choice.kind), -choice.fit.score, choice.id))
    auto = pick(choices, len(data.cards))
    if not any(choice.kind == "subdeck" for choice in choices):
        # A deck with no subdecks can also be read as one list.
        choices.append(Choice("none", "none", None, _NO_FIT))
    return Choices(deck_id, len(data.cards), auto, tuple(choices))


def _scored(
    data: DeckCards, grouped: Grouped, grouping_id: str, kind: str, name: str | None
) -> tuple[Choice, frozenset[frozenset[int]]]:
    top: dict[str, set[int]] = {}
    for card, paths in grouped.paths.items():
        for path in paths:
            top.setdefault(path[0], set()).add(card)
    shape = frozenset(frozenset(cards) for cards in top.values())
    return Choice(grouping_id, kind, name, measure(data, grouped)), shape


def _merge_same(scored: Sequence[tuple[Choice, frozenset[frozenset[int]]]]) -> list[Choice]:
    """Groupings that make the same top-level folders become one choice, the earlier kind kept."""
    ordered = sorted(
        scored, key=lambda each: (ORDER.index(each[0].kind), -each[0].fit.score, each[0].id)
    )
    kept: list[tuple[Choice, frozenset[frozenset[int]]]] = []
    for choice, shape in ordered:
        match = next((index for index, (_, other) in enumerate(kept) if other == shape), None)
        if match is None:
            kept.append((choice, shape))
            continue
        first = kept[match][0]
        kept[match] = (
            Choice(
                first.id,
                first.kind,
                first.name,
                first.fit,
                (*first.same, (choice.kind, choice.name)),
            ),
            shape,
        )
    return [choice for choice, _ in kept]


def pick(choices: Sequence[Choice], total_cards: int) -> str:
    """The grouping a deck opens with. See the module's notes for the order."""
    own = [choice for choice in choices if choice.kind in OWN_KINDS and choice.fits]
    if own:
        best = max(choice.fit.score for choice in own)
        tied = [choice for choice in own if choice.fit.score >= best - TIE]
        return min(
            tied, key=lambda choice: (ORDER.index(choice.kind), -choice.fit.score, choice.id)
        ).id
    by_kind = {choice.kind: choice for choice in reversed(choices)}
    if "subdeck" in by_kind:
        # Its subdecks are how the owner filed it, even where they file little.
        return "subdeck"
    if total_cards < MIN_CARDS_TO_FILE:
        return "none"
    for kind in ("topic", "added"):
        choice = by_kind.get(kind)
        # Two folders aren't worth hiding the list for.
        if choice is not None and choice.fits and choice.fit.folders >= MIN_FOLDERS:
            return choice.id
    return "none"
