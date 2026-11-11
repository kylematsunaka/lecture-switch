from __future__ import annotations

import pytest
from anki.collection import Collection
from anki.decks import DeckId

from helpers import add_basic, deck_id
from lecture_switch.pace import PaceError, read_pace, save_pace


@pytest.fixture
def anatomy(collection: Collection) -> int:
    add_basic(collection, "q", "a", "Anatomy")
    return deck_id(collection, "Anatomy")


class TestReadPace:
    def test_reads_the_presets_limits_without_retention_while_fsrs_is_off(
        self, collection: Collection, anatomy: int
    ) -> None:
        pace = read_pace(collection, anatomy)
        assert pace.preset_name == "Default"
        assert (pace.new_per_day, pace.reviews_per_day) == (20, 200)
        assert pace.retention is None

    def test_counts_the_other_decks_a_change_would_move(
        self, collection: Collection, anatomy: int
    ) -> None:
        add_basic(collection, "q", "a", "Physiology")
        # Default deck, Anatomy and Physiology all use the Default preset.
        assert read_pace(collection, anatomy).other_decks_sharing == 2

    def test_reads_retention_while_fsrs_is_on(self, collection: Collection, anatomy: int) -> None:
        collection.set_config("fsrs", True)
        retention = read_pace(collection, anatomy).retention
        assert retention is not None
        assert 0.7 <= retention <= 0.99


class TestSavePace:
    def test_writes_the_limits(self, collection: Collection, anatomy: int) -> None:
        saved = save_pace(collection, anatomy, new_per_day=35, reviews_per_day=500, retention=None)
        assert (saved.new_per_day, saved.reviews_per_day) == (35, 500)
        assert read_pace(collection, anatomy).new_per_day == 35

    def test_writes_retention_while_fsrs_is_on(self, collection: Collection, anatomy: int) -> None:
        collection.set_config("fsrs", True)
        saved = save_pace(collection, anatomy, new_per_day=20, reviews_per_day=200, retention=0.853)
        assert saved.retention == 0.85

    @pytest.mark.parametrize(
        ("fsrs", "new", "reviews", "retention", "message"),
        [
            (False, -1, 200, None, "new cards a day"),
            (False, 20, 10_000, None, "reviews a day"),
            (False, 20, 200, 0.9, "only when FSRS is on"),
            (True, 20, 200, None, "retention must be"),
            (True, 20, 200, 0.5, "retention must be"),
            (True, 20, 200, 1.0, "retention must be"),
        ],
    )
    def test_rejects_values_out_of_range(
        self,
        collection: Collection,
        anatomy: int,
        fsrs: bool,
        new: int,
        reviews: int,
        retention: float | None,
        message: str,
    ) -> None:
        collection.set_config("fsrs", fsrs)
        with pytest.raises(PaceError, match=message):
            save_pace(collection, anatomy, new, reviews, retention)
        assert read_pace(collection, anatomy).new_per_day == 20

    def test_refuses_a_missing_deck(self, collection: Collection) -> None:
        with pytest.raises(PaceError, match="no deck"):
            read_pace(collection, 999_999)

    def test_refuses_a_filtered_deck(self, collection: Collection, anatomy: int) -> None:
        filtered = collection.sched.get_or_create_filtered_deck(deck_id=DeckId(0))
        filtered.name = "Cram"
        filtered.config.search_terms[0].search = "deck:Anatomy"
        created = collection.sched.add_or_update_filtered_deck(filtered)
        with pytest.raises(PaceError, match="filtered deck"):
            read_pace(collection, int(created.id))
