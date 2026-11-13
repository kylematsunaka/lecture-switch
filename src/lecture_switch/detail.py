"""What one row of the Cards tab holds when it's opened: its type, sides, cards and tags.

The list shows one row per thing. Opening a row answers "what is this, and
what's inside": whether it has a front and a back, is asked both ways, is one
text with blanks or one picture with labels, and each card it stands for with
the label or blank that card asks.

It also reads card templates, which say what each card of a note type asks.
The clean-up and the objectives matcher use that too.
"""

from __future__ import annotations

import re
from collections.abc import Sequence, Set
from dataclasses import dataclass
from typing import Final

from anki.collection import Collection
from anki.consts import MODEL_CLOZE
from anki.decks import DeckId
from anki.models import NotetypeId

from .cards import (
    CardSearchError,
    NoteRow,
    card_state,
    describe,
    first_image,
    is_due,
    load_notes,
    plain_text,
    read_notetype,
)
from .tags import tags_of

MAX_DETAIL_NOTES = 500
MAX_DETAIL_CARDS = 300
MAX_FIELDS_SHOWN = 8
MAX_LABEL_CHARS = 120
SHAPES: Final = ("front-back", "both-ways", "many-ways", "cloze", "picture")
# {{Field}}, {{type:Field}}, {{cloze:Field}}; not {{#Field}}, {{^Field}}, {{/Field}}.
_FIELD_REF = re.compile(r"\{\{([^{}#^/!][^{}]*)\}\}")
_SPECIAL_FIELDS = frozenset({"frontside", "tags", "type", "deck", "subdeck", "card", "cardflag"})
_ID_FIELDS = frozenset({"ankihub_id", "noteid", "id (hidden)"})
# Note types whose answer is a mask over the picture: no field holds the label's text.
MASK_FIELDS: Final = frozenset({"id (hidden)", "occlusion"})
_CLOZE_PART = re.compile(r"\{\{c(\d+)::(.*?)(?:::[^}]*)?\}\}", re.DOTALL)
# {{#Field}}...{{/Field}} shows its inside when the field has content; {{^Field}} when it has none.
_SECTION = re.compile(r"\{\{([#^])\s*([^{}]+?)\s*\}\}(.*?)\{\{/\s*\2\s*\}\}", re.DOTALL)
_SECTION_TAG = re.compile(r"\{\{[#^/][^{}]*\}\}")
MAX_SECTION_PASSES = 20


@dataclass(frozen=True)
class TemplateInfo:
    """One card template: which fields its front shows and which only its back does."""

    name: str
    question: frozenset[int]
    answer_only: frozenset[int]
    # Fields no other card of the note type shows: what this card is about.
    own: tuple[int, ...]
    # The front's template text and the note type's field names, lower-cased, by position.
    question_html: str = ""
    field_names: tuple[str, ...] = ()


@dataclass(frozen=True)
class CardLine:
    id: int
    note_id: int
    label: str
    state: str
    due: bool


@dataclass(frozen=True)
class GroupDetail:
    note_type: str
    shape: str
    fields: tuple[tuple[str, str], ...]
    cards: tuple[CardLine, ...]
    total_cards: int
    tags: tuple[str, ...]
    decks: tuple[str, ...]


def read_templates(col: Collection, notetype_id: int) -> tuple[TemplateInfo, ...]:
    """The note type's card templates, in card order."""
    notetype = col.models.get(NotetypeId(notetype_id))
    if notetype is None:
        raise RuntimeError(f"note type {notetype_id} is missing")
    index_of = {
        str(entry["name"]).casefold(): index for index, entry in enumerate(notetype["flds"])
    }
    names = tuple(index_of)
    sides = [
        (
            str(template["name"]),
            _field_indexes(str(template["qfmt"]), index_of),
            _field_indexes(str(template["afmt"]), index_of),
            str(template["qfmt"]),
        )
        for template in notetype["tmpls"]
    ]
    shared = (
        frozenset.intersection(*(question | answer for _, question, answer, _ in sides))
        if len(sides) > 1
        else frozenset()
    )
    templates = []
    for name, question, answer, question_html in sides:
        answer_only = answer - question
        # The back's fields first: on a label card the label is on the back.
        own = sorted(answer_only - shared) + sorted((question - shared) - answer_only)
        templates.append(
            TemplateInfo(name, question, answer_only, tuple(own), question_html, names)
        )
    return tuple(templates)


def front_shows_nothing(template: TemplateInfo, blank: Sequence[bool]) -> bool:
    """True when the front would show no field with content, id fields aside.

    `blank[i]` says whether field i is empty. Shared decks wrap each card's
    front in {{#Label}}...{{/Label}} and add an id link outside it, so a card
    whose label is empty still exists in Anki but shows nothing to answer.
    A front that names no fields at all is left alone: it is a fixed prompt.
    """
    index_of = {name: index for index, name in enumerate(template.field_names)}

    def has_content(name: str) -> bool:
        key = name.split(":")[-1].strip().casefold()
        index = index_of.get(key)
        return index is not None and key not in _ID_FIELDS and not blank[index]

    if not any(
        reference.split(":")[-1].strip().casefold() in index_of
        and reference.split(":")[-1].strip().casefold() not in _ID_FIELDS
        for reference in _FIELD_REF.findall(_SECTION_TAG.sub("", template.question_html))
    ):
        return False
    text = template.question_html
    # Terminates: each pass removes at least one section, and passes are capped.
    for _ in range(MAX_SECTION_PASSES):
        resolved = _SECTION.sub(
            lambda match: (
                match.group(3) if (match.group(1) == "#") == has_content(match.group(2)) else ""
            ),
            text,
        )
        if resolved == text:
            break
        text = resolved
    return not any(has_content(reference) for reference in _FIELD_REF.findall(text))


