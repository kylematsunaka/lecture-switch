"""On/off switches over any set of cards: a tag, a lesson in a pack, a clean-up.

Off suspends the set's cards. On unsuspends them, except the cards that were
already suspended when the set went off, so a leech the student parked stays
parked. Each kind of switch keeps its lists under its own collection config
key, so they sync with the collection and never mix with the deck switches.

Every card the add-on suspends also goes into one ledger (LEDGER_KEY), and
leaves it when the add-on unsuspends it, so Settings > Revert can find every
card Lecture Switch turned off whichever switch did it. `suspend` and
`unsuspend` here are the only way the add-on suspends cards.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from typing import Final

from anki.cards import CardId
from anki.collection import Collection
from anki.consts import QUEUE_TYPE_SUSPENDED

MAX_KEPT = 50_000
MAX_RECORD_KEY_CHARS = 300
# Collection config: the ids of cards the add-on suspended and hasn't unsuspended.
LEDGER_KEY: Final = "lectureSwitchSuspended"
MAX_LEDGER = 500_000
_CHUNK = 500

Record = dict[str, list[int]]


def read_record(col: Collection, config_key: str) -> Record:
    """{switch name: [cards suspended before it went off]}.

    Anything malformed (a hand edit, another add-on) is dropped rather than
    trusted: the worst case is that a parked card gets unsuspended.
    """
    raw = col.get_config(config_key, default={})
    if not isinstance(raw, dict):
        return {}
    record: Record = {}
    for key, value in raw.items():
        if (
            not isinstance(key, str)
            or len(key) > MAX_RECORD_KEY_CHARS
            or not isinstance(value, list)
        ):
            continue
        record[key] = [card for card in value if _is_int(card)][:MAX_KEPT]
    return record


def split_by_state(col: Collection, card_ids: Iterable[int]) -> tuple[list[int], list[int]]:
    """(cards that can be studied, cards that are suspended), ids that don't exist left out."""
    if col.db is None:
        raise RuntimeError("the collection is closed")
    ordered = sorted(set(card_ids))
    active: list[int] = []
    suspended: list[int] = []
    for start in range(0, len(ordered), _CHUNK):
        chunk = ordered[start : start + _CHUNK]
        placeholders = ",".join("?" for _ in chunk)
        rows = col.db.all(
            f"select id, queue from cards where id in ({placeholders})",  # noqa: S608
            *chunk,
        )
        for card_id, queue in rows:
            (suspended if int(queue) == QUEUE_TYPE_SUSPENDED else active).append(int(card_id))
    return active, suspended


def turn_off(col: Collection, record: Record, key: str, card_ids: Iterable[int]) -> int:
    """Suspend the set's cards and remember which were suspended already."""
    active, suspended = split_by_state(col, card_ids)
    # Only a set that is on gets a list. One that's already all suspended keeps
    # what it has, so On later still brings its cards back.
    if active and key not in record:
        record[key] = suspended[:MAX_KEPT]
    suspend(col, active)
    return len(active)


def turn_on(col: Collection, record: Record, key: str, card_ids: Iterable[int]) -> int:
    """Unsuspend the set's cards, except the ones parked before it went off."""
    kept = set(record.pop(key, []))
    _, suspended = split_by_state(col, card_ids)
    to_unsuspend = [card for card in suspended if card not in kept]
    unsuspend(col, to_unsuspend)
    return len(to_unsuspend)


def suspend(col: Collection, card_ids: Sequence[int]) -> None:
    """Suspend cards that are on, and enter them in the ledger.

    Callers pass cards that are on (split_by_state); a card that was suspended
    already belongs to whoever suspended it, so it must not be passed here.
    """
    if card_ids:
        col.sched.suspend_cards([CardId(card) for card in card_ids])
        _write_ledger(col, read_ledger(col) | set(card_ids))


def unsuspend(col: Collection, card_ids: Sequence[int]) -> None:
    """Unsuspend cards, and take them out of the ledger."""
    if card_ids:
        col.sched.unsuspend_cards([CardId(card) for card in card_ids])
        ledger = read_ledger(col)
        if not ledger.isdisjoint(card_ids):
            _write_ledger(col, ledger - set(card_ids))


def read_ledger(col: Collection) -> set[int]:
    """Cards the add-on suspended. A malformed ledger reads as empty rather than trusted."""
    raw = col.get_config(LEDGER_KEY, default="")
    if not isinstance(raw, str):
        return set()
    try:
        return decode_ids(raw)
    except ValueError:
        return set()


def _write_ledger(col: Collection, ledger: set[int]) -> None:
    # Undoable, so it rolls back with the change that wrote it.
    col.set_config(LEDGER_KEY, encode_ids(ledger), undoable=True)


# Anki sends the collection config on every sync and asks add-ons to keep it to
# a few kilobytes. Card ids are millisecond times, mostly in runs a deck's import
# made, so the ledger is kept as runs: each is "gap+length" in base 36, where the
# gap is from the end of the run before. 12,000 ids in runs fit in a few dozen
# characters; scattered ones cost about 9 characters each.
_RUN_SEPARATOR: Final = ","
_LENGTH_MARK: Final = "+"


def encode_ids(ids: Iterable[int]) -> str:
    """Card ids as text: sorted runs of consecutive ids, at most MAX_LEDGER of them."""
    ordered = sorted({each for each in ids if _is_int(each) and each > 0})[:MAX_LEDGER]
    runs: list[str] = []
    previous_end = 0
    index = 0
    while index < len(ordered):
        start = ordered[index]
        length = 1
        while index + length < len(ordered) and ordered[index + length] == start + length:
            length += 1
        gap = _base36(start - previous_end)
        runs.append(gap if length == 1 else f"{gap}{_LENGTH_MARK}{_base36(length)}")
        previous_end = start + length - 1
        index += length
    return _RUN_SEPARATOR.join(runs)


def decode_ids(text: str) -> set[int]:
    """The ids `encode_ids` wrote. Raises ValueError for text it didn't write."""
    ids: set[int] = set()
    if text == "":
        return ids
    previous_end = 0
    for run in text.split(_RUN_SEPARATOR):
        gap_text, mark, length_text = run.partition(_LENGTH_MARK)
        gap = int(gap_text, 36)
        length = int(length_text, 36) if mark else 1
        if gap <= 0 or length <= 0 or len(ids) + length > MAX_LEDGER:
            raise ValueError("not a card ledger")
        start = previous_end + gap
        ids.update(range(start, start + length))
        previous_end = start + length - 1
    return ids


def _base36(value: int) -> str:
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    if value <= 0:
        raise ValueError("ids must increase")
    text = ""
    while value:
        value, digit = divmod(value, 36)
        text = digits[digit] + text
    return text


def _is_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)
