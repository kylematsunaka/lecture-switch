"""The Decks tab: every deck as a folder tree, and a switch that turns a lesson on or off.

A deck is "on" while any of its cards can be studied. Switching it off suspends
its cards. Switching it back on unsuspends them, except the cards that were
already suspended when it went off, so a leech the student parked stays parked.
That list lives in the collection's config, so it syncs with the collection.
A deck that arrived suspended has no list, so turning it on unsuspends all of it.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final

from anki.collection import Collection, OpChanges
from anki.consts import QUEUE_TYPE_SUSPENDED
from anki.decks import DeckId
from anki.decks_pb2 import DeckTreeNode

from . import switching
from .home import DEFAULT_DECK_ID

# Collection config: {deck id as text: [ids of cards suspended before it went off]}.
OFF_KEY: Final = "lectureSwitchOff"
MAX_KEPT_PER_DECK = 50_000


class DeckError(ValueError):
    """A switch request for a deck that can't be switched."""


@dataclass(frozen=True)
class DeckEntry:
    """One deck, in Anki's order (each parent before its children).

    Due counts include subdecks and Anki's daily limits, as Anki's deck list
    shows them. Card counts are given for the deck alone and with subdecks.
    """

    id: int
    name: str
    parent_id: int | None
    filtered: bool
    new: int
    learning: int
    review: int
    own_cards: int
    own_active: int
    cards: int
    active: int

    @property
    def due(self) -> int:
        return self.new + self.learning + self.review


def build_deck_tree(col: Collection) -> tuple[DeckEntry, ...]:
    """Every deck except an empty Default, parents first, with counts filled in."""
    tree = col.sched.deck_due_tree()
    if tree is None:
        raise RuntimeError("Anki returned no deck tree for this collection")
    counts = _card_counts(col)
    flat = _flatten(tree)
    totals = _subtree_totals(flat, counts)
    return tuple(
        DeckEntry(
            id=deck_id,
            name=_full_name(col, deck_id),
            parent_id=parent_id,
            filtered=bool(node.filtered),
            new=int(node.new_count),
            learning=int(node.learn_count),
            review=int(node.review_count),
            own_cards=counts.get(deck_id, (0, 0))[0],
            own_active=counts.get(deck_id, (0, 0))[1],
            cards=totals[deck_id][0],
            active=totals[deck_id][1],
        )
        for node, deck_id, parent_id in flat
    )


def switch_deck(
    col: Collection, deck_id: int, on: bool, with_subdecks: bool = True
) -> tuple[OpChanges, int]:
    """Turn a deck's cards on or off, as one undoable step. Returns the cards changed."""
    name = col.decks.name_if_exists(DeckId(deck_id))
    if name is None:
        raise DeckError(f"no deck with id {deck_id}")
    deck = col.decks.get(DeckId(deck_id), default=False)
    if deck is None or deck["dyn"]:
        raise DeckError("a filtered deck can't be switched; switch its home deck")
    deck_ids = (
        [int(each) for each in col.decks.deck_and_child_ids(DeckId(deck_id))]
        if with_subdecks
        else [deck_id]
    )
    record = read_off_record(col)
    leaf = name.split("::")[-1]
    position = col.add_custom_undo_entry(f"Turn {'on' if on else 'off'} {leaf}")
    changed = _turn_on(col, deck_ids, record) if on else _turn_off(col, deck_ids, record)
    col.set_config(OFF_KEY, record, undoable=True)
    return col.merge_undo_entries(position), changed


def only_deck(col: Collection, deck_id: int) -> tuple[OpChanges, int, int, str]:
    """Turn on one lesson or folder and turn off the rest of its top-level deck, as one step.

    This is the usual way to study one lesson: everything else in the course
    goes off, and the lesson and everything under it comes on. Parked cards
    stay parked both ways. Returns the step, the cards turned off, the cards
    turned on, and the step's name in Anki's undo list.
    """
    name = col.decks.name_if_exists(DeckId(deck_id))
    if name is None:
        raise DeckError(f"no deck with id {deck_id}")
    deck = col.decks.get(DeckId(deck_id), default=False)
    if deck is None or deck["dyn"]:
        raise DeckError("a filtered deck can't be switched; switch its home deck")
    parts = name.split("::")
    if len(parts) == 1:
        raise DeckError("this is a whole deck already; pick a lesson or folder inside it")
    top_id = col.decks.id_for_name(parts[0])
    if top_id is None:
        raise DeckError(f'no deck named "{parts[0]}"')
    inside = {int(each) for each in col.decks.deck_and_child_ids(DeckId(deck_id))}
    others = [int(each) for each in col.decks.deck_and_child_ids(top_id) if int(each) not in inside]
    record = read_off_record(col)
    label = f"Turn on only {parts[-1]}"
    position = col.add_custom_undo_entry(label)
    turned_off = _turn_off(col, others, record)
    turned_on = _turn_on(col, sorted(inside), record)
    col.set_config(OFF_KEY, record, undoable=True)
    return col.merge_undo_entries(position), turned_off, turned_on, label


def top_deck_ids(col: Collection, deck_id: int) -> list[int]:
    """The top-level deck holding `deck_id`, and every deck under it."""
    name = col.decks.name_if_exists(DeckId(deck_id))
    if name is None:
        raise DeckError(f"no deck with id {deck_id}")
    top_id = col.decks.id_for_name(name.split("::")[0])
    if top_id is None:
        raise DeckError(f'no deck named "{name.split("::")[0]}"')
    return [int(each) for each in col.decks.deck_and_child_ids(top_id)]


