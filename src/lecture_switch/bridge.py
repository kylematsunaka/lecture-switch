"""Messages between the screen (JavaScript) and the collection (Python).

The screen sends `lecture-switch:` followed by JSON:
`{"id": 7, "type": "searchCards", "args": {...}}`. Everything here arrived from
a web page, so every field is checked before it reaches the collection.

Three kinds of message:
- sync: a read, or a small settings write, answered at once on the main thread
  (the ones in SLOW_TYPES scan a whole deck or collection, so Anki runs them in
  the background and answers when done);
- op: an undoable change to cards, run as a CollectionOp and answered when done;
- action: opens one of Anki's own windows or starts studying, so it needs the
  GUI and is handled in `anki_entry`.
"""

from __future__ import annotations

import base64
import binascii
import json
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any, Final, TypeGuard

from anki.collection import Collection, OpChanges
from anki.decks import DeckId

from . import actions, health, revert, switching
from .adding import MAX_CAPTION_CHARS, MAX_PICTURE_BYTES, AddError, NewCard, Picture, add_card
from .cards import (
    KINDS,
    MAX_CARD_IDS,
    MAX_RESULTS,
    STATES,
    CardSearchError,
    GroupResults,
    card_states,
    matching_groups,
    search_groups,
    set_suspended,
)
from .curriculum import (
    CurriculumError,
    PackCards,
    PackStore,
    is_taught,
    resolve,
    switch_outside,
    switch_sessions,
)
from .decks import DeckEntry, DeckError, build_deck_tree, only_deck, switch_deck
from .detail import MAX_DETAIL_NOTES, GroupDetail, group_detail
from .fit import Choices, find_choices
from .grouping import (
    MAX_GROUPING_CHARS,
    DeckCards,
    FolderNode,
    FolderPath,
    Grouped,
    GroupingError,
    cards_in,
    check_path,
    folders_in,
    group,
    load_deck,
    only_folder,
    switch_folder,
)
from .home import HomeData, build_home
from .pace import MAX_PER_DAY, MAX_RETENTION, MIN_RETENTION, Pace, PaceError, read_pace, save_pace
from .pack import Pack, PackError
from .tags import (
    EDIT_UNDO_LABEL,
    MAX_NOTES_PER_EDIT,
    MAX_TAG_CHARS,
    MAX_TAGS_PER_EDIT,
    TagEntry,
    TagError,
    build_tag_tree,
    clean_tag,
    edit_tags,
    switch_tag,
    tag_counts,
    tags_of,
)

PREFIX: Final = "lecture-switch:"
MAX_MESSAGE_CHARS = 100_000
# A card with a picture carries it as base64: 4 characters per 3 bytes, plus the rest.
MAX_PICTURE_MESSAGE_CHARS = MAX_PICTURE_BYTES * 4 // 3 + MAX_MESSAGE_CHARS
MAX_BROWSER_NOTES = 500
DEFAULT_RESULTS = 50
SYNC_TYPES: Final = frozenset(
    {
        "home",
        "decks",
        "deckTree",
        "searchCards",
        "readPace",
        "savePace",
        "groupDetail",
        "tagTree",
        "checkUp",
        "curriculum",
        "removePack",
        "groupings",
        "groupFolders",
        "noteCounts",
        "noteTags",
        "revertPreview",
    }
)
# Reads that scan every note; Anki answers these from a background thread.
SLOW_TYPES: Final = frozenset(
    {"tagTree", "checkUp", "curriculum", "groupings", "groupFolders", "revertPreview"}
)
OP_TYPES: Final = frozenset(
    {
        "addCard",
        "setSuspended",
        "switchDeck",
        "switchTag",
        "editTags",
        "cleanUp",
        "restoreCards",
        "switchSessions",
        "switchOutside",
        "switchFolder",
        "actOnSearch",
        "deleteNotes",
        "moveCards",
        "undoChange",
        "onlyThis",
        "revertAll",
    }
)
# Changes that always make one named undo step of their own (add_custom_undo_entry).
STEP_TYPES: Final = frozenset(
    {
        "switchDeck",
        "switchTag",
        "editTags",
        "cleanUp",
        "restoreCards",
        "switchSessions",
        "switchOutside",
        "switchFolder",
        "actOnSearch",
        "deleteNotes",
        "moveCards",
        "onlyThis",
        "revertAll",
    }
)
SEARCH_ACTIONS: Final = ("suspend", "unsuspend", "addTag", "removeTag")
SCOPE_KINDS: Final = ("sessions", "outside", "problems", "group")
MAX_SCOPE_SESSIONS = 200
ACTION_TYPES: Final = frozenset(
    {
        "importPack",
        "study",
        "openBrowser",
        "openDeckOptions",
        "openPreferences",
        "importDeck",
        "openAnkiAdd",
        "setClassicHome",
    }
)
# About the add-on itself rather than the collection: its version and updates.
# anki_entry answers these; they need the network and Anki's add-on manager.
APP_TYPES: Final = frozenset({"updateStatus", "setAutoUpdate", "checkUpdate", "finishRevert"})
_MISSING: Final = object()


