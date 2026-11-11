"""The Add tab: a card from two plain-text boxes, with the note type chosen for you.

"Question and answer" uses the collection's Basic note type and "Fill in the
blank" its Cloze type, so a student never meets the words "note type". Fields
arrive as plain text and are escaped into HTML; formatting and media stay in
Anki's full editor, one click away.
"""

from __future__ import annotations

import html
import re
from dataclasses import dataclass
from typing import Final

from anki.collection import Collection, OpChanges
from anki.consts import MODEL_CLOZE, MODEL_STD
from anki.decks import DeckId
from anki.models import NotetypeDict, NotetypeId
from anki.notes import Note, NoteFieldsCheckResult

KINDS: Final = ("basic", "cloze")
MAX_FIELD_CHARS = 20_000
MAX_TAGS = 20
MAX_TAG_CHARS = 100
_CLOZE_MARKER = re.compile(r"\{\{c\d+::.+?\}\}", re.DOTALL)


class AddError(ValueError):
    """A card that can't be added. `code` lets the screen offer the right fix."""

    def __init__(self, code: str, message: str) -> None:
        self.code = code
        super().__init__(message)


@dataclass(frozen=True)
class NewCard:
    """What the Add tab sends. For a cloze card `front` is the text with blanks."""

    kind: str
    deck_id: int
    front: str
    back: str = ""
    tags: tuple[str, ...] = ()
    allow_duplicate: bool = False


def add_card(col: Collection, card: NewCard) -> tuple[OpChanges, int]:
    """Add the card's note to its deck. Returns Anki's changes and the new note id."""
    note = build_note(col, card)
    changes = col.add_note(note, DeckId(card.deck_id))
    return changes, int(note.id)


def build_note(col: Collection, card: NewCard) -> Note:
    """A validated, unsaved note. Raises AddError naming what to fix."""
    _check_deck(col, card.deck_id)
    _check_text(card)
    note = col.new_note(resolve_notetype(col, card.kind))
    note.fields[0] = field_html(card.front)
    note.fields[1] = field_html(card.back)
    note.tags = list(card.tags)
    _check_fields(note, card)
    return note


def resolve_notetype(col: Collection, kind: str) -> NotetypeDict:
    """The stock Basic or Cloze note type, or the first of that shape if renamed."""
    if kind not in KINDS:
        raise AddError("kind", f"kind must be one of {', '.join(KINDS)}, got {kind!r}")
    wanted_type = MODEL_CLOZE if kind == "cloze" else MODEL_STD
    stock = col.models.by_name("Cloze" if kind == "cloze" else "Basic")
    if stock is not None and _usable(stock, wanted_type):
        return stock
    for entry in col.models.all_names_and_ids():
        notetype = col.models.get(NotetypeId(entry.id))
        if notetype is not None and _usable(notetype, wanted_type):
            return notetype
    label = "fill-in-the-blank (Cloze)" if kind == "cloze" else "question-and-answer (Basic)"
    raise AddError("notetype", f"this collection has no {label} note type to add with")


def field_html(text: str) -> str:
    """Plain text as field HTML: escaped, with line breaks kept."""
    return html.escape(text.strip(), quote=False).replace("\n", "<br>")


def _usable(notetype: NotetypeDict, wanted_type: int) -> bool:
    return int(notetype["type"]) == wanted_type and len(notetype["flds"]) >= 2


def _check_deck(col: Collection, deck_id: int) -> None:
    deck = col.decks.get(DeckId(deck_id), default=False)
    if deck is None:
        raise AddError("deck", f"no deck with id {deck_id}")
    if deck["dyn"]:
        raise AddError("deck", "cards can't be added to a filtered deck; pick its home deck")


def _check_text(card: NewCard) -> None:
    if not card.front.strip():
        message = "Write the text first." if card.kind == "cloze" else "Write the question first."
        raise AddError("front", message)
    if len(card.front) > MAX_FIELD_CHARS or len(card.back) > MAX_FIELD_CHARS:
        raise AddError("length", f"each box holds up to {MAX_FIELD_CHARS} characters")
    if card.kind == "cloze" and not _CLOZE_MARKER.search(card.front):
        raise AddError("blank", "Select the words to hide, then choose Hide selected words.")
    if len(card.tags) > MAX_TAGS:
        raise AddError("tags", f"up to {MAX_TAGS} tags")
    for tag in card.tags:
        if not tag or len(tag) > MAX_TAG_CHARS or any(ch.isspace() for ch in tag):
            raise AddError("tags", f"tags are single words, up to {MAX_TAG_CHARS} characters")


def _check_fields(note: Note, card: NewCard) -> None:
    result = note.fields_check()
    if result == NoteFieldsCheckResult.DUPLICATE and not card.allow_duplicate:
        raise AddError("duplicate", "A card with this question already exists.")
    if result in (
        NoteFieldsCheckResult.MISSING_CLOZE,
        NoteFieldsCheckResult.FIELD_NOT_CLOZE,
        NoteFieldsCheckResult.NOTETYPE_NOT_CLOZE,
    ):
        raise AddError("blank", "Select the words to hide, then choose Hide selected words.")
    if result == NoteFieldsCheckResult.EMPTY:
        raise AddError("front", "Write the question first.")
