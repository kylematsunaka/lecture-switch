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
    GroupResults,
    card_state,
    card_states,
    first_image,
    plain_text,
    search_groups,
    set_suspended,
)


def search(
    col: Collection,
    text: str = "",
    state: str = "all",
    deck: int | None = None,
    limit: int = 50,
    kind: str = "all",
) -> GroupResults:
    return search_groups(col, text, state, kind, deck, limit)


def add_note(col: Collection, notetype_name: str, deck_name: str, fields: dict[str, str]) -> int:
    notetype = col.models.by_name(notetype_name)
    assert notetype is not None
    note = col.new_note(notetype)
    for name, value in fields.items():
        note[name] = value
    col.add_note(note, col.decks.id(deck_name))  # type: ignore[arg-type]
    return int(note.id)


def add_occlusion_notetype(col: Collection) -> None:
    """The field layout Image Occlusion Enhanced uses: one note per mask."""
    notetype = col.models.new("Image Occlusion Enhanced")
    for name in ["ID (hidden)", "Header", "Image", "Question Mask", "Answer Mask"]:
        col.models.add_field(notetype, col.models.new_field(name))
    template = col.models.new_template("IO Card")
    template["qfmt"] = "{{Image}}{{Question Mask}}"
    template["afmt"] = "{{Image}}{{Answer Mask}}"
    col.models.add_template(notetype, template)
    col.models.add(notetype)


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