class BridgeError(ValueError):
    """A message that breaks the protocol."""


# Errors a student can cause and fix; anything else is a bug and is reported as one.
EXPECTED_ERRORS: Final = (
    BridgeError,
    CardSearchError,
    AddError,
    PaceError,
    DeckError,
    TagError,
    health.HealthError,
    CurriculumError,
    PackError,
    GroupingError,
    actions.ActionError,
)

_pack_store: PackStore | None = None


def configure(pack_folder: Path) -> None:
    """Say where installed curriculum packs live. Called once when the add-on loads."""
    global _pack_store
    _pack_store = PackStore(pack_folder)


def pack_store() -> PackStore:
    if _pack_store is None:
        raise BridgeError("curriculum packs aren't set up in this session")
    return _pack_store


def install_pack(col: Collection, source: Path) -> dict[str, Any]:
    """Validate and keep a pack file, and say what it matched in this collection."""
    pack = pack_store().install(source)
    return pack_message(resolve(col, pack))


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
    if len(body) > MAX_PICTURE_MESSAGE_CHARS:
        raise BridgeError(f"message is over {MAX_PICTURE_MESSAGE_CHARS} characters")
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
    if kind not in SYNC_TYPES | OP_TYPES | ACTION_TYPES | APP_TYPES:
        raise BridgeError(f"unknown message type {kind!r}")
    args = raw.get("args", {})
    if not isinstance(args, dict):
        raise BridgeError('"args" must be an object')
    # Only a new card may carry a picture; everything else stays small.
    if kind != "addCard" and len(body) > MAX_MESSAGE_CHARS:
        raise BridgeError(f"message is over {MAX_MESSAGE_CHARS} characters")
    return Request(id=request_id, type=kind, args=args)


def run_sync(col: Collection, request: Request) -> dict[str, Any]:
    if request.type not in SYNC_TYPES:
        raise BridgeError(f"{request.type} is not a sync message")
    return _SYNC_HANDLERS[request.type](col, request.args)


def run_op(col: Collection, request: Request) -> tuple[OpChanges, dict[str, Any]]:
    """Run one change, and name the undo step it made so the screen can offer Undo.

    "undo" is null when the change left Anki's undo list as it was (nothing
    changed), so an Undo button can never take back an earlier step.
    """
    if request.type not in OP_TYPES:
        raise BridgeError(f"{request.type} is not an op message")
    before = col.undo_status().undo
    changes, data = _OP_HANDLERS[request.type](col, request.args)
    after = col.undo_status().undo
    # Anki counts a step even for a change that did nothing, and then still names the
    # step before it. So a name is trusted only from changes that always make their
    # own named step, or when the name is new.
    made_step = bool(after) and (request.type in STEP_TYPES or after != before)
    data.setdefault("undo", after if made_step else None)
    return changes, data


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


def int_list_arg(args: dict[str, Any], name: str, *, maximum: int) -> list[int]:
    value = args.get(name)
    if (
        not isinstance(value, list)
        or not 1 <= len(value) <= maximum
        or not all(_is_int(each) and each > 0 for each in value)
    ):
        raise BridgeError(f'"{name}" must be a list of 1 to {maximum} whole numbers')
    return value


