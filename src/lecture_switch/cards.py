"""What the Cards tab shows: a search that returns one row per thing, not per card.

A note's own cards (forward and reverse, each blank of a fill-in), an image
occlusion set (one note per mask) and exact copies collapse into one group, so
a search never lists the same question six times.

Results carry plain text, not rendered card HTML. Shared decks put scripts and
heavy templates in their cards, and a list only needs enough to recognise a
card; the full card is one click away in Anki's own browser.
"""

from __future__ import annotations

import re
from collections.abc import Sequence, Set
from dataclasses import dataclass, field
from html.parser import HTMLParser
from typing import Final, NamedTuple

from anki.collection import Collection, OpChanges, SearchNode
from anki.consts import (
    MODEL_CLOZE,
    QUEUE_TYPE_DAY_LEARN_RELEARN,
    QUEUE_TYPE_LRN,
    QUEUE_TYPE_NEW,
    QUEUE_TYPE_REV,
    QUEUE_TYPE_SUSPENDED,
)
from anki.decks import DeckId
from anki.models import NotetypeId

from . import switching

STATES: Final = (
    "all",
    "due",
    "learning",
    "new",
    "review",
    "missed",
    "flagged",
    "buried",
    "suspended",
)
KINDS: Final = ("all", "basic", "cloze", "picture")
MAX_RESULTS = 200
MAX_QUERY_CHARS = 200
MAX_CARD_IDS = 2000
MAX_TEXT_CHARS = 280
# One search reads at most this many notes; the screen says when there were more.
MAX_NOTES_SCANNED = 5000
_CHUNK = 500
_FIELD_SEPARATOR = "\x1f"
# {{c1::answer}} or {{c1::answer::hint}}: show the answer, as the back of the card does.
_CLOZE = re.compile(r"\{\{c\d+::(.*?)(?:::[^}]*)?\}\}", re.DOTALL)
# A collection media filename: no folders, no URL scheme, no query.
_MEDIA_NAME = re.compile(r"[^/\\:?#]+")
_SPACES = re.compile(r"\s+")
_CLOZE_START = re.compile(r"\{\{c\d+::")
# Image Occlusion Enhanced makes one note per mask: "<set id>-ao-3" or "-oa-3".
_OCCLUSION_ID_FIELD = "id (hidden)"
_OCCLUSION_ID = re.compile(r"(.+)-(?:ao|oa)-\d+")
# Fields that hold ids or occlusion masks, never text a student reads.
_HIDDEN_FIELDS = frozenset(
    {
        _OCCLUSION_ID_FIELD,
        "ankihub_id",
        "noteid",
        "question mask",
        "answer mask",
        "original mask",
        "svg",
        "occlusion",
    }
)
_PICTURE_FIELDS = frozenset({"image", "original image", "occludedimage", "labelledimage"})
# A note type with one of these fields labels parts of a picture, one card per label.
_PICTURE_TYPE_FIELDS = frozenset(
    {_OCCLUSION_ID_FIELD, "occlusion", "occludedimage", "original image", "labelledimage"}
)
MAX_LABELS_SHOWN = 3
MAX_GROUP_TAGS = 8
MAX_LABEL_CHARS = 40
_HEADER_FIELDS = frozenset({"header", "title"})


