from __future__ import annotations

import pytest
from anki.collection import Collection
from anki.notes import Note

from helpers import add_basic, add_cloze, add_label_notetype, add_picture, cards_by_ordinal
from lecture_switch.matching import (
    MatchingError,
    TermIndex,
    Unit,
    is_checkable,
    name_keys,
    note_refs,
    place_cards,
)

BACK = Unit("lab-02", "Lab 2: The back", ("Trapezius", "Rhomboid major", "Dorsal scapular nerve"))
ARM = Unit(
    "lab-06",
    "Lab 6: Arm and cubital fossa",
    ("Biceps brachii", "Triceps brachii", "Radial nerve", "Humerus", "Dorsal scapular nerve"),
)
UNITS = (BACK, ARM)


def guid(note: Note) -> str:
    return str(note.guid)


def top_deck(col: Collection) -> int:
    found = col.decks.id("Anatomy")
    assert found is not None
    return int(found)


class TestNameKeys:
    @pytest.mark.parametrize(
        ("text", "key"),
        [
            ("14. Trapezius muscle", ("trapezius",)),
            ("Fibularis (Peroneus) Longus Muscle", ("peroneus", "longus")),
            ("Fibularis (Peroneus) Longus Muscle", ("fibularis", "longus")),
            ("Biceps Brachii (cut & reflected)", ("bicep", "brachii")),
            ("Rhomboids", ("rhomboid",)),
            ("Biceps Femoris \u2013 Long Head", ("bicep", "femoris")),
            ("Dorsal scapular n.", ("dorsal", "scapular")),
        ],
    )
    def test_a_name_is_matched_by_its_words(self, text: str, key: tuple[str, ...]) -> None:
        assert key in name_keys(text)

    def test_filler_alone_is_no_name(self) -> None:
        assert name_keys("The muscle (cut)") == frozenset()


class TestIsCheckable:
    @pytest.mark.parametrize(
        "label", ["Trapezius", "Deep brachial a. Radial n", "C6 spinal nerve root"]
    )
    def test_a_short_name_is(self, label: str) -> None:
        assert is_checkable(label)

    @pytest.mark.parametrize(
        "label",
        [
            "",
            "   ",
            "What structure is indicated by the probe?",
            "Name the structure:",
            "The Trapezius has been reflected toward the head.",
            "one two three four five six seven eight nine",
            "x" * 61,
        ],
    )
    def test_a_sentence_a_prompt_or_nothing_is_not(self, label: str) -> None:
        assert not is_checkable(label)


class TestTermIndex:
    def test_finds_every_lesson_that_names_it_in_lesson_order(self) -> None:
        index = TermIndex(UNITS)
        assert index.match("Trapezius m.") == ("lab-02",)
        assert index.match("dorsal scapular nerve") == ("lab-02", "lab-06")
        assert index.match("Sartorius") == ()

    def test_a_name_inside_a_longer_one_counts(self) -> None:
        assert TermIndex(UNITS).match("Triceps Brachii, long head") == ("lab-06",)

    def test_one_word_inside_a_longer_name_does_not(self) -> None:
        assert TermIndex(UNITS).match("Neck of humerus") == ()

    def test_aliases_are_separated_by_a_bar(self) -> None:
        index = TermIndex([Unit("u", "U", ("Dens|Odontoid process",))])
        assert index.match("Odontoid process") == ("u",)
        assert index.match("Dens") == ("u",)

    @pytest.mark.parametrize("units", [[], [BACK, BACK]])
    def test_refuses_no_lessons_or_a_repeated_id(self, units: list[Unit]) -> None:
        with pytest.raises(MatchingError):
            TermIndex(units)


