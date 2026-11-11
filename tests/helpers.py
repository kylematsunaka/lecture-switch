"""Builders for test data, shared across test modules."""

from __future__ import annotations

from pathlib import Path

from anki.cards import CardId
from anki.collection import Collection
from anki.notes import Note


def make_collection(path: Path, fronts: list[str], deck_name: str = "Test Deck") -> None:
    """Create a collection at `path` holding one Basic note per front."""
    path.parent.mkdir(parents=True, exist_ok=True)
    collection = Collection(str(path))
    try:
        for front in fronts:
            add_basic(collection, front, f"back of {front}", deck_name)
    finally:
        collection.close()


def add_basic(collection: Collection, front: str, back: str, deck_name: str) -> Note:
    """Add a Basic note to `deck_name` (created if missing) and return it."""
    notetype = collection.models.by_name("Basic")
    assert notetype is not None, "a new collection always has the Basic notetype"
    deck_id = collection.decks.id(deck_name)
    assert deck_id is not None
    note = collection.new_note(notetype)
    note["Front"] = front
    note["Back"] = back
    collection.add_note(note, deck_id)
    return note


def add_cloze(collection: Collection, text: str, deck_name: str) -> Note:
    notetype = collection.models.by_name("Cloze")
    assert notetype is not None, "a new collection always has the Cloze notetype"
    deck_id = collection.decks.id(deck_name)
    assert deck_id is not None
    note = collection.new_note(notetype)
    note["Text"] = text
    collection.add_note(note, deck_id)
    return note


def deck_id(collection: Collection, name: str) -> int:
    found = collection.decks.id_for_name(name)
    assert found is not None, f"no deck named {name}"
    return int(found)


def card_ids(collection: Collection, note: Note) -> list[CardId]:
    return [card.id for card in note.cards()]