class _FieldReader(HTMLParser):
    """A field's visible text and its first image, read with the standard library.

    Anki's own HTML helpers go through its translation layer, which only exists
    while Anki's GUI runs; this works the same in Anki and in the tests.
    """

    _HIDDEN = frozenset({"script", "style"})
    # Tags that end a line or block; each becomes a space so words don't run together.
    _BREAKS = frozenset({"br", "div", "p", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"})

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.image: str | None = None
        self._hidden_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in self._HIDDEN:
            self._hidden_depth += 1
        elif tag in self._BREAKS:
            self.parts.append(" ")
        elif tag == "img" and self.image is None:
            self.image = next((value for name, value in attrs if name == "src" and value), None)

    def handle_endtag(self, tag: str) -> None:
        if tag in self._HIDDEN and self._hidden_depth:
            self._hidden_depth -= 1
        elif tag in self._BREAKS:
            self.parts.append(" ")

    def handle_data(self, data: str) -> None:
        if not self._hidden_depth:
            self.parts.append(data)


def _read_field(html: str) -> _FieldReader:
    reader = _FieldReader()
    reader.feed(html)
    reader.close()
    return reader


class CardSearchError(ValueError):
    """A search request that breaks the contract."""


@dataclass(frozen=True)
class CardGroup:
    """Cards a student would call one thing, shown as one row.

    A group is one note's cards (forward and reverse, each blank of a fill-in),
    an image occlusion set (one note per mask, sharing an ID), or notes that are
    exact copies of each other. `copies` counts the copies; it is 1 otherwise.
    """

    key: str
    note_ids: tuple[int, ...]
    card_ids: tuple[int, ...]
    deck: str
    kind: str
    question: str
    answer: str
    image: str | None
    copies: int
    occlusion: bool
    states: dict[str, int]
    due: int
    # The first note's tags, at most MAX_GROUP_TAGS of them.
    tags: tuple[str, ...] = ()
    # Days until the soonest card that is on comes up (0: today or overdue); None
    # when none is scheduled (new, or off).
    next_in: int | None = None
    # The longest interval, in days, and every card's misses and reviews added up.
    interval: int = 0
    lapses: int = 0
    reviews: int = 0


@dataclass(frozen=True)
class GroupResults:
    groups: tuple[CardGroup, ...]
    total_groups: int
    total_cards: int
    # False when more notes matched than one search reads; the screen says so.
    complete: bool


@dataclass(frozen=True)
class NoteTypeInfo:
    cloze: bool
    picture: bool
    sort_index: int
    text_indexes: tuple[int, ...]
    header_indexes: tuple[int, ...]
    picture_indexes: tuple[int, ...]
    id_index: int | None


class Description(NamedTuple):
    key: str
    question: str
    answer: str
    image: str | None
    kind: str
    occlusion: bool
    # What makes a copy: the occlusion set or the note. Two in one group are copies.
    copy_id: str


@dataclass
class NoteRow:
    id: int
    notetype_id: int
    fields: list[str]
    # (card id, home deck, queue, type, due), and each card's template number beside it.
    cards: list[tuple[int, int, int, int, int]] = field(default_factory=list)
    ordinals: list[int] = field(default_factory=list)
    # The note's tags as Anki stores them, and each card's (interval, misses, reviews).
    tags: str = ""
    history: list[tuple[int, int, int]] = field(default_factory=list)


def search_groups(
    col: Collection,
    text: str,
    state: str,
    kind: str,
    deck_id: int | None,
    limit: int,
    tag: str | None = None,
    scope: Set[int] | None = None,
) -> GroupResults:
    """The first `limit` groups of matching cards, under their decks, and the totals."""
    if not 1 <= limit <= MAX_RESULTS:
        raise CardSearchError(f"limit must be 1 to {MAX_RESULTS}, got {limit}")
    groups, complete = matching_groups(col, text, state, kind, deck_id, tag, scope)
    return GroupResults(
        groups=tuple(groups[:limit]),
        total_groups=len(groups),
        total_cards=sum(len(group.card_ids) for group in groups),
        complete=complete,
    )


def matching_groups(
    col: Collection,
    text: str,
    state: str,
    kind: str,
    deck_id: int | None,
    tag: str | None = None,
    scope: Set[int] | None = None,
) -> tuple[list[CardGroup], bool]:
    """Every matching group, and whether all matching notes were read.

    `scope` narrows the search to those cards: a group then holds only the
    cards inside it, so a lesson that covers three labels of a picture shows
    three, not the picture's fifteen.
    """
    if kind not in KINDS:
        raise CardSearchError(f"kind must be one of {', '.join(KINDS)}, got {kind!r}")
    query = build_query(col, text, state, deck_id, tag)
    note_ids = sorted(int(note_id) for note_id in col.find_notes(query))
    if scope is not None:
        in_scope = notes_of_cards(col, scope)
        note_ids = [note_id for note_id in note_ids if note_id in in_scope]
    scanned = note_ids[:MAX_NOTES_SCANNED]
    groups = [
        group
        for group in group_notes(col, load_notes(col, scanned, only_cards=scope))
        if kind == "all" or group.kind == kind
    ]
    return groups, len(note_ids) <= MAX_NOTES_SCANNED


def notes_of_cards(col: Collection, card_ids: Set[int]) -> set[int]:
    """The notes those cards belong to."""
    if col.db is None:
        raise RuntimeError("the collection is closed")
    ordered = sorted(card_ids)
    found: set[int] = set()
    for start in range(0, len(ordered), _CHUNK):
        chunk = ordered[start : start + _CHUNK]
        placeholders = ",".join("?" for _ in chunk)
        found.update(
            int(note_id)
            for note_id in col.db.list(
                f"select distinct nid from cards where id in ({placeholders})",  # noqa: S608
                *chunk,
            )
        )
    return found


def group_notes(col: Collection, notes: Sequence[NoteRow]) -> list[CardGroup]:
    """Notes gathered into groups, sorted by deck and then by question."""
    notetypes: dict[int, NoteTypeInfo] = {}
    deck_names: dict[int, str] = {}
    today = int(col.sched.today)
    members: dict[str, list[tuple[NoteRow, Description]]] = {}
    for note in notes:
        if note.notetype_id not in notetypes:
            notetypes[note.notetype_id] = read_notetype(col, note.notetype_id)
        described = describe(note, notetypes[note.notetype_id])
        members.setdefault(described.key, []).append((note, described))
    groups = []
    for key, entries in members.items():
        first = entries[0][1]
        cards = [card for note, _ in entries for card in note.cards]
        home_deck = cards[0][1] if cards else 0
        if home_deck not in deck_names:
            deck_names[home_deck] = col.decks.name_if_exists(DeckId(home_deck)) or ""
        states: dict[str, int] = {}
        for _, _, queue, card_type, _ in cards:
            name = card_state(queue, card_type)
            states[name] = states.get(name, 0) + 1
        history = [each for note, _ in entries for each in note.history]
        scheduled = [days for card in cards if (days := days_until(card, today)) is not None]
        groups.append(
            CardGroup(
                key=key,
                note_ids=tuple(note.id for note, _ in entries),
                card_ids=tuple(card[0] for card in cards),
                deck=deck_names[home_deck],
                kind=first.kind,
                question=first.question,
                answer=first.answer,
                image=first.image,
                copies=len({described.copy_id for _, described in entries}),
                occlusion=first.occlusion,
                states=states,
                due=sum(1 for card in cards if is_due(card, today)),
                tags=tuple(entries[0][0].tags.split()[:MAX_GROUP_TAGS]),
                next_in=min(scheduled) if scheduled else None,
                interval=max((interval for interval, _, _ in history), default=0),
                lapses=sum(lapses for _, lapses, _ in history),
                reviews=sum(reps for _, _, reps in history),
            )
        )
    groups.sort(
        key=lambda group: (
            [part.casefold() for part in group.deck.split("::")],
            group.question.casefold(),
            group.note_ids[0],
        )
    )
    return groups


def describe(note: NoteRow, notetype: NoteTypeInfo) -> Description:
    """How one note shows in the list, and the key of the group it joins."""
    fields = note.fields
    image = next(
        (name for index in notetype.picture_indexes if (name := first_image(fields[index]))),
        None,
    )
    set_id = (
        _OCCLUSION_ID.fullmatch(fields[notetype.id_index].strip())
        if notetype.id_index is not None
        else None
    )
    copy_id = set_id.group(1) if set_id is not None else str(note.id)
    question_index = _question_index(fields, notetype)
    question = plain_text(fields[question_index]) if question_index is not None else ""
    if image is not None and (notetype.picture or not question):
        # Every mask of one picture is its own card or its own note, so the
        # picture is the thing a student recognises: one row per picture.
        header = next(
            (text for index in notetype.header_indexes if (text := plain_text(fields[index]))), ""
        )
        labels = _short_texts(fields, notetype, skip=frozenset(notetype.header_indexes))
        return Description(f"o:{image}", header, ", ".join(labels), image, "picture", True, copy_id)
    answer = next(
        (
            text
            for index in notetype.text_indexes
            if index != question_index and (text := plain_text(fields[index]))
        ),
        "",
    )
    kind = "cloze" if notetype.cloze else "basic"
    if not question:
        return Description(f"n:{note.id}", "", answer, image, kind, False, copy_id)
    # Exact copies share a key: same note type, question, answer and picture.
    parts = ("t", str(note.notetype_id), question.casefold(), answer.casefold(), image or "")
    return Description(_FIELD_SEPARATOR.join(parts), question, answer, image, kind, False, copy_id)


def _short_texts(fields: Sequence[str], notetype: NoteTypeInfo, skip: frozenset[int]) -> list[str]:
    """The first few short, distinct texts: a picture's labels, not its long notes."""
    found: list[str] = []
    for index in notetype.text_indexes:
        text = plain_text(fields[index]) if index not in skip else ""
        if text and len(text) <= MAX_LABEL_CHARS and text not in found:
            found.append(text)
            if len(found) == MAX_LABELS_SHOWN:
                break
    return found


def _question_index(fields: Sequence[str], notetype: NoteTypeInfo) -> int | None:
    """The field a student reads as the question: the cloze text, else the sort field.

    A sort field that holds only a picture is still the question (the picture
    is what's asked); one that is hidden or blank gives way to the first field
    with text.
    """
    if notetype.cloze:
        cloze = next(
            (index for index in notetype.text_indexes if _CLOZE_START.search(fields[index])), None
        )
        if cloze is not None:
            return cloze
    sort_field = fields[notetype.sort_index]
    if notetype.sort_index in notetype.text_indexes and (
        plain_text(sort_field) or first_image(sort_field)
    ):
        return notetype.sort_index
    return next((index for index in notetype.text_indexes if plain_text(fields[index])), None)


def read_notetype(col: Collection, notetype_id: int) -> NoteTypeInfo:
    notetype = col.models.get(NotetypeId(notetype_id))
    if notetype is None:
        raise RuntimeError(f"note type {notetype_id} is missing")
    names = [str(entry["name"]).casefold() for entry in notetype["flds"]]
    text_indexes = tuple(index for index, name in enumerate(names) if name not in _HIDDEN_FIELDS)
    sort_index = int(notetype["sortf"])
    return NoteTypeInfo(
        cloze=int(notetype["type"]) == MODEL_CLOZE,
        picture=any(name in _PICTURE_TYPE_FIELDS for name in names),
        sort_index=sort_index if sort_index < len(names) else 0,
        text_indexes=text_indexes,
        header_indexes=tuple(index for index, name in enumerate(names) if name in _HEADER_FIELDS),
        picture_indexes=tuple(
            sorted(text_indexes, key=lambda index: (names[index] not in _PICTURE_FIELDS, index))
        ),
        id_index=names.index(_OCCLUSION_ID_FIELD) if _OCCLUSION_ID_FIELD in names else None,
    )


def load_notes(
    col: Collection, note_ids: Sequence[int], only_cards: Set[int] | None = None
) -> list[NoteRow]:
    """The notes and their cards, read in chunks so no query has too many parameters.

    With `only_cards`, a note keeps just those cards, and a note left with none is dropped.
    """
    if col.db is None:
        raise RuntimeError("the collection is closed")
    notes: dict[int, NoteRow] = {}
    for start in range(0, len(note_ids), _CHUNK):
        chunk = note_ids[start : start + _CHUNK]
        placeholders = ",".join("?" for _ in chunk)
        rows = col.db.all(
            "select n.id, n.mid, n.flds, c.id, "  # noqa: S608 (placeholders only)
            "case when c.odid != 0 then c.odid else c.did end, c.queue, c.type, c.due, c.ord, "
            "n.tags, c.ivl, c.lapses, c.reps "
            f"from notes n join cards c on c.nid = n.id where n.id in ({placeholders}) "
            "order by n.id, c.ord",
            *chunk,
        )
        for (
            note_id,
            notetype_id,
            fields,
            card_id,
            home,
            queue,
            card_type,
            due,
            ordinal,
            tags,
            interval,
            lapses,
            reps,
        ) in rows:
            if only_cards is not None and int(card_id) not in only_cards:
                continue
            note = notes.get(int(note_id))
            if note is None:
                note = NoteRow(
                    int(note_id),
                    int(notetype_id),
                    str(fields).split(_FIELD_SEPARATOR),
                    tags=str(tags).strip(),
                )
                notes[note.id] = note
            note.cards.append((int(card_id), int(home), int(queue), int(card_type), int(due)))
            note.ordinals.append(int(ordinal))
            note.history.append((int(interval), int(lapses), int(reps)))
    return list(notes.values())


def days_until(card: tuple[int, int, int, int, int], today: int) -> int | None:
    """Days until a card that is on comes up, 0 when it is due now; None if it isn't scheduled."""
    _, _, queue, _, due = card
    if queue == QUEUE_TYPE_LRN:
        # Due is a time of day in seconds, so it comes up today.
        return 0
    if queue in (QUEUE_TYPE_REV, QUEUE_TYPE_DAY_LEARN_RELEARN):
        return max(due - today, 0)
    return None


def is_due(card: tuple[int, int, int, int, int], today: int) -> bool:
    _, _, queue, _, due = card
    if queue == QUEUE_TYPE_LRN:
        return True
    return queue in (QUEUE_TYPE_REV, QUEUE_TYPE_DAY_LEARN_RELEARN) and due <= today


def build_query(
    col: Collection, text: str, state: str, deck_id: int | None, tag: str | None = None
) -> str:
    """An Anki search string. The student's words are matched literally."""
    if not isinstance(text, str) or len(text) > MAX_QUERY_CHARS:
        raise CardSearchError(f"search text must be up to {MAX_QUERY_CHARS} characters")
    if state not in STATES:
        raise CardSearchError(f"state must be one of {', '.join(STATES)}, got {state!r}")
    nodes: list[SearchNode] = [SearchNode(parsable_text="deck:*")]
    if text.strip():
        nodes.append(SearchNode(literal_text=text.strip()))
    if state == "due":
        nodes.append(SearchNode(parsable_text="is:due"))
    elif state == "new":
        # Anki's "new" includes suspended new cards; here New means ready to learn.
        nodes.append(SearchNode(card_state=SearchNode.CARD_STATE_NEW))
        nodes.append(SearchNode(negated=SearchNode(card_state=SearchNode.CARD_STATE_SUSPENDED)))
    elif state == "learning":
        nodes.append(SearchNode(card_state=SearchNode.CARD_STATE_LEARN))
    elif state == "review":
        # Seen before and still in play: Anki's "review" also counts suspended ones.
        nodes.append(SearchNode(card_state=SearchNode.CARD_STATE_REVIEW))
        nodes.append(SearchNode(negated=SearchNode(card_state=SearchNode.CARD_STATE_SUSPENDED)))
    elif state == "missed":
        # Forgotten at least once after being learned: the cards a student gets wrong.
        nodes.append(SearchNode(parsable_text="prop:lapses>0"))
    elif state == "flagged":
        # Any flag colour: flags are set while reviewing in Anki (Ctrl+1 to Ctrl+7).
        nodes.append(SearchNode(flag=SearchNode.FLAG_ANY))
    elif state == "buried":
        nodes.append(SearchNode(card_state=SearchNode.CARD_STATE_BURIED))
    elif state == "suspended":
        nodes.append(SearchNode(card_state=SearchNode.CARD_STATE_SUSPENDED))
    if deck_id is not None:
        name = col.decks.name_if_exists(DeckId(deck_id))
        if name is None:
            raise CardSearchError(f"no deck with id {deck_id}")
        nodes.append(SearchNode(deck=name))
    if tag is not None:
        if not tag.strip() or len(tag) > MAX_QUERY_CHARS or any(c.isspace() for c in tag):
            raise CardSearchError("a tag is one word of up to 200 characters")
        nodes.append(SearchNode(tag=tag))
    return col.build_search_string(*nodes)


def set_suspended(
    col: Collection, card_ids: Sequence[int], suspended: bool
) -> tuple[OpChanges, str | None]:
    """Turn cards off or on, as one named undo step in Anki. Returns the step's name.

    Only cards that change are touched, so the ledger of cards the add-on
    turned off (switching.LEDGER_KEY) never claims a card Anki suspended.
    When none change, no step is made and the name is None.
    """
    if not card_ids or len(card_ids) > MAX_CARD_IDS:
        raise CardSearchError(f"give 1 to {MAX_CARD_IDS} card ids, got {len(card_ids)}")
    active, parked = switching.split_by_state(col, card_ids)
    changing = active if suspended else parked
    if not changing:
        return OpChanges(), None
    noun = "card" if len(changing) == 1 else "cards"
    label = f"Turn {'off' if suspended else 'on'} {len(changing)} {noun}"
    position = col.add_custom_undo_entry(label)
    if suspended:
        switching.suspend(col, active)
    else:
        switching.unsuspend(col, parked)
    return col.merge_undo_entries(position), label


def card_states(col: Collection, card_ids: Sequence[int]) -> dict[int, str]:
    """Each existing card's state, keyed by id. Missing ids are left out."""
    if not card_ids or len(card_ids) > MAX_CARD_IDS:
        raise CardSearchError(f"give 1 to {MAX_CARD_IDS} card ids, got {len(card_ids)}")
    if col.db is None:
        raise RuntimeError("the collection is closed")
    placeholders = ",".join("?" for _ in card_ids)
    rows = col.db.all(
        f"select id, queue, type from cards where id in ({placeholders})",  # noqa: S608
        *card_ids,
    )
    return {int(card_id): card_state(int(queue), int(kind)) for card_id, queue, kind in rows}


def card_state(queue: int, card_type: int) -> str:
    """The state a student would name: new, learning, review, suspended or buried."""
    if queue == QUEUE_TYPE_SUSPENDED:
        return "suspended"
    if queue < QUEUE_TYPE_SUSPENDED:
        return "buried"
    if queue == QUEUE_TYPE_NEW:
        return "new"
    if queue in (QUEUE_TYPE_LRN, QUEUE_TYPE_DAY_LEARN_RELEARN):
        return "learning"
    if queue == QUEUE_TYPE_REV:
        return "review"
    # A preview queue or a future queue type: describe it by the card's type.
    return "new" if card_type == 0 else "review"


def plain_text(html: str) -> str:
    """One line of readable text from a field's HTML, cloze markers resolved."""
    resolved = _CLOZE.sub(r"\1", html)
    raw = "".join(_read_field(resolved).parts) if "<" in resolved or "&" in resolved else resolved
    text = _SPACES.sub(" ", raw).strip()
    return text if len(text) <= MAX_TEXT_CHARS else f"{text[: MAX_TEXT_CHARS - 1]}…"


def first_image(html: str) -> str | None:
    """The first image's media filename, or None. Never a path or a URL."""
    name = _read_field(html).image
    if name is None or not _MEDIA_NAME.fullmatch(name):
        return None
    return name
