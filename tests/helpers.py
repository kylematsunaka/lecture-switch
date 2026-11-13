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


def add_note(col: Collection, notetype_name: str, deck_name: str, fields: dict[str, str]) -> Note:
    """Add a note of any type, with fields given by name."""
    notetype = col.models.by_name(notetype_name)
    assert notetype is not None, f"no note type named {notetype_name}"
    note = col.new_note(notetype)
    for name, value in fields.items():
        note[name] = value
    target = col.decks.id(deck_name)
    assert target is not None
    col.add_note(note, target)
    return note


LABEL_TYPE = "Cadaver Anatomy"


def add_label_notetype(col: Collection, labels: int = 3) -> None:
    """A picture with one card per label, the way the USU anatomy deck builds them.

    Each card's front sits inside {{#N}}...{{/N}} with an id link outside it, so
    a card whose label is empty still exists but shows nothing.
    """
    notetype = col.models.new(LABEL_TYPE)
    for name in ["Title", "OccludedImage", *[str(n) for n in range(1, labels + 1)], "ankihub_id"]:
        col.models.add_field(notetype, col.models.new_field(name))
    for number in range(1, labels + 1):
        template = col.models.new_template(str(number))
        link = "{{#ankihub_id}}<a href='x'>{{ankihub_id}}</a>{{/ankihub_id}}"
        template["qfmt"] = (
            f"{{{{#{number}}}}}{{{{Title}}}}{{{{OccludedImage}}}}{{{{/{number}}}}}{link}"
        )
        template["afmt"] = f"{{{{Title}}}}<b>{{{{{number}}}}}</b>{{{{OccludedImage}}}}{link}"
        col.models.add_template(notetype, template)
    col.models.add(notetype)


def add_picture(col: Collection, deck_name: str, title: str, labels: list[str]) -> Note:
    """A label note: one card per entry of `labels`, blank entries included."""
    fields = {"Title": title, "OccludedImage": f'<img src="{title}.jpg">', "ankihub_id": "id-1"}
    fields.update({str(index + 1): label for index, label in enumerate(labels)})
    return add_note(col, LABEL_TYPE, deck_name, fields)


def suspended_ids(col: Collection) -> set[int]:
    assert col.db is not None
    return {int(card) for card in col.db.list("select id from cards where queue = -1")}


def cards_by_ordinal(col: Collection, note: Note) -> dict[int, int]:
    return {card.ord: int(card.id) for card in note.cards()}
