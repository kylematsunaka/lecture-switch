from __future__ import annotations

import os
from pathlib import Path

import pytest
from anki.collection import Collection
from anki.decks import DeckId
from anki.models import NotetypeId
from anki.notes import NoteId

from helpers import add_basic, deck_id
from lecture_switch.adding import (
    MAX_PICTURE_BYTES,
    AddError,
    NewCard,
    Picture,
    add_card,
    check_picture,
    field_html,
    picture_html,
    resolve_notetype,
)


def new_deck(collection: Collection, name: str = "Anatomy") -> int:
    created = collection.decks.id(name)
    assert created is not None
    return int(created)


class TestAddCard:
    def test_adds_a_question_and_answer_card_to_the_deck(self, collection: Collection) -> None:
        target = new_deck(collection)
        card = NewCard(kind="basic", deck_id=target, front="Roots of <b>?", back="C5\nto T1")
        _, note_id = add_card(collection, card)
        note = collection.get_note(NoteId(note_id))
        assert note.fields == ["Roots of &lt;b&gt;?", "C5<br>to T1"]
        assert (note.note_type() or {}).get("name") == "Basic"
        assert {int(c.did) for c in note.cards()} == {target}

    def test_adds_a_fill_in_the_blank_card_with_one_card_per_blank(
        self, collection: Collection
    ) -> None:
        card = NewCard(
            kind="cloze",
            deck_id=new_deck(collection),
            front="{{c1::Deltoid}} abducts; {{c2::axillary}} nerve",
        )
        _, note_id = add_card(collection, card)
        note = collection.get_note(NoteId(note_id))
        assert (note.note_type() or {}).get("name") == "Cloze"
        assert len(note.cards()) == 2

    def test_keeps_tags(self, collection: Collection) -> None:
        card = NewCard(kind="basic", deck_id=new_deck(collection), front="q", tags=("msk", "w1"))
        _, note_id = add_card(collection, card)
        assert collection.get_note(NoteId(note_id)).tags == ["msk", "w1"]

    def test_a_duplicate_needs_an_explicit_yes(self, collection: Collection) -> None:
        target = new_deck(collection)
        add_card(collection, NewCard(kind="basic", deck_id=target, front="Same question"))
        with pytest.raises(AddError) as raised:
            add_card(collection, NewCard(kind="basic", deck_id=target, front="Same question"))
        assert raised.value.code == "duplicate"
        again = NewCard(kind="basic", deck_id=target, front="Same question", allow_duplicate=True)
        add_card(collection, again)
        assert collection.note_count() == 2

    @pytest.mark.parametrize(
        ("card_args", "code"),
        [
            ({"kind": "basic", "front": "   "}, "front"),
            ({"kind": "cloze", "front": "nothing hidden"}, "blank"),
            ({"kind": "cloze", "front": "  "}, "front"),
            ({"kind": "picture", "front": "q"}, "kind"),
            ({"kind": "basic", "front": "q", "tags": ("two words",)}, "tags"),
            ({"kind": "basic", "front": "q", "tags": tuple(f"t{n}" for n in range(21))}, "tags"),
            ({"kind": "basic", "front": "x" * 20_001}, "length"),
        ],
    )
    def test_names_what_to_fix(
        self, collection: Collection, card_args: dict[str, object], code: str
    ) -> None:
        card = NewCard(deck_id=new_deck(collection), **card_args)  # type: ignore[arg-type]
        with pytest.raises(AddError) as raised:
            add_card(collection, card)
        assert raised.value.code == code
        assert collection.note_count() == 0

    def test_refuses_a_missing_deck(self, collection: Collection) -> None:
        with pytest.raises(AddError) as raised:
            add_card(collection, NewCard(kind="basic", deck_id=999_999, front="q"))
        assert raised.value.code == "deck"

    def test_refuses_a_filtered_deck(self, collection: Collection) -> None:
        add_basic(collection, "q", "a", "Source")
        filtered = collection.sched.get_or_create_filtered_deck(deck_id=DeckId(0))
        filtered.name = "Cram"
        filtered.config.search_terms[0].search = "deck:Source"
        created = collection.sched.add_or_update_filtered_deck(filtered)
        with pytest.raises(AddError, match="filtered deck") as raised:
            add_card(collection, NewCard(kind="basic", deck_id=int(created.id), front="new q"))
        assert raised.value.code == "deck"
        assert deck_id(collection, "Cram") == int(created.id)