class TestSearchGroups:
    def test_finds_by_text_and_reports_the_totals(self, collection: Collection) -> None:
        add_basic(collection, "Brachial plexus roots", "C5 to T1", "Anatomy")
        add_basic(collection, "Femoral nerve roots", "L2 to L4", "Anatomy")
        results = search(collection, "plexus")
        assert (results.total_groups, results.total_cards, results.complete) == (1, 1, True)
        group = results.groups[0]
        assert (group.question, group.answer, group.deck, group.kind) == (
            "Brachial plexus roots",
            "C5 to T1",
            "Anatomy",
            "basic",
        )
        assert group.states == {"new": 1}

    def test_matches_the_students_words_literally(self, collection: Collection) -> None:
        add_basic(collection, "a*b", "star", "Deck")
        add_basic(collection, "aXb", "letter", "Deck")
        add_basic(collection, 'deck:"x"', "syntax", "Deck")
        assert [g.answer for g in search(collection, "a*b").groups] == ["star"]
        assert [g.answer for g in search(collection, 'deck:"x"').groups] == ["syntax"]

    def test_filters_by_state(self, collection: Collection) -> None:
        kept = add_basic(collection, "kept", "a", "Deck")
        paused = add_basic(collection, "paused", "a", "Deck")
        collection.sched.suspend_cards(card_ids(collection, paused))
        collection.sched.set_due_date(card_ids(collection, kept), "0")
        assert [g.question for g in search(collection, state="suspended").groups] == ["paused"]
        due = search(collection, state="due").groups
        assert [g.question for g in due] == ["kept"]
        assert due[0].due == 1
        assert search(collection, state="new").total_groups == 0
        assert search(collection).total_groups == 2

    def test_filters_by_review_and_buried(self, collection: Collection) -> None:
        add_basic(collection, "fresh", "a", "Deck")
        seen = add_basic(collection, "seen", "a", "Deck")
        hidden = add_basic(collection, "hidden", "a", "Deck")
        paused = add_basic(collection, "paused", "a", "Deck")
        collection.sched.set_due_date(card_ids(collection, seen), "5")
        collection.sched.set_due_date(card_ids(collection, paused), "5")
        collection.sched.suspend_cards(card_ids(collection, paused))
        collection.sched.bury_cards(card_ids(collection, hidden))
        assert [g.question for g in search(collection, state="review").groups] == ["seen"]
        assert [g.question for g in search(collection, state="buried").groups] == ["hidden"]
        assert search(collection, state="learning").total_groups == 0

    def test_a_deck_filter_includes_its_subdecks(self, collection: Collection) -> None:
        add_basic(collection, "in parent", "a", "Anatomy")
        add_basic(collection, "in child", "a", "Anatomy::Upper limb")
        add_basic(collection, "elsewhere", "a", "Physiology")
        results = search(collection, deck=deck_id(collection, "Anatomy"))
        assert sorted(g.question for g in results.groups) == ["in child", "in parent"]

    def test_groups_come_by_deck_then_question(self, collection: Collection) -> None:
        add_basic(collection, "zeta", "a", "Anatomy::02 Plexus")
        add_basic(collection, "beta", "a", "Anatomy::01 Back")
        add_basic(collection, "alpha", "a", "Anatomy::02 Plexus")
        assert [g.question for g in search(collection).groups] == ["beta", "alpha", "zeta"]

    def test_limits_what_is_shown_but_counts_everything(self, collection: Collection) -> None:
        for index in range(5):
            add_basic(collection, f"q{index}", "a", "Deck")
        results = search(collection, limit=2)
        assert results.total_groups == 5
        assert [g.question for g in results.groups] == ["q0", "q1"]

    def test_a_fill_in_is_one_row_however_many_blanks(self, collection: Collection) -> None:
        add_cloze(collection, "{{c1::Deltoid}} abducts the {{c2::arm}} via {{c3::axillary}}", "D")
        results = search(collection)
        assert results.total_groups == 1
        group = results.groups[0]
        assert (group.kind, group.question, len(group.card_ids)) == (
            "cloze",
            "Deltoid abducts the arm via axillary",
            3,
        )

    def test_forward_and_reverse_are_one_row(self, collection: Collection) -> None:
        note_id = add_note(
            collection, "Basic (and reversed card)", "Deck", {"Front": "Radial", "Back": "C5"}
        )
        results = search(collection)
        assert results.total_groups == 1
        assert results.groups[0].note_ids == (note_id,)
        assert len(results.groups[0].card_ids) == 2

    def test_exact_copies_are_one_row_that_counts_them(self, collection: Collection) -> None:
        first = add_basic(collection, "Roots of plexus", "C5-T1", "Anatomy")
        second = add_basic(collection, "roots of plexus", "c5-t1", "Physiology")
        add_basic(collection, "Roots of plexus", "something else", "Anatomy")
        groups = search(collection).groups
        assert len(groups) == 2
        copied = next(g for g in groups if g.copies == 2)
        assert copied.note_ids == (first.id, second.id)
        assert len(copied.card_ids) == 2

    def test_an_occlusion_set_is_one_row_per_picture(self, collection: Collection) -> None:
        add_occlusion_notetype(collection)
        for mask in (1, 2, 3):
            add_note(
                collection,
                "Image Occlusion Enhanced",
                "Anatomy::Back",
                {
                    "ID (hidden)": f"abc123-ao-{mask}",
                    "Header": "Muscles of the back",
                    "Image": '<img src="back.jpg">',
                    "Question Mask": f'<img src="abc123-ao-{mask}-Q.svg">',
                },
            )
        add_basic(collection, "Trapezius action", "Elevates scapula", "Anatomy::Back")
        results = search(collection, kind="picture")
        assert results.total_groups == 1
        group = results.groups[0]
        assert (group.question, group.image, group.copies, group.occlusion) == (
            "Muscles of the back",
            "back.jpg",
            1,
            True,
        )
        assert len(group.note_ids) == 3
        assert search(collection, kind="basic").total_groups == 1

    def test_a_picture_with_no_text_is_a_picture(self, collection: Collection) -> None:
        add_basic(collection, '<img src="plexus.png">', "Musculocutaneous", "Deck")
        group = search(collection).groups[0]
        assert (group.kind, group.image, group.question) == ("picture", "plexus.png", "")
        assert group.answer == "Musculocutaneous"

    def test_a_tag_filter_covers_child_tags(self, collection: Collection) -> None:
        tagged = add_basic(collection, "trapezius", "back", "Deck")
        tagged.tags = ["Anatomy::Back"]
        collection.update_note(tagged)
        add_basic(collection, "untagged", "back", "Deck")

        results = search_groups(collection, "", "all", "all", None, 50, tag="Anatomy")

        assert [group.question for group in results.groups] == ["trapezius"]
        with pytest.raises(CardSearchError, match="tag"):
            search_groups(collection, "", "all", "all", None, 50, tag="two words")

    def test_a_scope_keeps_groups_to_the_cards_inside_it(self, collection: Collection) -> None:
        two_way = add_note(
            collection, "Basic (and reversed card)", "Deck", {"Front": "radial", "Back": "nerve"}
        )
        add_basic(collection, "outside the scope", "back", "Deck")
        forward = collection.find_cards(f"nid:{two_way} card:1")[0]

        results = search_groups(collection, "", "all", "all", None, 50, scope={int(forward)})

        assert [group.card_ids for group in results.groups] == [(int(forward),)]
        assert results.total_cards == 1
        assert search_groups(collection, "", "all", "all", None, 50, scope=set()).total_groups == 0

    @pytest.mark.parametrize(
        ("text", "state", "kind", "deck", "limit", "message"),
        [
            ("", "all", "all", None, 0, "limit"),
            ("", "all", "all", None, MAX_RESULTS + 1, "limit"),
            ("", "mastered", "all", None, 10, "state"),
            ("", "all", "video", None, 10, "kind"),
            ("x" * 201, "all", "all", None, 10, "search text"),
            ("", "all", "all", 999_999, 10, "no deck"),
        ],
    )
    def test_rejects_a_bad_request(
        self,
        collection: Collection,
        text: str,
        state: str,
        kind: str,
        deck: int | None,
        limit: int,
        message: str,
    ) -> None:
        with pytest.raises(CardSearchError, match=message):
            search_groups(collection, text, state, kind, deck, limit)


class TestSetSuspended:
    def test_suspends_and_unsuspends(self, collection: Collection) -> None:
        note = add_basic(collection, "q", "a", "Deck")
        ids = card_ids(collection, note)
        set_suspended(collection, ids, suspended=True)
        assert search(collection, state="suspended").total_cards == 1
        set_suspended(collection, ids, suspended=False)
        assert search(collection, state="suspended").total_cards == 0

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
def test_anatomy_collapses_into_far_fewer_rows(anatomy_collection: Collection) -> None:
    results = search(anatomy_collection, "brachial plexus", limit=MAX_RESULTS)
    # 1,077 matching cards, but a student sees each picture and question once.
    assert results.total_cards > 1000
    assert results.total_groups < 50
    pictures = [group for group in results.groups if group.kind == "picture"]
    assert pictures, "the anatomy deck is photo-based; some rows should be pictures"
    assert all(group.image and "/" not in group.image for group in pictures)
    assert not any("image-occlusion:" in group.question for group in results.groups)