def str_list_arg(
    args: dict[str, Any], name: str, *, maximum: int, max_chars: int, minimum: int = 0
) -> list[str]:
    value = args.get(name, [])
    if (
        not isinstance(value, list)
        or not minimum <= len(value) <= maximum
        or not all(isinstance(each, str) and 0 < len(each) <= max_chars for each in value)
    ):
        raise BridgeError(
            f'"{name}" must be a list of {minimum} to {maximum} texts, '
            f"each up to {max_chars} characters"
        )
    return value


def scope_arg(col: Collection, args: dict[str, Any], name: str = "scope") -> frozenset[int] | None:
    """The cards a search is narrowed to: a pack's lessons, its outside list, broken
    cards, or one folder of a grouping."""
    raw = args.get(name)
    if raw is None:
        return None
    if not isinstance(raw, dict) or raw.get("kind") not in SCOPE_KINDS:
        raise BridgeError(f'"{name}.kind" must be one of {", ".join(SCOPE_KINDS)}')
    if raw["kind"] == "problems":
        reason = raw.get("reason")
        if reason is not None and reason not in health.REASONS:
            raise BridgeError(f'"{name}.reason" must be one of {", ".join(health.REASONS)}')
        return frozenset(health.find_problems(col).cards(reason))
    if raw["kind"] == "group":
        data, grouped, _, path = folder_arg(col, raw)
        return frozenset(cards_in(data, grouped, path))
    resolved = resolve(col, pack_store().get(str_arg(raw, "pack", max_chars=40)))
    if raw["kind"] == "outside":
        return resolved.outside
    session_ids = str_list_arg(
        raw, "sessionIds", minimum=1, maximum=MAX_SCOPE_SESSIONS, max_chars=200
    )
    return frozenset().union(*(resolved.session(each).card_ids for each in session_ids))


def packs_for(col: Collection, wanted: bool) -> list[PackCards]:
    """The installed packs matched against the collection, when weeks are wanted."""
    if not wanted or _pack_store is None:
        return []
    return [resolve(col, pack) for pack in _pack_store.load_all()]


def folder_arg(col: Collection, args: dict[str, Any]) -> tuple[DeckCards, Grouped, str, FolderPath]:
    """One folder of one grouping of one deck: {"deckId", "grouping", "path"}."""
    data = load_deck(col, int_arg(args, "deckId", minimum=1))
    grouping_id = str_arg(args, "grouping", max_chars=MAX_GROUPING_CHARS)
    grouped = group(col, data, grouping_id, packs_for(col, grouping_id == "week"))
    return data, grouped, grouping_id, check_path(args.get("path", []))


def tag_filter_arg(args: dict[str, Any]) -> str | None:
    if args.get("tag") is None:
        return None
    return clean_tag(str_arg(args, "tag", max_chars=MAX_TAG_CHARS))


def picture_arg(args: dict[str, Any], name: str) -> Picture | None:
    """A picture sent as {"data": base64, "mime", "side", "caption"}, or None."""
    raw = args.get(name)
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise BridgeError(f'"{name}" must be an object or null')
    encoded = str_arg(raw, "data", max_chars=MAX_PICTURE_MESSAGE_CHARS)
    try:
        data = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as error:
        raise BridgeError(f'"{name}.data" is not base64: {error}') from error
    return Picture(
        data=data,
        mime=str_arg(raw, "mime", max_chars=40),
        side=str_arg(raw, "side", max_chars=10, default="front"),
        caption=str_arg(raw, "caption", max_chars=MAX_CAPTION_CHARS, default=""),
    )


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


def _deck_tree(col: Collection, _args: dict[str, Any]) -> dict[str, Any]:
    return deck_tree_message(build_deck_tree(col))