def is_masked(col: Collection, notetype_id: int) -> bool:
    """True for an image occlusion note type: its answer is a mask, not text."""
    notetype = col.models.get(NotetypeId(notetype_id))
    if notetype is None:
        raise RuntimeError(f"note type {notetype_id} is missing")
    return any(str(entry["name"]).casefold() in MASK_FIELDS for entry in notetype["flds"])


def card_label(
    templates: Sequence[TemplateInfo], cloze: bool, fields: Sequence[str], ordinal: int
) -> str:
    """What one card asks: its blank's text, or the field only that card shows. "" if unknown."""
    if cloze:
        wanted = ordinal + 1
        parts: list[str] = []
        for value in fields:
            for number, inner in _CLOZE_PART.findall(value):
                text = plain_text(inner)
                if int(number) == wanted and text and text not in parts:
                    parts.append(text)
        return "; ".join(parts)[:MAX_LABEL_CHARS]
    if not 0 <= ordinal < len(templates):
        return ""
    for index in templates[ordinal].own:
        text = plain_text(fields[index]) if index < len(fields) else ""
        if text:
            return text[:MAX_LABEL_CHARS]
    return ""


def group_detail(
    col: Collection, note_ids: Sequence[int], card_ids: Set[int] | None = None
) -> GroupDetail:
    """Everything the opened row shows. `card_ids` keeps it to the cards the row stands for."""
    if not 1 <= len(note_ids) <= MAX_DETAIL_NOTES:
        raise CardSearchError(f"give 1 to {MAX_DETAIL_NOTES} note ids, got {len(note_ids)}")
    notes = load_notes(col, sorted(set(note_ids)), only_cards=card_ids)
    if not notes:
        raise CardSearchError("those cards are gone; search again")
    first = notes[0]
    info = read_notetype(col, first.notetype_id)
    templates = read_templates(col, first.notetype_id)
    raw = col.models.get(NotetypeId(first.notetype_id))
    names = [str(entry["name"]) for entry in raw["flds"]] if raw is not None else []
    cloze = raw is not None and int(raw["type"]) == MODEL_CLOZE
    described = describe(first, info)
    lines = _card_lines(col, notes)
    decks: list[str] = []
    for note in notes:
        for card in note.cards:
            name = col.decks.name_if_exists(DeckId(card[1])) or ""
            if name and name not in decks:
                decks.append(name)
    return GroupDetail(
        note_type=_short_type_name(str(raw["name"])) if raw is not None else "",
        shape=_shape(cloze, described.occlusion, len(templates)),
        fields=_shown_fields(names, first.fields),
        cards=tuple(lines[:MAX_DETAIL_CARDS]),
        total_cards=len(lines),
        tags=tags_of(col, [note.id for note in notes]),
        decks=tuple(decks),
    )


def _card_lines(col: Collection, notes: Sequence[NoteRow]) -> list[CardLine]:
    today = int(col.sched.today)
    templates: dict[int, tuple[tuple[TemplateInfo, ...], bool, bool]] = {}
    lines: list[CardLine] = []
    for note in notes:
        if note.notetype_id not in templates:
            raw = col.models.get(NotetypeId(note.notetype_id))
            templates[note.notetype_id] = (
                read_templates(col, note.notetype_id),
                raw is not None and int(raw["type"]) == MODEL_CLOZE,
                is_masked(col, note.notetype_id),
            )
        note_templates, cloze, masked = templates[note.notetype_id]
        for card, ordinal in zip(note.cards, note.ordinals, strict=True):
            lines.append(
                CardLine(
                    id=card[0],
                    note_id=note.id,
                    # A mask hides a label printed on the picture: there is no text to show.
                    label="" if masked else card_label(note_templates, cloze, note.fields, ordinal),
                    state=card_state(card[2], card[3]),
                    due=is_due(card, today),
                )
            )
    return lines


def _shown_fields(names: Sequence[str], values: Sequence[str]) -> tuple[tuple[str, str], ...]:
    """The first note's fields a student would read: named, non-empty, ids left out."""
    shown: list[tuple[str, str]] = []
    for name, value in zip(names, values, strict=False):
        if name.casefold() in _ID_FIELDS:
            continue
        text = plain_text(value) or ("Picture" if first_image(value) else "")
        if text:
            shown.append((name, text))
        if len(shown) == MAX_FIELDS_SHOWN:
            break
    return tuple(shown)


def _shape(cloze: bool, picture: bool, template_count: int) -> str:
    if picture:
        return "picture"
    if cloze:
        return "cloze"
    if template_count == 1:
        return "front-back"
    return "both-ways" if template_count == 2 else "many-ways"


def _short_type_name(name: str) -> str:
    """A shared deck's note type without the "(deck / author)" its publisher appends."""
    cut = name.find(" (")
    return name[:cut] if cut > 0 and " / " in name[cut:] else name


def _field_indexes(template: str, index_of: dict[str, int]) -> frozenset[int]:
    found: set[int] = set()
    for reference in _FIELD_REF.findall(template):
        # "type:cloze:Text" names the field after its last filter.
        name = reference.split(":")[-1].strip().casefold()
        # An id shown as a link or hidden div is never what a card asks or answers.
        if name not in _SPECIAL_FIELDS and name not in _ID_FIELDS and name in index_of:
            found.add(index_of[name])
    return frozenset(found)