def park_before_off(
    col: Collection, record: dict[str, list[int]], deck_ids: Sequence[int]
) -> set[int]:
    """Remember the cards each deck had suspended already, as a deck switch does before Off.

    Only a deck with cards still on gets a list, and one that has a list keeps
    it. Returns every card any of these decks keeps parked.
    """
    kept: set[int] = set()
    for deck_id in deck_ids:
        key = str(deck_id)
        if key not in record and _cards(col, deck_id, suspended=False):
            record[key] = _cards(col, deck_id, suspended=True)[:MAX_KEPT_PER_DECK]
        kept.update(record.get(key, []))
    return kept


def read_off_record(col: Collection) -> dict[str, list[int]]:
    """The switched-off decks and the cards each had suspended already.

    Anything malformed (a hand edit, another add-on) is dropped rather than
    trusted: the worst case is that a leech gets unsuspended.
    """
    raw = col.get_config(OFF_KEY, default={})
    if not isinstance(raw, dict):
        return {}
    record: dict[str, list[int]] = {}
    for key, value in raw.items():
        if not isinstance(key, str) or not key.isdigit() or not isinstance(value, list):
            continue
        record[key] = [card for card in value if isinstance(card, int)][:MAX_KEPT_PER_DECK]
    return record


def _turn_on(col: Collection, deck_ids: Sequence[int], record: dict[str, list[int]]) -> int:
    to_unsuspend: list[int] = []
    for deck_id in deck_ids:
        kept = set(record.pop(str(deck_id), []))
        to_unsuspend.extend(
            card for card in _cards(col, deck_id, suspended=True) if card not in kept
        )
    switching.unsuspend(col, to_unsuspend)
    return len(to_unsuspend)


def _turn_off(col: Collection, deck_ids: Sequence[int], record: dict[str, list[int]]) -> int:
    to_suspend: list[int] = []
    for deck_id in deck_ids:
        active = _cards(col, deck_id, suspended=False)
        # Only a deck that is on gets a list. One that's already all suspended
        # (switched off before, or shipped that way) keeps what it has, so On
        # later still brings its cards back.
        if active and str(deck_id) not in record:
            record[str(deck_id)] = _cards(col, deck_id, suspended=True)[:MAX_KEPT_PER_DECK]
        to_suspend.extend(active)
    switching.suspend(col, to_suspend)
    return len(to_suspend)


def suspended_cards(col: Collection, deck_id: int) -> list[int]:
    """Suspended cards whose home deck is `deck_id`, subdecks not included."""
    return _cards(col, deck_id, suspended=True)


def _cards(col: Collection, deck_id: int, *, suspended: bool) -> list[int]:
    """Cards whose home deck is `deck_id` (a card in a filtered deck counts at home)."""
    if col.db is None:
        raise RuntimeError("the collection is closed")
    operator = "=" if suspended else "!="
    return [
        int(card)
        for card in col.db.list(
            f"select id from cards where (case when odid != 0 then odid else did end) = ? "  # noqa: S608
            f"and queue {operator} ?",
            deck_id,
            QUEUE_TYPE_SUSPENDED,
        )
    ]


def _card_counts(col: Collection) -> dict[int, tuple[int, int]]:
    """Per home deck: (cards, cards not suspended)."""
    if col.db is None:
        raise RuntimeError("the collection is closed")
    rows = col.db.all(
        "select case when odid != 0 then odid else did end as home, count(), "
        "sum(queue != ?) from cards group by home",
        QUEUE_TYPE_SUSPENDED,
    )
    return {int(home): (int(total), int(active or 0)) for home, total, active in rows}


def _flatten(tree: DeckTreeNode) -> list[tuple[DeckTreeNode, int, int | None]]:
    """(node, id, parent id) in pre-order, without the root or an empty Default."""
    flat: list[tuple[DeckTreeNode, int, int | None]] = []
    pending: list[tuple[DeckTreeNode, int | None]] = [
        (child, None) for child in reversed(tree.children) if not _is_empty_default(child)
    ]
    # Terminates: each pass removes one node, and a deck tree is finite.
    while pending:
        node, parent_id = pending.pop()
        deck_id = int(node.deck_id)
        flat.append((node, deck_id, parent_id))
        pending.extend((child, deck_id) for child in reversed(node.children))
    return flat


def _subtree_totals(
    flat: Sequence[tuple[DeckTreeNode, int, int | None]], counts: dict[int, tuple[int, int]]
) -> dict[int, tuple[int, int]]:
    totals = {deck_id: counts.get(deck_id, (0, 0)) for _, deck_id, _ in flat}
    # Children come after their parent in pre-order, so walking backwards adds
    # each finished subtree into its parent exactly once.
    for _, deck_id, parent_id in reversed(flat):
        if parent_id is None:
            continue
        cards, active = totals[deck_id]
        parent_cards, parent_active = totals[parent_id]
        totals[parent_id] = (parent_cards + cards, parent_active + active)
    return totals


def _full_name(col: Collection, deck_id: int) -> str:
    return col.decks.name(DeckId(deck_id))


def _is_empty_default(node: DeckTreeNode) -> bool:
    return int(node.deck_id) == DEFAULT_DECK_ID and int(node.total_including_children) == 0
