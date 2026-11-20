"""Tags as switches: every tag with its counts, on/off for a tag, and tagging notes.

These are Anki's own tags, so a deck that ships tagged (AnKing's lecture and
resource tags) can be switched by tag on day one, and a tag added here shows
in Anki's browser like any other. A tag covers its children: switching
"Anatomy" also switches "Anatomy::Back".
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final

from anki.collection import Collection, OpChanges, SearchNode
from anki.consts import QUEUE_TYPE_SUSPENDED
from anki.notes import NoteId

from . import switching

# Collection config: {tag: [ids of cards suspended before the tag went off]}.
TAGS_OFF_KEY: Final = "lectureSwitchTagsOff"
MAX_TAG_CHARS = 100
MAX_TAGS_PER_EDIT = 20
MAX_NOTES_PER_EDIT = 5000
SEPARATOR: Final = "::"
# The name of a tag edit in Anki's undo list, handed to the screen so it can take one back.
EDIT_UNDO_LABEL: Final = "Change tags"


class TagError(ValueError):
    """A tag request that breaks the contract."""


@dataclass(frozen=True)
class TagEntry:
    """One tag, or a parent that exists only because a child does.

    Counts include the tag's children, the way a switch on it does.
    """

    name: str
    notes: int
    cards: int
    active: int


def build_tag_tree(col: Collection) -> tuple[TagEntry, ...]:
    """Every tag in use and every parent of one, sorted by name, with counts."""
    if col.db is None:
        raise RuntimeError("the collection is closed")
    rows = col.db.all(
        "select n.tags, count(c.id), sum(c.queue != ?) from notes n "
        "join cards c on c.nid = n.id where n.tags != '' group by n.id",
        QUEUE_TYPE_SUSPENDED,
    )
    # Anki treats tags case-insensitively; the first spelling seen is shown.
    spelling: dict[str, str] = {}
    totals: dict[str, list[int]] = {}
    for tags, cards, active in rows:
        counted: set[str] = set()
        for tag in str(tags).split():
            parts = tag.split(SEPARATOR)
            for depth in range(1, len(parts) + 1):
                name = SEPARATOR.join(parts[:depth])
                key = name.casefold()
                if key in counted:
                    continue
                counted.add(key)
                spelling.setdefault(key, name)
                total = totals.setdefault(key, [0, 0, 0])
                total[0] += 1
                total[1] += int(cards)
                total[2] += int(active or 0)
    return tuple(
        TagEntry(spelling[key], *totals[key])
        for key in sorted(totals, key=lambda each: each.split(SEPARATOR))
    )


def switch_tag(col: Collection, tag: str, on: bool) -> tuple[OpChanges, int]:
    """Turn a tag's cards on or off, as one undoable step. Returns the cards changed."""
    name = clean_tag(tag)
    card_ids = cards_with_tag(col, name)
    if not card_ids:
        raise TagError(f'no cards are tagged "{name}"')
    record = switching.read_record(col, TAGS_OFF_KEY)
    position = col.add_custom_undo_entry(f"Turn {'on' if on else 'off'} {leaf(name)}")
    key = name.casefold()
    changed = (
        switching.turn_on(col, record, key, card_ids)
        if on
        else switching.turn_off(col, record, key, card_ids)
    )
    col.set_config(TAGS_OFF_KEY, record, undoable=True)
    return col.merge_undo_entries(position), changed


def edit_tags(
    col: Collection, note_ids: Sequence[int], add: Sequence[str], remove: Sequence[str]
) -> OpChanges:
    """Add and remove tags on notes, as one undoable step."""
    if not 1 <= len(note_ids) <= MAX_NOTES_PER_EDIT:
        raise TagError(f"give 1 to {MAX_NOTES_PER_EDIT} notes, got {len(note_ids)}")
    if not add and not remove:
        raise TagError("name a tag to add or remove")
    if len(add) + len(remove) > MAX_TAGS_PER_EDIT:
        raise TagError(f"change at most {MAX_TAGS_PER_EDIT} tags at once")
    adding = [clean_tag(tag) for tag in add]
    removing = [clean_tag(tag) for tag in remove]
    ids = [NoteId(note_id) for note_id in note_ids]
    position = col.add_custom_undo_entry(EDIT_UNDO_LABEL)
    if adding:
        col.tags.bulk_add(ids, " ".join(adding))
    if removing:
        col.tags.bulk_remove(ids, " ".join(removing))
    return col.merge_undo_entries(position)


def tags_of(col: Collection, note_ids: Sequence[int]) -> tuple[str, ...]:
    """Every tag on any of those notes, sorted."""
    if col.db is None:
        raise RuntimeError("the collection is closed")
    found: dict[str, str] = {}
    for start in range(0, len(note_ids), 500):
        chunk = note_ids[start : start + 500]
        placeholders = ",".join("?" for _ in chunk)
        for tags in col.db.list(
            f"select tags from notes where id in ({placeholders})",  # noqa: S608
            *chunk,
        ):
            for tag in str(tags).split():
                found.setdefault(tag.casefold(), tag)
    return tuple(found[key] for key in sorted(found))


def tag_counts(col: Collection, note_ids: Sequence[int]) -> tuple[int, tuple[tuple[str, int], ...]]:
    """How many of those notes exist, and each tag on them with how many carry it.

    A tag on every note can be removed from all of them; one on some shows as
    "on 3 of 8", so retagging a selection starts from what is really there.
    """
    if col.db is None:
        raise RuntimeError("the collection is closed")
    if not 1 <= len(note_ids) <= MAX_NOTES_PER_EDIT:
        raise TagError(f"give 1 to {MAX_NOTES_PER_EDIT} notes, got {len(note_ids)}")
    spelling: dict[str, str] = {}
    counts: dict[str, int] = {}
    notes = 0
    ordered = sorted(set(note_ids))
    for start in range(0, len(ordered), 500):
        chunk = ordered[start : start + 500]
        placeholders = ",".join("?" for _ in chunk)
        for tags in col.db.list(
            f"select tags from notes where id in ({placeholders})",  # noqa: S608
            *chunk,
        ):
            notes += 1
            for key, tag in {tag.casefold(): tag for tag in str(tags).split()}.items():
                spelling.setdefault(key, tag)
                counts[key] = counts.get(key, 0) + 1
    return notes, tuple((spelling[key], counts[key]) for key in sorted(counts))


def cards_with_tag(col: Collection, tag: str) -> list[int]:
    """Cards of notes carrying the tag or one of its children."""
    query = col.build_search_string(SearchNode(tag=tag))
    return [int(card_id) for card_id in col.find_cards(query)]


def clean_tag(text: str) -> str:
    """A tag as Anki stores it: spaces become underscores, "A :: B" becomes "A::B"."""
    if not isinstance(text, str):
        raise TagError("a tag is text")
    parts = [part.strip() for part in text.strip().split(SEPARATOR)]
    name = SEPARATOR.join("_".join(part.split()) for part in parts)
    if not name or len(name) > MAX_TAG_CHARS or any(not part for part in parts):
        raise TagError(f"a tag is 1 to {MAX_TAG_CHARS} characters, with a name between each ::")
    if any(ord(character) < 32 or character in '"' for character in name):
        raise TagError("a tag can't hold quotes or control characters")
    return name


def leaf(tag: str) -> str:
    """The last part of a tag, as a student reads it: "Anatomy::Upper_limb" is "Upper limb"."""
    return tag.split(SEPARATOR)[-1].replace("_", " ")