def _search(col: Collection, args: dict[str, Any]) -> dict[str, Any]:
    state = str_arg(args, "state", max_chars=20, default="all")
    if state not in STATES:
        raise BridgeError(f'"state" must be one of {", ".join(STATES)}')
    kind = str_arg(args, "kind", max_chars=20, default="all")
    if kind not in KINDS:
        raise BridgeError(f'"kind" must be one of {", ".join(KINDS)}')
    results = search_groups(
        col,
        text=str_arg(args, "text", max_chars=200, default=""),
        state=state,
        kind=kind,
        deck_id=optional_int_arg(args, "deckId", minimum=1),
        limit=int_arg(args, "limit", minimum=1, maximum=MAX_RESULTS, default=DEFAULT_RESULTS),
        tag=tag_filter_arg(args),
        scope=scope_arg(col, args),
    )
    return groups_message(results)


def _group_detail(col: Collection, args: dict[str, Any]) -> dict[str, Any]:
    note_ids = int_list_arg(args, "noteIds", maximum=MAX_DETAIL_NOTES)
    card_ids = (
        frozenset(int_list_arg(args, "cardIds", maximum=MAX_CARD_IDS))
        if args.get("cardIds") is not None
        else None
    )
    return detail_message(group_detail(col, note_ids, card_ids))


def _tag_tree(col: Collection, _args: dict[str, Any]) -> dict[str, Any]:
    return tags_message(build_tag_tree(col))


def _check_up(col: Collection, _args: dict[str, Any]) -> dict[str, Any]:
    report = health.find_problems(col)
    counts = health.count_by_reason(col, report)
    return {
        "reasons": [{"reason": each.reason, "cards": each.cards, "on": each.on} for each in counts],
        "cards": sum(each.cards for each in counts),
        # Missing pictures are left on while media is still downloading.
        "on": sum(
            each.on
            for each in counts
            if not (each.reason == "missing-picture" and report.media_incomplete)
        ),
        "mediaIncomplete": report.media_incomplete,
    }


def _curriculum(col: Collection, _args: dict[str, Any]) -> dict[str, Any]:
    return {"packs": [pack_message(resolve(col, pack)) for pack in pack_store().load_all()]}


def installed_packs() -> list[Pack]:
    return [] if _pack_store is None else list(_pack_store.load_all())


def footprint_message(found: revert.Footprint, packs: int) -> dict[str, Any]:
    return {
        "cards": found.cards,
        "notes": found.notes,
        "presets": found.presets,
        "records": found.records,
        "packs": packs,
    }


def _revert_preview(col: Collection, _args: dict[str, Any]) -> dict[str, Any]:
    packs = installed_packs()
    return footprint_message(revert.footprint(col, packs), len(packs))


def _remove_pack(_col: Collection, args: dict[str, Any]) -> dict[str, Any]:
    pack_store().remove(str_arg(args, "key", max_chars=40))
    return {}


def _groupings(col: Collection, args: dict[str, Any]) -> dict[str, Any]:
    deck_id = int_arg(args, "deckId", minimum=1)
    packs = packs_for(col, bool_arg(args, "weeks", default=False))
    return choices_message(find_choices(col, deck_id, packs))


def _group_folders(col: Collection, args: dict[str, Any]) -> dict[str, Any]:
    data, grouped, _, path = folder_arg(col, args)
    return folders_message(folders_in(col, data, grouped, path))


def _note_counts(col: Collection, args: dict[str, Any]) -> dict[str, Any]:
    """What deleting these notes would remove, for the screen to say before it asks."""
    found = actions.count_notes(
        col, int_list_arg(args, "noteIds", maximum=actions.MAX_DELETE_NOTES)
    )
    return {"notes": found.notes, "cards": found.cards}


def _note_tags(col: Collection, args: dict[str, Any]) -> dict[str, Any]:
    notes, tags = tag_counts(col, int_list_arg(args, "noteIds", maximum=MAX_NOTES_PER_EDIT))
    return {"notes": notes, "tags": [{"name": name, "notes": count} for name, count in tags]}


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
        picture=picture_arg(args, "picture"),
    )
    changes, note_id = add_card(col, card)
    return changes, {"noteId": note_id, "deckName": col.decks.name(DeckId(card.deck_id))}


