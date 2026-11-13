from __future__ import annotations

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
)
from lecture_switch.cards import CardSearchError
from lecture_switch.detail import MAX_DETAIL_NOTES, card_label, group_detail, read_templates


def notetype_id(col: Collection, name: str) -> int:
    notetype = col.models.by_name(name)
    assert notetype is not None
    return int(notetype["id"])


class TestTemplates:
    def test_a_label_card_s_own_field_is_its_label(self, collection: Collection) -> None:
        add_label_notetype(collection)
        templates = read_templates(collection, notetype_id(collection, "Cadaver Anatomy"))
        names = templates[0].field_names
        assert [names[template.own[0]] for template in templates] == ["1", "2", "3"]
        assert all(names[index] != "ankihub_id" for t in templates for index in t.own[:1])

    def test_a_basic_card_asks_the_front_and_answers_with_the_back(
        self, collection: Collection
    ) -> None:
        (template,) = read_templates(collection, notetype_id(collection, "Basic"))
        names = template.field_names
        assert {names[index] for index in template.question} == {"front"}
        assert {names[index] for index in template.answer_only} == {"back"}


class TestCardLabel:
    def test_each_blank_of_a_fill_in(self, collection: Collection) -> None:
        note = add_cloze(
            collection, "{{c1::Radial}} and {{c2::ulnar::hint}} and again {{c1::radial n.}}", "Deck"
        )
        templates = read_templates(collection, notetype_id(collection, "Cloze"))
        assert card_label(templates, True, note.fields, 0) == "Radial; radial n."
        assert card_label(templates, True, note.fields, 1) == "ulnar"
        assert card_label(templates, True, note.fields, 5) == ""

    def test_each_label_of_a_picture(self, collection: Collection) -> None:
        add_label_notetype(collection)
        note = add_picture(collection, "Back", "back-1", ["Trapezius", "", "<b>Rhomboid</b> major"])
        templates = read_templates(collection, notetype_id(collection, "Cadaver Anatomy"))
        assert [card_label(templates, False, note.fields, n) for n in range(3)] == [
            "Trapezius",
            "",
            "Rhomboid major",
        ]
        assert card_label(templates, False, note.fields, 9) == ""


class TestGroupDetail:
    def test_a_front_and_back_card(self, collection: Collection) -> None:
        note = add_basic(collection, "Nerve to deltoid?", "Axillary", "Anatomy::Shoulder")
        note.tags = ["High_yield"]
        collection.update_note(note)

        detail = group_detail(collection, [note.id])

        assert detail.shape == "front-back"
        assert detail.note_type == "Basic"
        assert detail.fields == (("Front", "Nerve to deltoid?"), ("Back", "Axillary"))
        assert [(card.label, card.state, card.due) for card in detail.cards] == [
            ("Axillary", "new", False)
        ]
        assert detail.tags == ("High_yield",)
        assert detail.decks == ("Anatomy::Shoulder",)

    def test_a_card_asked_both_ways(self, collection: Collection) -> None:
        note = add_note(
            collection, "Basic (and reversed card)", "Deck", {"Front": "Radial", "Back": "Nerve"}
        )
        detail = group_detail(collection, [note.id])
        assert detail.shape == "both-ways"
        assert detail.total_cards == 2

    def test_a_fill_in_lists_its_blanks(self, collection: Collection) -> None:
        note = add_cloze(collection, "{{c1::Radial}} and {{c2::ulnar}}", "Deck")
        detail = group_detail(collection, [note.id])
        assert detail.shape == "cloze"
        assert [card.label for card in detail.cards] == ["Radial", "ulnar"]

    def test_a_picture_lists_its_labels_and_can_be_kept_to_some_cards(
        self, collection: Collection
    ) -> None:
        add_label_notetype(collection)
        note = add_picture(collection, "Back", "back-1", ["Trapezius", "Rhomboid", "Levator"])
        cards = cards_by_ordinal(collection, note)
        collection.sched.suspend_cards([CardId(cards[2])])

        whole = group_detail(collection, [note.id])
        part = group_detail(collection, [note.id], frozenset({cards[0], cards[2]}))

        assert whole.shape == "picture"
        assert [card.label for card in whole.cards] == ["Trapezius", "Rhomboid", "Levator"]
        assert [(card.label, card.state) for card in part.cards] == [
            ("Trapezius", "new"),
            ("Levator", "suspended"),
        ]
        assert ("OccludedImage", "Picture") in whole.fields
        assert all(name != "ankihub_id" for name, _ in whole.fields)

    def test_an_occlusion_card_has_no_text_label_and_never_shows_an_id(
        self, collection: Collection
    ) -> None:
        notetype = collection.models.new("Image Occlusion Enhanced")
        for name in [
            "ID (hidden)",
            "Header",
            "Image",
            "Question Mask",
            "Answer Mask",
            "ankihub_id",
        ]:
            collection.models.add_field(notetype, collection.models.new_field(name))
        template = collection.models.new_template("IO Card")
        template["qfmt"] = "{{Header}}{{Image}}{{Question Mask}}"
        template["afmt"] = "{{Image}}{{Answer Mask}}<div hidden>{{ankihub_id}}</div>"
        collection.models.add_template(notetype, template)
        collection.models.add(notetype)
        note = add_note(
            collection,
            "Image Occlusion Enhanced",
            "Deck",
            {
                "ID (hidden)": "set1-ao-1",
                "Header": "Posterior shoulder",
                "Image": '<img src="p.jpg">',
                "Question Mask": '<img src="q.svg">',
                "Answer Mask": '<img src="a.svg">',
                "ankihub_id": "e25841dd-28ba-4699-9e87-4281001457e9",
            },
        )
        detail = group_detail(collection, [note.id])
        assert [card.label for card in detail.cards] == [""]
        (only,) = read_templates(collection, notetype_id(collection, "Image Occlusion Enhanced"))
        assert "ankihub_id" not in {only.field_names[index] for index in only.answer_only}

    def test_a_shared_deck_s_note_type_loses_its_publisher_suffix(
        self, collection: Collection
    ) -> None:
        notetype = collection.models.by_name("Basic")
        assert notetype is not None
        notetype["name"] = "Basic 7dba7 (1 - USU Anatomy Deck / drwhamp)"
        collection.models.update_dict(notetype)
        note = add_note(collection, notetype["name"], "Deck", {"Front": "Q", "Back": "A"})
        assert group_detail(collection, [note.id]).note_type == "Basic 7dba7"

    @pytest.mark.parametrize("note_ids", [[], list(range(1, MAX_DETAIL_NOTES + 2))])
    def test_refuses_no_notes_or_too_many(
        self, collection: Collection, note_ids: list[int]
    ) -> None:
        with pytest.raises(CardSearchError):
            group_detail(collection, note_ids)

    def test_says_so_when_the_cards_are_gone(self, collection: Collection) -> None:
        note = add_basic(collection, "Q", "A", "Deck")
        cards = card_ids(collection, note)
        collection.remove_notes([note.id])
        with pytest.raises(CardSearchError, match="gone"):
            group_detail(collection, [note.id], frozenset(cards))