class TestResolveNotetype:
    def test_finds_basic_after_it_was_renamed(self, collection: Collection) -> None:
        basic = collection.models.by_name("Basic")
        assert basic is not None
        basic["name"] = "Question / answer"
        collection.models.update_dict(basic)
        assert resolve_notetype(collection, "basic")["type"] == 0

    def test_says_so_when_no_cloze_type_exists(self, collection: Collection) -> None:
        for entry in collection.models.all_names_and_ids():
            notetype = collection.models.get(NotetypeId(entry.id))
            if notetype is not None and notetype["type"] == 1:
                collection.models.remove(NotetypeId(entry.id))
        with pytest.raises(AddError) as raised:
            resolve_notetype(collection, "cloze")
        assert raised.value.code == "notetype"


def test_field_html_escapes_and_keeps_line_breaks() -> None:
    assert field_html("  a < b & c\nnext  ") == "a &lt; b &amp; c<br>next"


PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64


class TestPicture:
    def test_goes_into_media_and_shows_under_the_question(self, collection: Collection) -> None:
        picture = Picture(data=PNG, mime="image/png", caption="Posterior <view>")
        card = NewCard(
            kind="basic",
            deck_id=new_deck(collection),
            front="Name A",
            back="Trapezius",
            picture=picture,
        )
        _, note_id = add_card(collection, card)
        note = collection.get_note(NoteId(note_id))
        assert picture.filename.startswith("lecture-switch-")
        assert picture.filename.endswith(".png")
        assert note.fields[0] == (
            f'Name A<br><img src="{picture.filename}"><div>Posterior &lt;view&gt;</div>'
        )
        assert note.fields[1] == "Trapezius"
        stored = Path(collection.media.dir()) / picture.filename
        assert stored.read_bytes() == PNG

    def test_can_show_with_the_answer_instead(self, collection: Collection) -> None:
        picture = Picture(data=JPEG, mime="image/jpeg", side="back")
        card = NewCard(
            kind="basic", deck_id=new_deck(collection), front="Q", back="", picture=picture
        )
        _, note_id = add_card(collection, card)
        note = collection.get_note(NoteId(note_id))
        assert note.fields == ["Q", f'<img src="{picture.filename}">']
        assert picture.filename.endswith(".jpg")

    def test_the_same_picture_is_stored_once(self, collection: Collection) -> None:
        target = new_deck(collection)
        for front in ("first", "second"):
            add_card(
                collection,
                NewCard("basic", target, front, picture=Picture(PNG, "image/png")),
            )
        names = [name for name in os.listdir(collection.media.dir()) if name.endswith(".png")]
        assert names == [Picture(PNG, "image/png").filename]

    def test_nothing_is_written_when_the_card_is_refused(self, collection: Collection) -> None:
        card = NewCard("basic", new_deck(collection), front="  ", picture=Picture(PNG, "image/png"))
        with pytest.raises(AddError):
            add_card(collection, card)
        assert os.listdir(collection.media.dir()) == []

    @pytest.mark.parametrize(
        ("picture", "message"),
        [
            (Picture(PNG, "image/gif"), "PNG or JPEG"),
            (Picture(b"", "image/png"), "under 8 MB"),
            (Picture(b"\x89" * (MAX_PICTURE_BYTES + 1), "image/png"), "under 8 MB"),
            (Picture(JPEG, "image/png"), "isn't the picture"),
            (Picture(PNG, "image/png", side="middle"), "side"),
            (Picture(PNG, "image/png", caption="x" * 301), "Captions"),
        ],
    )
    def test_refuses_a_bad_picture(self, picture: Picture, message: str) -> None:
        with pytest.raises(AddError, match=message) as raised:
            check_picture(picture)
        assert raised.value.code == "picture"

    def test_picture_html_escapes_the_caption(self) -> None:
        picture = Picture(PNG, "image/png", caption=" A & B ")
        assert picture_html(picture) == f'<img src="{picture.filename}"><div>A &amp; B</div>'