class TestPlaceCards:
    def test_a_subdeck_follows_its_names_and_carries_its_unnamed_cards(
        self, collection: Collection
    ) -> None:
        add_label_notetype(collection)
        photo = add_picture(
            collection, "Anatomy::01_Back", "back-1", ["Trapezius", "Rhomboid major", "Pedicle"]
        )
        nerve = add_basic(collection, "Probe?", "Dorsal scapular nerve", "Anatomy::01_Back")
        prompt = add_basic(collection, "Image only", "See the picture above.", "Anatomy::01_Back")
        extra = add_cloze(collection, "1. {{c1::Trapezius muscle}}", "Anatomy::01_Back")

        placement = place_cards(collection, top_deck(collection), UNITS)

        (lesson,) = placement.lessons
        assert (lesson.unit_id, lesson.how) == ("lab-02", "names")
        assert (lesson.named, lesson.outside, lesson.unchecked) == (4, 1, 1)
        assert placement.by_unit == {
            "lab-02": {
                guid(photo): {0, 1},
                guid(nerve): {0},
                guid(prompt): {0},
                guid(extra): {0},
            }
        }
        assert placement.outside == {guid(photo): {2}}

    def test_a_card_named_only_by_another_lesson_goes_there(self, collection: Collection) -> None:
        for name in ("Trapezius", "Rhomboid major", "Dorsal scapular nerve"):
            add_basic(collection, "Probe?", name, "Anatomy::01_Back")
        stray = add_basic(collection, "Probe?", "Radial nerve", "Anatomy::01_Back")

        placement = place_cards(collection, top_deck(collection), UNITS)

        assert placement.by_unit["lab-06"] == {guid(stray): {0}}

    def test_too_few_names_falls_back_to_the_title_then_to_nothing(
        self, collection: Collection
    ) -> None:
        by_title = add_basic(
            collection, "What is under the mask?", "", "Anatomy::Arm_and_Cubital_Fossa"
        )
        nowhere = add_basic(collection, "What is under the mask?", "", "Anatomy::Extra")

        placement = place_cards(collection, top_deck(collection), UNITS)

        by_deck = {lesson.deck.split("::")[-1]: lesson for lesson in placement.lessons}
        assert (by_deck["Arm_and_Cubital_Fossa"].unit_id, by_deck["Arm_and_Cubital_Fossa"].how) == (
            "lab-06",
            "title",
        )
        assert (by_deck["Extra"].unit_id, by_deck["Extra"].how) == (None, "none")
        assert placement.by_unit == {"lab-06": {guid(by_title): {0}}}
        assert guid(nowhere) not in placement.outside

    def test_a_person_can_overrule_where_a_subdeck_lands(self, collection: Collection) -> None:
        note = add_basic(collection, "What is under the mask?", "", "Anatomy::Extra")
        placement = place_cards(collection, top_deck(collection), UNITS, chosen={"Extra": "lab-02"})
        assert placement.lessons[0].how == "chosen"
        assert placement.by_unit == {"lab-02": {guid(note): {0}}}

    def test_skipped_cards_are_left_out(self, collection: Collection) -> None:
        add_label_notetype(collection)
        photo = add_picture(
            collection, "Anatomy::01_Back", "b", ["Trapezius", "", "Rhomboid major"]
        )
        blank = cards_by_ordinal(collection, photo)[1]

        placement = place_cards(collection, top_deck(collection), UNITS, skip={blank})

        assert placement.by_unit == {"lab-02": {guid(photo): {0, 2}}}
        # The skipped card still counts as the note's, so the pack lists the other two by number.
        assert placement.all_cards == {guid(photo): {0, 1, 2}}
        assert placement.skipped == 1
        assert note_refs(placement.by_unit["lab-02"], placement.all_cards) == [
            {"guid": guid(photo), "cards": [0, 2]}
        ]

    def test_refuses_an_unknown_deck_or_lesson(self, collection: Collection) -> None:
        add_basic(collection, "Q", "A", "Anatomy::Extra")
        with pytest.raises(MatchingError, match="no deck"):
            place_cards(collection, 999, UNITS)
        with pytest.raises(MatchingError, match="no lesson"):
            place_cards(collection, top_deck(collection), UNITS, chosen={"Extra": "lab-99"})


def test_note_refs_list_cards_only_for_part_of_a_note() -> None:
    refs = note_refs({"whole": {0, 1}, "part": {2}}, {"whole": {0, 1}, "part": {0, 1, 2}})
    assert refs == [{"guid": "part", "cards": [2]}, {"guid": "whole"}]
