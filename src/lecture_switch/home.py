"""What the Study tab shows: today's due counts, the deck to study, and every deck.

The tab offers one primary action, so the add-on picks the deck for it rather
than asking: the deck the student last selected if anything in it is due,
otherwise the deck with the most due.
"""

from __future__ import annotations

from dataclasses import dataclass

from anki.collection import Collection
from anki.decks import DeckId
from anki.decks_pb2 import DeckTreeNode

# Anki creates "Default" in every collection and hides it once it is empty.
DEFAULT_DECK_ID = 1
SECONDS_PER_DAY = 86_400
# Review-log types that mean the student studied: learn, review, relearn,
# filtered. Types 4 and 5 are reschedules done by hand or by Anki.
STUDY_REVLOG_TYPES = (0, 1, 2, 3)


@dataclass(frozen=True)
class DeckDue:
    """A top-level deck and what is due in it today, subdecks included."""

    id: int
    name: str
    new: int
    learning: int
    review: int
    subdecks: int

    @property
    def due(self) -> int:
        return self.new + self.learning + self.review


@dataclass(frozen=True)
class HomeData:
    decks: tuple[DeckDue, ...]
    suggested_deck_id: int | None
    studied_cards: int
    studied_minutes: int
    total_cards: int


def build_home(col: Collection) -> HomeData:
    """Everything the Study tab needs, read in one pass."""
    tree = col.sched.deck_due_tree()
    if tree is None:
        raise RuntimeError("Anki returned no deck tree for this collection")
    decks = tuple(
        sorted(
            (_deck_due(node) for node in tree.children if not _is_empty_default(node)),
            key=lambda deck: (-deck.due, deck.name.lower()),
        )
    )
    current_top = _top_level_id(col, col.decks.get_current_id(), decks)
    cards, minutes = studied_today(col)
    return HomeData(
        decks=decks,
        suggested_deck_id=suggest_deck(decks, current_top),
        studied_cards=cards,
        studied_minutes=minutes,
        total_cards=int(col.card_count()),
    )


def suggest_deck(decks: tuple[DeckDue, ...], current_top_id: int | None) -> int | None:
    """The deck the Study button studies, or None when nothing is due anywhere."""
    by_id = {deck.id: deck for deck in decks}
    current = by_id.get(current_top_id) if current_top_id is not None else None
    if current is not None and current.due > 0:
        return current.id
    most_due = max(decks, key=lambda deck: deck.due, default=None)
    if most_due is None or most_due.due == 0:
        return None
    return most_due.id


def studied_today(col: Collection) -> tuple[int, int]:
    """Cards answered and whole minutes spent since today's cutoff in Anki."""
    if col.db is None:
        raise RuntimeError("the collection is closed")
    day_starts_ms = (col.sched.day_cutoff - SECONDS_PER_DAY) * 1000
    placeholders = ",".join("?" for _ in STUDY_REVLOG_TYPES)
    row = col.db.first(
        f"select count(), coalesce(sum(time), 0) from revlog "  # noqa: S608 (placeholders only)
        f"where id > ? and type in ({placeholders})",
        day_starts_ms,
        *STUDY_REVLOG_TYPES,
    )
    if row is None:
        return 0, 0
    count, milliseconds = row
    return int(count), round(int(milliseconds) / 60_000)


def _deck_due(node: DeckTreeNode) -> DeckDue:
    return DeckDue(
        id=int(node.deck_id),
        name=node.name,
        new=int(node.new_count),
        learning=int(node.learn_count),
        review=int(node.review_count),
        subdecks=_subdeck_count(node),
    )


def _subdeck_count(node: DeckTreeNode) -> int:
    count = 0
    pending = list(node.children)
    # Terminates: each pass removes one node, and a deck tree is finite.
    while pending:
        child = pending.pop()
        count += 1
        pending.extend(child.children)
    return count


def _is_empty_default(node: DeckTreeNode) -> bool:
    return int(node.deck_id) == DEFAULT_DECK_ID and int(node.total_including_children) == 0


def _top_level_id(col: Collection, deck_id: DeckId, decks: tuple[DeckDue, ...]) -> int | None:
    name = col.decks.name_if_exists(deck_id)
    if name is None:
        return None
    top_name = name.split("::", 1)[0]
    return next((deck.id for deck in decks if deck.name == top_name), None)
