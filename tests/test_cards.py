from __future__ import annotations

import pytest
from anki.collection import Collection
from anki.consts import (
    QUEUE_TYPE_DAY_LEARN_RELEARN,
    QUEUE_TYPE_LRN,
    QUEUE_TYPE_MANUALLY_BURIED,
    QUEUE_TYPE_NEW,
    QUEUE_TYPE_REV,
    QUEUE_TYPE_SUSPENDED,
)

from helpers import add_basic, add_cloze, card_ids, deck_id
from lecture_switch.cards import (
    MAX_RESULTS,
    MAX_TEXT_CHARS,
    CardSearchError,
    card_state,
    card_states,
    first_image,
    plain_text,
    search_cards,
    set_suspended,
)


class TestPlainText:
    def test_strips_html_and_resolves_cloze_with_and_without_hints(self) -> None:
        html = "The <b>{{c1::radial::nerve}}</b> nerve runs with {{c2::the profunda}}."
        assert plain_text(html) == "The radial nerve runs with the profunda."

    def test_shortens_long_text_with_an_ellipsis(self) -> None:
        text = plain_text("x" * (MAX_TEXT_CHARS + 50))
        assert len(text) == MAX_TEXT_CHARS
        assert text.endswith("…")


class TestFirstImage:
    def test_finds_the_media_filename(self) -> None:
        assert first_image('<div><img class="x" src="plexus 1.jpg"></div>') == "plexus 1.jpg"

    @pytest.mark.parametrize(
        "html",
        [
            "no image here",
            '<img src="../secret.png">',
            '<img src="http://example.com/a.png">',
            '<img src="folder/a.png">',
            '<img src="a.png?x=1">',
        ],
    )
    def test_never_returns_a_path_or_url(self, html: str) -> None:
        assert first_image(html) is None


@pytest.mark.parametrize(
    ("queue", "card_type", "state"),
    [
        (QUEUE_TYPE_NEW, 0, "new"),
        (QUEUE_TYPE_LRN, 1, "learning"),
        (QUEUE_TYPE_DAY_LEARN_RELEARN, 3, "learning"),
        (QUEUE_TYPE_REV, 2, "review"),
        (QUEUE_TYPE_SUSPENDED, 2, "suspended"),
        (QUEUE_TYPE_MANUALLY_BURIED, 2, "buried"),
        (4, 0, "new"),
    ],
)
def test_card_state_uses_the_words_a_student_would(queue: int, card_type: int, state: str) -> None:
    assert card_state(queue, card_type) == state


class TestSearchCards:
    def test_finds_by_text_and_reports_the_total(self, collection: Collection) -> None:
        add_basic(collection, "Brachial plexus roots", "C5 to T1", "Anatomy")
        add_basic(collection, "Femoral nerve roots", "L2 to L4", "Anatomy")
        results = search_cards(collection, "plexus", "all", None, 50)
        assert results.total == 1
        card = results.cards[0]
        assert (card.question, card.answer, card.deck) == (
            "Brachial plexus roots",
            "C5 to T1",
            "Anatomy",
        )
        assert card.state == "new"

    def test_matches_the_students_words_literally(self, collection: Collection) -> None:
        add_basic(collection, "a*b", "star", "Deck")
        add_basic(collection, "aXb", "letter", "Deck")
        add_basic(collection, 'deck:"x"', "syntax", "Deck")
        assert [c.answer for c in search_cards(collection, "a*b", "all", None, 50).cards] == [
            "star"
        ]
        found = search_cards(collection, 'deck:"x"', "all", None, 50).cards
        assert [c.answer for c in found] == ["syntax"]

    def test_filters_by_state(self, collection: Collection) -> None:
        kept = add_basic(collection, "kept", "a", "Deck")
        paused = add_basic(collection, "paused", "a", "Deck")
        collection.sched.suspend_cards(card_ids(collection, paused))
        collection.sched.set_due_date(card_ids(collection, kept), "0")
        assert [c.question for c in search_cards(collection, "", "suspended", None, 50).cards] == [
            "paused"
        ]
        assert [c.question for c in search_cards(collection, "", "due", None, 50).cards] == ["kept"]
        assert search_cards(collection, "", "new", None, 50).total == 0
        assert search_cards(collection, "", "all", None, 50).total == 2

    def test_a_deck_filter_includes_its_subdecks(self, collection: Collection) -> None:
        add_basic(collection, "in parent", "a", "Anatomy")
        add_basic(collection, "in child", "a", "Anatomy::Upper limb")
        add_basic(collection, "elsewhere", "a", "Physiology")
        results = search_cards(collection, "", "all", deck_id(collection, "Anatomy"), 50)
        assert sorted(c.question for c in results.cards) == ["in child", "in parent"]

    def test_limits_what_is_shown_but_counts_everything(self, collection: Collection) -> None:
        for index in range(5):
            add_basic(collection, f"q{index}", "a", "Deck")
        results = search_cards(collection, "", "all", None, 2)
        assert results.total == 5
        assert [c.question for c in results.cards] == ["q0", "q1"]

    def test_shows_cloze_text_with_the_answers_filled_in(self, collection: Collection) -> None:
        add_cloze(collection, "{{c1::Deltoid}} abducts the arm", "Deck")
        assert search_cards(collection, "", "all", None, 50).cards[0].question == (
            "Deltoid abducts the arm"
        )

    @pytest.mark.parametrize(
        ("text", "state", "deck", "limit", "message"),
        [
            ("", "all", None, 0, "limit"),
            ("", "all", None, MAX_RESULTS + 1, "limit"),
            ("", "mastered", None, 10, "state"),
            ("x" * 201, "all", None, 10, "search text"),
            ("", "all", 999_999, 10, "no deck"),
        ],
    )
    def test_rejects_a_bad_request(
        self,
        collection: Collection,
        text: str,
        state: str,
        deck: int | None,
        limit: int,
        message: str,
    ) -> None:
        with pytest.raises(CardSearchError, match=message):
            search_cards(collection, text, state, deck, limit)


class TestSetSuspended:
    def test_suspends_and_unsuspends(self, collection: Collection) -> None:
        note = add_basic(collection, "q", "a", "Deck")
        ids = card_ids(collection, note)
        set_suspended(collection, ids, suspended=True)
        assert search_cards(collection, "", "suspended", None, 50).total == 1
        set_suspended(collection, ids, suspended=False)
        assert search_cards(collection, "", "suspended", None, 50).total == 0

    def test_needs_at_least_one_card(self, collection: Collection) -> None:
        with pytest.raises(CardSearchError, match="card ids"):
            set_suspended(collection, [], suspended=True)


class TestCardStates:
    def test_reports_each_cards_state_and_skips_missing_ids(self, collection: Collection) -> None:
        note = add_basic(collection, "q", "a", "Deck")
        ids = card_ids(collection, note)
        collection.sched.suspend_cards(ids)
        assert card_states(collection, [*ids, 999]) == {int(ids[0]): "suspended"}

    def test_needs_at_least_one_card(self, collection: Collection) -> None:
        with pytest.raises(CardSearchError, match="card ids"):
            card_states(collection, [])


@pytest.mark.private_fixture
def test_anatomy_cards_carry_their_images(anatomy_collection: Collection) -> None:
    results = search_cards(anatomy_collection, "", "all", None, MAX_RESULTS)
    assert results.total > MAX_RESULTS
    images = [card.image for card in results.cards if card.image]
    assert images, "the anatomy deck is photo-based; some cards should carry an image"
    assert all("/" not in name for name in images)
