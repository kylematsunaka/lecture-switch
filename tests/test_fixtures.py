"""Checks on the private fixtures themselves.

Later phases rely on these facts about real decks; if a rebuilt fixture stops
meeting them, the failure should point here rather than at the feature using it.
"""

from __future__ import annotations

import pytest
from anki.collection import Collection

pytestmark = pytest.mark.private_fixture


def test_anatomy_deck_has_notes_under_an_anatomy_deck(anatomy_collection: Collection) -> None:
    assert anatomy_collection.note_count() > 0
    deck_names = [entry.name for entry in anatomy_collection.decks.all_names_and_ids()]
    assert any("anatomy" in name.lower() for name in deck_names), deck_names


def test_every_anatomy_note_has_a_unique_guid(anatomy_collection: Collection) -> None:
    # Packs identify notes by GUID, so a blank or repeated one would make a
    # session switch the wrong card on.
    assert anatomy_collection.db is not None
    guids = anatomy_collection.db.list("select guid from notes")
    assert all(isinstance(guid, str) and guid for guid in guids)
    assert len(set(guids)) == len(guids)


def test_personal_collection_opens_with_its_notes(personal_collection: Collection) -> None:
    assert personal_collection.note_count() > 0
