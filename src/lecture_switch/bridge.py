"""Messages between the screen (JavaScript) and the collection (Python).

The screen sends `lecture-switch:` followed by JSON:
`{"id": 7, "type": "searchCards", "args": {...}}`. Everything here arrived from
a web page, so every field is checked before it reaches the collection.

Three kinds of message:
- sync: a read, or a small settings write, answered at once on the main thread;
- op: an undoable change to cards, run as a CollectionOp and answered when done;
- action: opens one of Anki's own windows or starts studying, so it needs the
  GUI and is handled in `anki_entry`.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Final, TypeGuard

from anki.collection import Collection, OpChanges
from anki.decks import DeckId

from .adding import AddError, NewCard, add_card
from .cards import (
    MAX_RESULTS,
    STATES,
    CardResults,
    CardSearchError,
    card_states,
    search_cards,
    set_suspended,
)
from .home import HomeData, build_home
from .pace import MAX_PER_DAY, MAX_RETENTION, MIN_RETENTION, Pace, PaceError, read_pace, save_pace

PREFIX: Final = "lecture-switch:"
MAX_MESSAGE_CHARS = 100_000
DEFAULT_RESULTS = 50
SYNC_TYPES: Final = frozenset({"home", "decks", "searchCards", "readPace", "savePace"})
OP_TYPES: Final = frozenset({"addCard", "setSuspended"})
ACTION_TYPES: Final = frozenset(
    {
        "study",
        "openBrowser",
        "openDeckOptions",
        "openPreferences",
        "importDeck",
        "openAnkiAdd",
        "setClassicHome",
    }
)
_MISSING: Final = object()


class BridgeError(ValueError):
    """A message that breaks the protocol."""


# Errors a student can cause and fix; anything else is a bug and is reported as one.
EXPECTED_ERRORS: Final = (BridgeError, CardSearchError, AddError, PaceError)


@dataclass(frozen=True)
class Request:
    id: int
    type: str
    args: dict[str, Any]


def parse_request(message: str) -> Request:
    """Decode and check one message. Raises BridgeError."""
    if not message.startswith(PREFIX):
        raise BridgeError("not a Lecture Switch message")
    body = message[len(PREFIX) :]
    if len(body) > MAX_MESSAGE_CHARS:
        raise BridgeError(f"message is over {MAX_MESSAGE_CHARS} characters")
    try:
        raw = json.loads(body)
    except json.JSONDecodeError as error:
        raise BridgeError(f"message is not JSON: {error}") from error
    if not isinstance(raw, dict):
        raise BridgeError("message must be a JSON object")
    request_id = raw.get("id")
    if not _is_int(request_id) or request_id < 0:
        raise BridgeError(f'"id" must be a whole number, got {request_id!r}')
    kind = raw.get("type")
    if kind not in SYNC_TYPES | OP_TYPES | ACTION_TYPES:
        raise BridgeError(f"unknown message type {kind!r}")
    args = raw.get("args", {})
    if not isinstance(args, dict):
        raise BridgeError('"args" must be an object')
    return Request(id=request_id, type=kind, args=args)


def run_sync(col: Collection, request: Request) -> dict[str, Any]:
    if request.type not in SYNC_TYPES:
        raise BridgeError(f"{request.type} is not a sync message")
    return _SYNC_HANDLERS[request.type](col, request.args)


def run_op(col: Collection, request: Request) -> tuple[OpChanges, dict[str, Any]]:
    if request.type not in OP_TYPES:
        raise BridgeError(f"{request.type} is not an op message")
    return _OP_HANDLERS[request.type](col, request.args)


def failure(error: Exception) -> dict[str, Any]:
    """The reply for a request that failed: a code the screen can act on, and why."""
    code = error.code if isinstance(error, AddError) else type(error).__name__
    return {"ok": False, "code": code, "error": str(error)}


def success(data: dict[str, Any]) -> dict[str, Any]:
    return {"ok": True, "data": data}


# Argument readers. Each names the argument and the rule in its error.


def int_arg(
    args: dict[str, Any],
    name: str,
    *,
    minimum: int,
    maximum: int | None = None,
    default: object = _MISSING,
) -> int:
    value = args.get(name, default)
    if value is _MISSING:
        raise BridgeError(f'"{name}" is required')
    upper = "" if maximum is None else f" to {maximum}"
    if not _is_int(value) or value < minimum or (maximum is not None and value > maximum):
        raise BridgeError(f'"{name}" must be a whole number from {minimum}{upper}, got {value!r}')
    return value


def optional_int_arg(args: dict[str, Any], name: str, *, minimum: int) -> int | None:
    if args.get(name) is None:
        return None
    return int_arg(args, name, minimum=minimum)


def str_arg(args: dict[str, Any], name: str, *, max_chars: int, default: str | None = None) -> str:
    value = args.get(name, default)
    if not isinstance(value, str) or len(value) > max_chars:
        raise BridgeError(f'"{name}" must be text up to {max_chars} characters')
    return value


def bool_arg(args: dict[str, Any], name: str, *, default: bool | None = None) -> bool:
    value = args.get(name, default)
    if not isinstance(value, bool):
        raise BridgeError(f'"{name}" must be true or false, got {value!r}')
    return value


def _is_int(value: object) -> TypeGuard[int]:
    return isinstance(value, int) and not isinstance(value, bool)


# Sync handlers.


def _home(col: Collection, _args: dict[str, Any]) -> dict[str, Any]:
    return home_message(build_home(col))


def _decks(col: Collection, _args: dict[str, Any]) -> dict[str, Any]:
    entries = col.decks.all_names_and_ids(skip_empty_default=True, include_filtered=False)
    ordered = sorted(entries, key=lambda entry: entry.name)
    decks = [{"id": int(entry.id), "name": entry.name} for entry in ordered]
    ids = {int(entry.id) for entry in ordered}
    current = int(col.decks.get_current_id())
    fallback = decks[0]["id"] if decks else None
    return {"decks": decks, "currentDeckId": current if current in ids else fallback}


def _search(col: Collection, args: dict[str, Any]) -> dict[str, Any]:
    state = str_arg(args, "state", max_chars=20, default="all")
    if state not in STATES:
        raise BridgeError(f'"state" must be one of {", ".join(STATES)}')
    results = search_cards(
        col,
        text=str_arg(args, "text", max_chars=200, default=""),
        state=state,
        deck_id=optional_int_arg(args, "deckId", minimum=1),
        limit=int_arg(args, "limit", minimum=1, maximum=MAX_RESULTS, default=DEFAULT_RESULTS),
    )
    return cards_message(results)


def _read_pace(col: Collection, args: dict[str, Any]) -> dict[str, Any]:
    return pace_message(read_pace(col, int_arg(args, "deckId", minimum=1)))


def _save_pace(col: Collection, args: dict[str, Any]) -> dict[str, Any]:
    retention = args.get("retention")
    if retention is not None and (
        isinstance(retention, bool) or not isinstance(retention, int | float)
    ):
        raise BridgeError(f'"retention" must be a number or null, got {retention!r}')
    pace = save_pace(
        col,
        deck_id=int_arg(args, "deckId", minimum=1),
        new_per_day=int_arg(args, "newPerDay", minimum=0, maximum=MAX_PER_DAY),
        reviews_per_day=int_arg(args, "reviewsPerDay", minimum=0, maximum=MAX_PER_DAY),
        retention=None if retention is None else float(retention),
    )
    return pace_message(pace)


# Op handlers.


def _add_card(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    tags_text = str_arg(args, "tags", max_chars=2000, default="")
    card = NewCard(
        kind=str_arg(args, "kind", max_chars=10),
        deck_id=int_arg(args, "deckId", minimum=1),
        front=str_arg(args, "front", max_chars=20_000),
        back=str_arg(args, "back", max_chars=20_000, default=""),
        tags=tuple(tags_text.split()),
        allow_duplicate=bool_arg(args, "allowDuplicate", default=False),
    )
    changes, note_id = add_card(col, card)
    return changes, {"noteId": note_id, "deckName": col.decks.name(DeckId(card.deck_id))}


def _set_suspended(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    raw_ids = args.get("cardIds")
    if not isinstance(raw_ids, list) or not all(_is_int(value) for value in raw_ids):
        raise BridgeError('"cardIds" must be a list of whole numbers')
    suspended = bool_arg(args, "suspended")
    changes = set_suspended(col, raw_ids, suspended)
    # An unsuspended card goes back to new or review; the screen shows which.
    states = {str(card_id): state for card_id, state in card_states(col, raw_ids).items()}
    return changes, {"cardIds": raw_ids, "suspended": suspended, "states": states}


_SYNC_HANDLERS: Final[dict[str, Callable[[Collection, dict[str, Any]], dict[str, Any]]]] = {
    "home": _home,
    "decks": _decks,
    "searchCards": _search,
    "readPace": _read_pace,
    "savePace": _save_pace,
}
_OP_HANDLERS: Final[
    dict[str, Callable[[Collection, dict[str, Any]], tuple[OpChanges, dict[str, Any]]]]
] = {"addCard": _add_card, "setSuspended": _set_suspended}


# Wire formats: the one place each reply's shape is defined.


def home_message(data: HomeData) -> dict[str, Any]:
    return {
        "decks": [
            {
                "id": deck.id,
                "name": deck.name,
                "new": deck.new,
                "learning": deck.learning,
                "review": deck.review,
                "due": deck.due,
                "subdecks": deck.subdecks,
            }
            for deck in data.decks
        ],
        "dueTotal": sum(deck.due for deck in data.decks),
        "suggestedDeckId": data.suggested_deck_id,
        "studiedCards": data.studied_cards,
        "studiedMinutes": data.studied_minutes,
        "totalCards": data.total_cards,
    }


def cards_message(results: CardResults) -> dict[str, Any]:
    return {
        "total": results.total,
        "cards": [
            {
                "cardId": card.card_id,
                "noteId": card.note_id,
                "deck": card.deck,
                "question": card.question,
                "answer": card.answer,
                "image": card.image,
                "state": card.state,
            }
            for card in results.cards
        ],
    }


def pace_message(pace: Pace) -> dict[str, Any]:
    return {
        "deckId": pace.deck_id,
        "presetName": pace.preset_name,
        "otherDecksSharing": pace.other_decks_sharing,
        "newPerDay": pace.new_per_day,
        "reviewsPerDay": pace.reviews_per_day,
        "retention": pace.retention,
        "limits": {
            "maxPerDay": MAX_PER_DAY,
            "minRetention": MIN_RETENTION,
            "maxRetention": MAX_RETENTION,
        },
    }
