from __future__ import annotations

import time

import pytest
from anki.collection import Collection
from anki.decks import DeckId

from helpers import add_basic, card_ids, deck_id
from lecture_switch.home import DeckDue, build_home, studied_today, suggest_deck


def deck(deck_id: int, name: str, due: int) -> DeckDue:
    return DeckDue(id=deck_id, name=name, new=due, learning=0, review=0, subdecks=0)


class TestSuggestDeck:
    def test_prefers_the_current_deck_while_it_has_cards_due(self) -> None:
        decks = (deck(1, "Big", 50), deck(2, "Small", 3))
        assert suggest_deck(decks, current_top_id=2) == 2

    def test_falls_back_to_the_most_due_when_the_current_deck_is_done(self) -> None:
        decks = (deck(1, "Big", 50), deck(2, "Small", 0))
        assert suggest_deck(decks, current_top_id=2) == 1

    def test_suggests_nothing_when_nothing_is_due(self) -> None:
        assert suggest_deck((deck(1, "A", 0), deck(2, "B", 0)), current_top_id=None) is None

    def test_suggests_nothing_without_decks(self) -> None:
        assert suggest_deck((), current_top_id=None) is None


class TestBuildHome:
    def test_a_new_collection_has_no_decks_and_nothing_to_study(
        self, collection: Collection
    ) -> None:
        home = build_home(collection)
        assert home.decks == ()
        assert home.suggested_deck_id is None
        assert home.total_cards == 0

    def test_decks_are_ordered_by_what_is_due(self, collection: Collection) -> None:
        add_basic(collection, "q1", "a1", "Alpha")
        for index in range(3):
            add_basic(collection, f"q{index}", "a", "Beta")
        home = build_home(collection)
        assert [d.name for d in home.decks] == ["Beta", "Alpha"]
        assert [d.new for d in home.decks] == [3, 1]
        assert home.suggested_deck_id == deck_id(collection, "Beta")
        assert home.total_cards == 4

    def test_the_selected_deck_wins_while_it_has_cards_due(self, collection: Collection) -> None:
        add_basic(collection, "q1", "a1", "Alpha")
        for index in range(3):
            add_basic(collection, f"q{index}", "a", "Beta")
        collection.decks.select(DeckId(deck_id(collection, "Alpha")))
        assert build_home(collection).suggested_deck_id == deck_id(collection, "Alpha")

    def test_a_selected_subdeck_suggests_its_top_level_deck(self, collection: Collection) -> None:
        add_basic(collection, "q", "a", "Anatomy::Upper limb::Brachial plexus")
        for index in range(3):
            add_basic(collection, f"q{index}", "a", "Other")
        subdeck = deck_id(collection, "Anatomy::Upper limb::Brachial plexus")
        collection.decks.select(DeckId(subdeck))
        home = build_home(collection)
        assert home.suggested_deck_id == deck_id(collection, "Anatomy")
        anatomy = next(d for d in home.decks if d.name == "Anatomy")
        assert anatomy.subdecks == 2

    def test_suspended_cards_are_not_due(self, collection: Collection) -> None:
        note = add_basic(collection, "q", "a", "Alpha")
        collection.sched.suspend_cards(card_ids(collection, note))
        home = build_home(collection)
        assert home.decks[0].due == 0
        assert home.suggested_deck_id is None


class TestStudiedToday:
    def insert_review(self, collection: Collection, *, at_ms: int, ms: int, kind: int) -> None:
        note = add_basic(collection, f"q{at_ms}", "a", "Alpha")
        assert collection.db is not None
        collection.db.execute(
            "insert into revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type)"
            " values (?, ?, -1, 3, 1, 0, 2500, ?, ?)",
            at_ms,
            card_ids(collection, note)[0],
            ms,
            kind,
        )

    def test_counts_todays_reviews_and_rounds_minutes(self, collection: Collection) -> None:
        now_ms = int(time.time() * 1000)
        self.insert_review(collection, at_ms=now_ms, ms=60_000, kind=1)
        self.insert_review(collection, at_ms=now_ms + 1, ms=30_000, kind=0)
        assert studied_today(collection) == (2, 2)

    @pytest.mark.parametrize("kind", [4, 5])
    def test_ignores_reschedules(self, collection: Collection, kind: int) -> None:
        self.insert_review(collection, at_ms=int(time.time() * 1000), ms=1000, kind=kind)
        assert studied_today(collection) == (0, 0)

    def test_ignores_yesterday(self, collection: Collection) -> None:
        two_days_ago = int((time.time() - 2 * 86_400) * 1000)
        self.insert_review(collection, at_ms=two_days_ago, ms=60_000, kind=1)
        assert studied_today(collection) == (0, 0)


@pytest.mark.private_fixture
def test_the_anatomy_deck_shows_as_one_deck_with_subdecks(anatomy_collection: Collection) -> None:
    home = build_home(anatomy_collection)
    assert home.decks, "the anatomy deck should appear on the Study tab"
    assert sum(d.subdecks for d in home.decks) > 0
    assert home.suggested_deck_id in {d.id for d in home.decks}
