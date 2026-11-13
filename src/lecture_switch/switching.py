"""On/off switches over any set of cards: a tag, a lesson in a pack, a clean-up.

Off suspends the set's cards. On unsuspends them, except the cards that were
already suspended when the set went off, so a leech the student parked stays
parked. Each kind of switch keeps its lists under its own collection config
key, so they sync with the collection and never mix with the deck switches.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence

from anki.cards import CardId
from anki.collection import Collection
from anki.consts import QUEUE_TYPE_SUSPENDED

MAX_KEPT = 50_000
MAX_RECORD_KEY_CHARS = 300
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
    if card_ids:
        col.sched.suspend_cards([CardId(card) for card in card_ids])


def unsuspend(col: Collection, card_ids: Sequence[int]) -> None:
    if card_ids:
        col.sched.unsuspend_cards([CardId(card) for card in card_ids])


def _is_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)
