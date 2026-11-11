"""Shared fixtures: collections opened fresh for each test and closed after it.

The private collections are copied into the test's temporary folder first, so
no test can change the built fixture another test reads.
"""

from __future__ import annotations

import shutil
from collections.abc import Iterator
from pathlib import Path

import pytest
from anki.collection import Collection

PRIVATE_FIXTURES = Path(__file__).resolve().parent.parent / "fixtures" / "private"
BUILD_HINT = "build it with scripts/build_fixtures.py (README, 'Test fixtures')"


def _open_private_copy(name: str, tmp_path: Path) -> Iterator[Collection]:
    source = PRIVATE_FIXTURES / name / "collection.anki2"
    if not source.is_file():
        pytest.skip(f"fixtures/private/{name} is missing; {BUILD_HINT}")
    copy = tmp_path / name / "collection.anki2"
    copy.parent.mkdir(parents=True)
    shutil.copyfile(source, copy)
    collection = Collection(str(copy))
    try:
        yield collection
    finally:
        collection.close()


@pytest.fixture
def collection(tmp_path: Path) -> Iterator[Collection]:
    """A new, empty collection: Anki's stock note types and the Default deck."""
    path = tmp_path / "new" / "collection.anki2"
    path.parent.mkdir(parents=True)
    opened = Collection(str(path))
    try:
        yield opened
    finally:
        opened.close()


@pytest.fixture
def anatomy_collection(tmp_path: Path) -> Iterator[Collection]:
    """The USU Official Anatomy Deck, as a student's freshly imported collection."""
    yield from _open_private_copy("anatomy", tmp_path)


@pytest.fixture
def personal_collection(tmp_path: Path) -> Iterator[Collection]:
    """A real profile's collection: decks the add-on must never touch."""
    yield from _open_private_copy("personal", tmp_path)
