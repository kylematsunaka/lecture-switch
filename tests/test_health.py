from __future__ import annotations

import time

import pytest
from anki.cards import CardId
from anki.collection import Collection

from helpers import (
    add_basic,
    add_cloze,
    add_label_notetype,
    add_note,
    add_picture,
    card_ids,
    cards_by_ordinal,
    suspended_ids,
)
from lecture_switch import health
from lecture_switch.detail import TemplateInfo, card_label, front_shows_nothing, read_templates
from lecture_switch.health import (
    CLEAN_KEY,
    REASON_TAGS,
    HealthError,
    clean_up,
    count_by_reason,
    find_problems,
    pictures_in,
    restore,
)

NO_MEDIA: frozenset[str] = frozenset()


def reasons(col: Collection, media: frozenset[str] | None = NO_MEDIA) -> dict[int, str]:
    report = find_problems(col, media) if media is not None else find_problems(col)
    return {problem.card_id: problem.reason for problem in report.problems}


class TestBlankFront:
    def test_a_label_card_with_no_label_is_blank_though_anki_keeps_it(
        self, collection: Collection
    ) -> None:
        add_label_notetype(collection)
        note = add_picture(collection, "Back", "back-1", ["Trapezius", "", "Rhomboid major"])
        cards = cards_by_ordinal(collection, note)
        assert set(cards) == {0, 1, 2}, "the id link keeps Anki from dropping the empty card"
        found = reasons(collection, frozenset({"back-1.jpg"}))
        assert found == {cards[1]: "blank-front"}

    def test_anki_s_own_empty_cards_are_blank_fronts(self, collection: Collection) -> None:
        note = add_note(
            collection, "Basic (and reversed card)", "Deck", {"Front": "Radial", "Back": "Nerve"}
        )
        reverse = cards_by_ordinal(collection, note)[1]
        note["Back"] = ""
        collection.update_note(note)
        assert reasons(collection)[reverse] == "blank-front"

    def test_a_front_that_names_no_fields_is_a_fixed_prompt(self) -> None:
        template = TemplateInfo(
            "Card 1", frozenset(), frozenset({0}), (0,), "Recite the plexus.", ("back",)
        )
        assert not front_shows_nothing(template, [True])

    def test_an_inverted_section_shows_when_its_field_is_empty(self) -> None:
        template = TemplateInfo(
            "Card 1",
            frozenset({0, 1}),
            frozenset(),
            (),
            "{{^Hint}}{{Front}}{{/Hint}}",
            ("front", "hint"),
        )
        assert not front_shows_nothing(template, [False, True])
        assert front_shows_nothing(template, [False, False])


class TestOtherReasons:
    def test_a_fill_in_with_no_blank(self, collection: Collection) -> None:
        note = add_cloze(collection, "The radial nerve has no blank marked.", "Deck")
        good = add_cloze(collection, "The {{c1::ulnar}} nerve.", "Deck")
        found = reasons(collection)
        assert {found.get(card) for card in card_ids(collection, note)} == {"no-blank"}
        assert all(card not in found for card in card_ids(collection, good))

    def test_a_picture_whose_file_is_missing(self, collection: Collection) -> None:
        here = add_basic(collection, '<img src="here.jpg">', "A", "Deck")
        gone = add_basic(collection, "<img src='gone.jpg'>", "B", "Deck")
        web = add_basic(collection, '<img src="https://example.org/x.jpg">', "C", "Deck")
        encoded = add_basic(collection, '<img src="two%20words.jpg">', "D", "Deck")
        found = reasons(collection, frozenset({"here.jpg", "two words.jpg"}))
        assert found == {card_ids(collection, gone)[0]: "missing-picture"}
        assert all(card_ids(collection, note)[0] not in found for note in (here, web, encoded))

    def test_a_back_with_nothing_on_it(self, collection: Collection) -> None:
        note = add_basic(collection, "What crosses the carpal tunnel?", "x", "Deck")
        note["Back"] = "<div><br></div>"
        collection.update_note(note)
        assert reasons(collection) == {card_ids(collection, note)[0]: "no-answer"}

    def test_an_exact_copy_keeps_the_most_reviewed_note(self, collection: Collection) -> None:
        first = add_basic(collection, "Deltoid nerve?", "Axillary", "Deck")
        second = add_basic(collection, "deltoid nerve?", "axillary", "Other deck")
        different = add_basic(collection, "Deltoid nerve?", "Axillary n.", "Deck")
        assert collection.db is not None
        collection.db.execute("update cards set reps = 4 where nid = ?", second.id)
        found = reasons(collection)
        assert found == {card_ids(collection, first)[0]: "extra-copy"}
        assert card_ids(collection, different)[0] not in found

    def test_two_occlusion_sets_on_one_picture_are_not_copies(self, collection: Collection) -> None:
        add_label_notetype(collection)
        add_picture(collection, "Back", "same", ["Trapezius", "Rhomboid major", "Rhomboid minor"])
        add_picture(collection, "Back", "same", ["Latissimus dorsi", "Teres major", "Teres minor"])
        assert reasons(collection, frozenset({"same.jpg"})) == {}


