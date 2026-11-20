"""Changes a student makes by hand from a card's menu: delete, move, and take one back.

Deleting is the only thing in the add-on that removes anything, and only on
an explicit request: the clean-up never deletes, it turns cards off. A note is
deleted whole, with every card made from it, because Anki would make a deleted
card again the next time its note was saved.

Each change is one named undo step in Anki, and the name is handed back to the
screen. `undo_change` takes the name and undoes only if that step is still the
last one, so an Undo button can never take back something else.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from anki.cards import CardId
from anki.collection import Collection, OpChanges
from anki.decks import DeckId
from anki.notes import NoteId

MAX_DELETE_NOTES = 1000
MAX_MOVE_CARDS = 5000
MAX_UNDO_LABEL_CHARS = 200
_CHUNK = 500


class ActionError(ValueError):
    """A change that can't be made, with the reason."""


@dataclass(frozen=True)
class NoteCount:
    """Notes that exist among the ones asked about, and every card made from them."""

    notes: int
    cards: int


def count_notes(col: Collection, note_ids: Sequence[int]) -> NoteCount:
    """What deleting those notes would remove. Ids that don't exist count for nothing."""
    if col.db is None:
        raise RuntimeError("the collection is closed")
    _check(note_ids, MAX_DELETE_NOTES, "note")
    ordered = sorted(set(note_ids))
    notes = cards = 0
    for start in range(0, len(ordered), _CHUNK):
        chunk = ordered[start : start + _CHUNK]
        placeholders = ",".join("?" for _ in chunk)
        notes += int(
            col.db.scalar(f"select count() from notes where id in ({placeholders})", *chunk)  # noqa: S608
        )
        cards += int(
            col.db.scalar(f"select count() from cards where nid in ({placeholders})", *chunk)  # noqa: S608
        )
    return NoteCount(notes, cards)


def delete_notes(col: Collection, note_ids: Sequence[int]) -> tuple[OpChanges, NoteCount, str]:
    """Delete notes and all their cards, as one undo step. Returns what went and the step's name."""
    counted = count_notes(col, note_ids)
    if counted.notes == 0:
        raise ActionError("those cards are already gone")
    label = f"Delete {counted.notes} {'note' if counted.notes == 1 else 'notes'}"
    position = col.add_custom_undo_entry(label)
    col.remove_notes([NoteId(note_id) for note_id in sorted(set(note_ids))])
    return col.merge_undo_entries(position), counted, label


def move_cards(
    col: Collection, card_ids: Sequence[int], deck_id: int
) -> tuple[OpChanges, int, str, str]:
    """Move cards to a deck, as one undo step.

    Returns the cards moved, the deck's full name, and the step's name.
    """
    _check(card_ids, MAX_MOVE_CARDS, "card")
    deck = col.decks.get(DeckId(deck_id), default=False)
    if deck is None:
        raise ActionError(f"no deck with id {deck_id}")
    if deck["dyn"]:
        raise ActionError("cards can't be moved into a filtered deck; choose its home deck")
    name = str(deck["name"])
    label = f"Move cards to {name.split('::')[-1]}"
    position = col.add_custom_undo_entry(label)
    moved = col.set_deck([CardId(card_id) for card_id in sorted(set(card_ids))], deck_id)
    return col.merge_undo_entries(position), int(moved.count), name, label


def undo_change(col: Collection, label: str) -> OpChanges:
    """Undo the last step in Anki, if it is still the one called `label`."""
    if not isinstance(label, str) or not 0 < len(label) <= MAX_UNDO_LABEL_CHARS:
        raise ActionError("name the change to undo")
    if col.undo_status().undo != label:
        raise ActionError(
            "Something else changed after that, so it can't be undone from here. "
            "Use Edit > Undo in Anki."
        )
    return col.undo().changes


def _check(ids: Sequence[int], maximum: int, what: str) -> None:
    if not 1 <= len(ids) <= maximum:
        raise ActionError(f"give 1 to {maximum} {what}s, got {len(ids)}")