def _set_suspended(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    raw_ids = int_list_arg(args, "cardIds", maximum=MAX_CARD_IDS)
    suspended = bool_arg(args, "suspended")
    changes, label = set_suspended(col, raw_ids, suspended)
    # An unsuspended card goes back to new or review; the screen shows which.
    states = {str(card_id): state for card_id, state in card_states(col, raw_ids).items()}
    return changes, {"cardIds": raw_ids, "suspended": suspended, "states": states, "undo": label}


def _switch_deck(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    deck_id = int_arg(args, "deckId", minimum=1)
    on = bool_arg(args, "on")
    changes, changed = switch_deck(
        col, deck_id, on, with_subdecks=bool_arg(args, "withSubdecks", default=True)
    )
    return changes, {"deckId": deck_id, "on": on, "changed": changed}


def _switch_tag(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    tag = str_arg(args, "tag", max_chars=MAX_TAG_CHARS)
    on = bool_arg(args, "on")
    changes, changed = switch_tag(col, tag, on)
    return changes, {"tag": tag, "on": on, "changed": changed}


def _edit_tags(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    note_ids = int_list_arg(args, "noteIds", maximum=MAX_NOTES_PER_EDIT)
    changes = edit_tags(
        col,
        note_ids,
        add=str_list_arg(args, "add", maximum=MAX_TAGS_PER_EDIT, max_chars=MAX_TAG_CHARS),
        remove=str_list_arg(args, "remove", maximum=MAX_TAGS_PER_EDIT, max_chars=MAX_TAG_CHARS),
    )
    return changes, {"tags": list(tags_of(col, note_ids)), "undo": EDIT_UNDO_LABEL}


def _delete_notes(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    note_ids = int_list_arg(args, "noteIds", maximum=actions.MAX_DELETE_NOTES)
    changes, gone, label = actions.delete_notes(col, note_ids)
    return changes, {"notes": gone.notes, "cards": gone.cards, "undo": label}


def _move_cards(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    card_ids = int_list_arg(args, "cardIds", maximum=actions.MAX_MOVE_CARDS)
    deck_id = int_arg(args, "deckId", minimum=1)
    changes, moved, deck_name, label = actions.move_cards(col, card_ids, deck_id)
    return changes, {"moved": moved, "deckName": deck_name, "undo": label}


def _undo_change(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    label = str_arg(args, "label", max_chars=actions.MAX_UNDO_LABEL_CHARS)
    # Taking a step back is not itself something to undo from the screen.
    return actions.undo_change(col, label), {"undo": None}


def _only_this(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    """Turn on one lesson or folder and turn off the rest of its deck."""
    kind = str_arg(args, "kind", max_chars=10)
    if kind == "deck":
        changes, off, on, label = only_deck(col, int_arg(args, "deckId", minimum=1))
    elif kind == "folder":
        data, grouped, _, path = folder_arg(col, args)
        changes, off, on, label = only_folder(col, data, grouped, path)
    else:
        raise BridgeError('"kind" must be deck or folder')
    return changes, {"off": off, "on": on, "undo": label}


def _revert_all(col: Collection, _args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    """Take back what the add-on did to the collection, then delete the installed packs.

    The packs go after the collection step, since lessons turned off before the
    ledger existed are found through them. Removing the add-on's own settings
    and the add-on itself is anki_entry's part.
    """
    changes, found = revert.revert(col, installed_packs())
    removed = 0 if _pack_store is None else _pack_store.remove_all()
    # Anki's Edit > Undo can take the collection step back; the screen doesn't offer to.
    return changes, {**footprint_message(found, removed), "undo": None}


def _clean_up(col: Collection, _args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    changes, result = health.clean_up(col)
    return changes, {"suspended": result.suspended, "byReason": result.by_reason}


def _restore_cards(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    card_ids = int_list_arg(args, "cardIds", maximum=health.MAX_RESTORE)
    changes, restored = health.restore(col, card_ids)
    return changes, {"restored": restored}


def _switch_sessions(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    pack = pack_store().get(str_arg(args, "pack", max_chars=40))
    session_ids = str_list_arg(
        args, "sessionIds", minimum=1, maximum=MAX_SCOPE_SESSIONS, max_chars=200
    )
    on = bool_arg(args, "on")
    changes, changed = switch_sessions(col, pack, session_ids, on)
    return changes, {"on": on, "changed": changed}


def _switch_outside(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    pack = pack_store().get(str_arg(args, "pack", max_chars=40))
    on = bool_arg(args, "on")
    changes, changed = switch_outside(col, pack, on)
    return changes, {"on": on, "changed": changed}


def _switch_folder(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    data, grouped, grouping_id, path = folder_arg(col, args)
    on = bool_arg(args, "on")
    changes, changed = switch_folder(col, data, grouped, grouping_id, path, on)
    return changes, {"on": on, "changed": changed}


def _act_on_search(col: Collection, args: dict[str, Any]) -> tuple[OpChanges, dict[str, Any]]:
    """Apply one action to everything a search finds, not only the rows shown."""
    action = str_arg(args, "action", max_chars=20)
    if action not in SEARCH_ACTIONS:
        raise BridgeError(f'"action" must be one of {", ".join(SEARCH_ACTIONS)}')
    state = str_arg(args, "state", max_chars=20, default="all")
    kind = str_arg(args, "kind", max_chars=20, default="all")
    groups, complete = matching_groups(
        col,
        text=str_arg(args, "text", max_chars=200, default=""),
        state=state,
        kind=kind,
        deck_id=optional_int_arg(args, "deckId", minimum=1),
        tag=tag_filter_arg(args),
        scope=scope_arg(col, args),
    )
    if not groups:
        raise BridgeError("no cards match, so there is nothing to change")
    if not complete:
        raise BridgeError("too many cards match to change at once; narrow the search first")
    card_ids = [card for group in groups for card in group.card_ids]
    note_ids = sorted({note for group in groups for note in group.note_ids})
    if action in ("addTag", "removeTag"):
        name = [str_arg(args, "tagName", max_chars=MAX_TAG_CHARS)]
        changes = edit_tags(
            col,
            note_ids,
            add=name if action == "addTag" else [],
            remove=name if action == "removeTag" else [],
        )
        return changes, {"groups": len(groups), "cards": len(card_ids), "changed": len(note_ids)}
    active, suspended = switching.split_by_state(col, card_ids)
    position = col.add_custom_undo_entry(
        f"Turn {'off' if action == 'suspend' else 'on'} {len(groups)} search results"
    )
    if action == "suspend":
        switching.suspend(col, active)
    else:
        switching.unsuspend(col, suspended)
    changed = len(active) if action == "suspend" else len(suspended)
    changes = col.merge_undo_entries(position)
    return changes, {"groups": len(groups), "cards": len(card_ids), "changed": changed}


_SYNC_HANDLERS: Final[dict[str, Callable[[Collection, dict[str, Any]], dict[str, Any]]]] = {
    "home": _home,
    "decks": _decks,
    "deckTree": _deck_tree,
    "searchCards": _search,
    "readPace": _read_pace,
    "savePace": _save_pace,
    "groupDetail": _group_detail,
    "tagTree": _tag_tree,
    "checkUp": _check_up,
    "curriculum": _curriculum,
    "removePack": _remove_pack,
    "groupings": _groupings,
    "groupFolders": _group_folders,
    "noteCounts": _note_counts,
    "revertPreview": _revert_preview,
    "noteTags": _note_tags,
}
_OP_HANDLERS: Final[
    dict[str, Callable[[Collection, dict[str, Any]], tuple[OpChanges, dict[str, Any]]]]
] = {
    "addCard": _add_card,
    "setSuspended": _set_suspended,
    "switchDeck": _switch_deck,
    "switchTag": _switch_tag,
    "editTags": _edit_tags,
    "cleanUp": _clean_up,
    "restoreCards": _restore_cards,
    "switchSessions": _switch_sessions,
    "switchOutside": _switch_outside,
    "switchFolder": _switch_folder,
    "deleteNotes": _delete_notes,
    "moveCards": _move_cards,
    "undoChange": _undo_change,
    "onlyThis": _only_this,
    "actOnSearch": _act_on_search,
    "revertAll": _revert_all,
}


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


def deck_tree_message(decks: tuple[DeckEntry, ...]) -> dict[str, Any]:
    return {
        "decks": [
            {
                "id": deck.id,
                "name": deck.name,
                "parentId": deck.parent_id,
                "filtered": deck.filtered,
                "new": deck.new,
                "learning": deck.learning,
                "review": deck.review,
                "due": deck.due,
                "ownCards": deck.own_cards,
                "ownActive": deck.own_active,
                "cards": deck.cards,
                "active": deck.active,
            }
            for deck in decks
        ]
    }


def groups_message(results: GroupResults) -> dict[str, Any]:
    return {
        "totalGroups": results.total_groups,
        "totalCards": results.total_cards,
        "complete": results.complete,
        "groups": [
            {
                "key": group.key,
                "noteIds": list(group.note_ids),
                "cardIds": list(group.card_ids),
                "deck": group.deck,
                "kind": group.kind,
                "question": group.question,
                "answer": group.answer,
                "image": group.image,
                "copies": group.copies,
                "occlusion": group.occlusion,
                "tags": list(group.tags),
                "nextIn": group.next_in,
                "interval": group.interval,
                "lapses": group.lapses,
                "reviews": group.reviews,
                "states": group.states,
                "due": group.due,
            }
            for group in results.groups
        ],
    }


def detail_message(detail: GroupDetail) -> dict[str, Any]:
    return {
        "noteType": detail.note_type,
        "shape": detail.shape,
        "fields": [{"name": name, "text": text} for name, text in detail.fields],
        "cards": [
            {
                "id": card.id,
                "noteId": card.note_id,
                "label": card.label,
                "state": card.state,
                "due": card.due,
            }
            for card in detail.cards
        ],
        "totalCards": detail.total_cards,
        "tags": list(detail.tags),
        "decks": list(detail.decks),
    }


def tags_message(tags: tuple[TagEntry, ...]) -> dict[str, Any]:
    return {
        "tags": [
            {"name": tag.name, "notes": tag.notes, "cards": tag.cards, "active": tag.active}
            for tag in tags
        ]
    }


def choices_message(found: Choices) -> dict[str, Any]:
    return {
        "deckId": found.deck_id,
        "cards": found.cards,
        "auto": found.auto,
        "choices": [
            {
                "id": choice.id,
                "kind": choice.kind,
                "name": choice.name,
                "folders": choice.fit.folders,
                "covered": choice.fit.covered,
                "total": choice.fit.total,
                "score": round(choice.fit.score, 2),
                "fits": choice.fits,
                "same": [{"kind": kind, "name": name} for kind, name in choice.same],
            }
            for choice in found.choices
        ],
    }


def folders_message(nodes: tuple[FolderNode, ...]) -> dict[str, Any]:
    return {
        "folders": [
            {
                "path": list(node.path),
                "cards": node.cards,
                "active": node.active,
                "folders": node.folders,
            }
            for node in nodes
        ]
    }


def pack_message(resolved: PackCards, today: date | None = None) -> dict[str, Any]:
    pack = resolved.pack
    day = today or date.today()
    return {
        "key": pack.module.key,
        "name": pack.module.name,
        "start": pack.module.starts.isoformat(),
        "end": pack.module.ends.isoformat(),
        "weeks": [
            {"week": week.number, "title": week.title, "start": week.starts.isoformat()}
            for week in sorted(pack.weeks, key=lambda week: week.number)
        ],
        "sessions": [
            {
                "id": each.session.id,
                "week": each.session.week,
                "order": each.session.order,
                "title": each.session.title,
                "kind": each.session.kind,
                "available": each.session.available.isoformat(),
                "taught": is_taught(each.session, day),
                "cards": each.counts.cards,
                "active": each.counts.active,
                "due": each.counts.due,
            }
            for each in sorted(
                resolved.sessions, key=lambda each: (each.session.week, each.session.order)
            )
        ],
        "outside": {
            "cards": resolved.outside_counts.cards,
            "active": resolved.outside_counts.active,
            "due": resolved.outside_counts.due,
        },
        "listedNotes": resolved.listed_notes,
        "foundNotes": resolved.found_notes,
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
