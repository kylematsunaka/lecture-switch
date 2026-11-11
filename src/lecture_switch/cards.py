"""What the Cards tab shows: a search over every card, filtered by state and deck.

Results carry plain text, not rendered card HTML. Shared decks put scripts and
heavy templates in their cards, and a list only needs enough to recognise a
card; the full card is one click away in Anki's own browser.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from html.parser import HTMLParser
from typing import Final

from anki.cards import CardId
from anki.collection import Collection, OpChanges, SearchNode
from anki.consts import (
    QUEUE_TYPE_DAY_LEARN_RELEARN,
    QUEUE_TYPE_LRN,
    QUEUE_TYPE_NEW,
    QUEUE_TYPE_REV,
    QUEUE_TYPE_SUSPENDED,
)
from anki.decks import DeckId

STATES: Final = ("all", "due", "new", "suspended")
MAX_RESULTS = 200
MAX_QUERY_CHARS = 200
MAX_CARD_IDS = 1000
MAX_TEXT_CHARS = 280
_FIELD_SEPARATOR = "\x1f"
# {{c1::answer}} or {{c1::answer::hint}}: show the answer, as the back of the card does.
_CLOZE = re.compile(r"\{\{c\d+::(.*?)(?:::[^}]*)?\}\}", re.DOTALL)
# A collection media filename: no folders, no URL scheme, no query.
_MEDIA_NAME = re.compile(r"[^/\\:?#]+")
_SPACES = re.compile(r"\s+")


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
class CardSummary:
    card_id: int
    note_id: int
    deck: str
    question: str
    answer: str
    image: str | None
    state: str


@dataclass(frozen=True)
class CardResults:
    total: int
    cards: tuple[CardSummary, ...]


def search_cards(
    col: Collection, text: str, state: str, deck_id: int | None, limit: int
) -> CardResults:
    """The first `limit` matching cards, sorted by their sort field, and the total."""
    if not 1 <= limit <= MAX_RESULTS:
        raise CardSearchError(f"limit must be 1 to {MAX_RESULTS}, got {limit}")
    query = build_query(col, text, state, deck_id)
    card_ids = col.find_cards(query, order="n.sfld collate nocase asc, c.ord asc")
    shown = list(card_ids[:limit])
    return CardResults(total=len(card_ids), cards=_summaries(col, shown))


def build_query(col: Collection, text: str, state: str, deck_id: int | None) -> str:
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
    elif state == "suspended":
        nodes.append(SearchNode(card_state=SearchNode.CARD_STATE_SUSPENDED))
    if deck_id is not None:
        name = col.decks.name_if_exists(DeckId(deck_id))
        if name is None:
            raise CardSearchError(f"no deck with id {deck_id}")
        nodes.append(SearchNode(deck=name))
    return col.build_search_string(*nodes)


def set_suspended(col: Collection, card_ids: Sequence[int], suspended: bool) -> OpChanges:
    """Suspend or unsuspend cards, as one undoable step in Anki."""
    if not card_ids or len(card_ids) > MAX_CARD_IDS:
        raise CardSearchError(f"give 1 to {MAX_CARD_IDS} card ids, got {len(card_ids)}")
    ids = [CardId(card_id) for card_id in card_ids]
    if suspended:
        return col.sched.suspend_cards(ids)
    return col.sched.unsuspend_cards(ids)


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
    reader = _read_field(_CLOZE.sub(r"\1", html))
    text = _SPACES.sub(" ", "".join(reader.parts)).strip()
    return text if len(text) <= MAX_TEXT_CHARS else f"{text[: MAX_TEXT_CHARS - 1]}…"


def first_image(html: str) -> str | None:
    """The first image's media filename, or None. Never a path or a URL."""
    name = _read_field(html).image
    if name is None or not _MEDIA_NAME.fullmatch(name):
        return None
    return name


def _summaries(col: Collection, card_ids: Sequence[int]) -> tuple[CardSummary, ...]:
    if not card_ids:
        return ()
    if col.db is None:
        raise RuntimeError("the collection is closed")
    placeholders = ",".join("?" for _ in card_ids)
    rows = col.db.all(
        "select c.id, c.nid, c.did, c.odid, c.queue, c.type, n.flds from cards c "  # noqa: S608
        f"join notes n on n.id = c.nid where c.id in ({placeholders})",
        *card_ids,
    )
    by_id = {int(row[0]): row for row in rows}
    deck_names: dict[int, str] = {}
    summaries = []
    for card_id in card_ids:
        _, note_id, deck_id, original_deck_id, queue, card_type, fields = by_id[card_id]
        # A card in a filtered deck still belongs to its home deck.
        home_deck = int(original_deck_id) or int(deck_id)
        if home_deck not in deck_names:
            deck_names[home_deck] = col.decks.name(DeckId(home_deck))
        values = str(fields).split(_FIELD_SEPARATOR)
        summaries.append(
            CardSummary(
                card_id=card_id,
                note_id=int(note_id),
                deck=deck_names[home_deck],
                question=plain_text(values[0]),
                answer=plain_text(values[1]) if len(values) > 1 else "",
                image=first_image(values[0]) or first_image(values[1] if len(values) > 1 else ""),
                state=card_state(int(queue), int(card_type)),
            )
        )
    return tuple(summaries)