class TestPicturesIn:
    @pytest.mark.parametrize(
        ("field", "names"),
        [
            ('<img src="a b.png"> text <IMG class=x SRC=c.jpg>', ["a b.png", "c.jpg"]),
            ('<img alt="src=nope" src="R&amp;D.png">', ["R&D.png"]),
            ('<img src="data:image/png;base64,AAAA"><img src="//cdn.example/x.png">', []),
            ("no pictures here", []),
        ],
    )
    def test_reads_local_filenames_only(self, field: str, names: list[str]) -> None:
        assert pictures_in(field) == names


class TestCleanUp:
    def test_suspends_tags_and_reports_each_reason(self, collection: Collection) -> None:
        add_label_notetype(collection)
        picture = add_picture(collection, "Back", "back-1", ["Trapezius", "", "Rhomboid major"])
        copy_a = add_basic(collection, "Q", "A", "Deck")
        copy_b = add_basic(collection, "Q", "A", "Deck")
        blank = cards_by_ordinal(collection, picture)[1]
        health._cache.clear()
        collection.media.write_data("back-1.jpg", b"jpg")

        _, result = clean_up(collection)

        extra = card_ids(collection, copy_b)[0]
        assert result.suspended == 2
        assert result.by_reason == {"blank-front": 1, "extra-copy": 1}
        assert suspended_ids(collection) == {blank, extra}
        assert collection.get_note(picture.id).has_tag(REASON_TAGS["blank-front"])
        assert collection.get_note(copy_b.id).has_tag(REASON_TAGS["extra-copy"])
        assert not collection.get_note(copy_a.id).tags
        assert collection.get_config(CLEAN_KEY)["off"] == sorted([blank, extra])

    def test_running_it_again_changes_nothing(self, collection: Collection) -> None:
        add_basic(collection, "Q", "A", "Deck")
        add_basic(collection, "Q", "A", "Deck")
        clean_up(collection)
        _, again = clean_up(collection)
        assert again.suspended == 0

    def test_is_one_step_to_undo(self, collection: Collection) -> None:
        add_basic(collection, "Q", "A", "Deck")
        copy = add_basic(collection, "Q", "A", "Deck")
        clean_up(collection)
        collection.undo()
        assert suspended_ids(collection) == set()
        assert not collection.get_note(copy.id).tags

    def test_leaves_missing_pictures_on_while_media_has_not_downloaded(
        self, collection: Collection
    ) -> None:
        notes = [
            add_basic(collection, f'<img src="p{index}.jpg">', "A", "Deck")
            for index in range(health.MIN_PICTURES_FOR_SYNC_CHECK)
        ]
        report = find_problems(collection)
        assert report.media_incomplete
        assert len(report.cards("missing-picture")) == len(notes)
        _, result = clean_up(collection)
        assert result.suspended == 0

    def test_counts_what_is_still_on(self, collection: Collection) -> None:
        add_basic(collection, "Q", "A", "Deck")
        add_basic(collection, "Q", "A", "Deck")
        before = count_by_reason(collection, find_problems(collection))
        clean_up(collection)
        after = count_by_reason(collection, find_problems(collection))
        assert [(each.reason, each.cards, each.on) for each in before] == [("extra-copy", 1, 1)]
        assert [(each.reason, each.cards, each.on) for each in after] == [("extra-copy", 1, 0)]


class TestRestore:
    def test_turns_the_card_on_for_good(self, collection: Collection) -> None:
        add_basic(collection, "Q", "A", "Deck")
        copy = add_basic(collection, "Q", "A", "Deck")
        card = card_ids(collection, copy)[0]
        clean_up(collection)

        _, restored = restore(collection, [card])

        assert restored == 1
        assert suspended_ids(collection) == set()
        assert not collection.get_note(copy.id).tags
        _, again = clean_up(collection)
        assert again.suspended == 0, "a card the student turned back on stays on"

    @pytest.mark.parametrize("card_ids_given", [[], list(range(1, health.MAX_RESTORE + 2))])
    def test_refuses_no_cards_or_too_many(
        self, collection: Collection, card_ids_given: list[int]
    ) -> None:
        with pytest.raises(HealthError):
            restore(collection, card_ids_given)


class TestCache:
    def test_reuses_the_scan_until_a_note_changes(self, collection: Collection) -> None:
        add_basic(collection, "Q", "A", "Deck")
        first = find_problems(collection, NO_MEDIA)
        assert find_problems(collection, NO_MEDIA) is first
        add_basic(collection, "Q", "A", "Deck")
        assert find_problems(collection, NO_MEDIA) is not first

    def test_malformed_memory_is_dropped(self, collection: Collection) -> None:
        collection.set_config(CLEAN_KEY, {"off": [1, "x", True], "keep": "nope"})
        assert health.read_clean_state(collection) == {"off": [1], "keep": []}


@pytest.mark.private_fixture
def test_the_anatomy_deck_s_empty_label_cards_are_found_quickly(
    anatomy_collection: Collection,
) -> None:
    started = time.monotonic()
    report = find_problems(anatomy_collection, check_pictures=False)
    elapsed = time.monotonic() - started
    blank = report.cards("blank-front")
    assert 5000 < len(blank) < 7000
    assert elapsed < 5
    # Each is a label card whose own label was never filled in.
    labelled = 0
    for card_id in sorted(blank)[:200]:
        card = anatomy_collection.get_card(CardId(card_id))
        note = card.note()
        notetype = note.note_type()
        assert notetype is not None
        templates = read_templates(anatomy_collection, int(notetype["id"]))
        labelled += bool(card_label(templates, False, note.fields, card.ord))
    assert labelled == 0
