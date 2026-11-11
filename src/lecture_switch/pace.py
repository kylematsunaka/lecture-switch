"""Daily pace, the one part of Anki's deck options most students need.

A deck's limits live in its options preset, which other decks may share, so
every read says how many other decks a change would also move.
"""

from __future__ import annotations

from dataclasses import dataclass

from anki.collection import Collection
from anki.decks import DeckId

MAX_PER_DAY = 9999
MIN_RETENTION = 0.70
MAX_RETENTION = 0.99


class PaceError(ValueError):
    """A pace request that breaks the contract."""


@dataclass(frozen=True)
class Pace:
    deck_id: int
    preset_name: str
    other_decks_sharing: int
    new_per_day: int
    reviews_per_day: int
    retention: float | None  # None while FSRS is off: retention means nothing then


def read_pace(col: Collection, deck_id: int) -> Pace:
    _check_normal_deck(col, deck_id)
    config = col.decks.config_dict_for_deck_id(DeckId(deck_id))
    sharing = len(col.decks.decks_using_config(config)) - 1
    retention = float(config.get("desiredRetention", 0.9)) if fsrs_enabled(col) else None
    return Pace(
        deck_id=deck_id,
        preset_name=str(config["name"]),
        other_decks_sharing=max(sharing, 0),
        new_per_day=int(config["new"]["perDay"]),
        reviews_per_day=int(config["rev"]["perDay"]),
        retention=retention,
    )


def save_pace(
    col: Collection,
    deck_id: int,
    new_per_day: int,
    reviews_per_day: int,
    retention: float | None,
) -> Pace:
    """Write the limits to the deck's preset and return the pace as now stored."""
    _check_normal_deck(col, deck_id)
    for label, value in (("new cards a day", new_per_day), ("reviews a day", reviews_per_day)):
        if not 0 <= value <= MAX_PER_DAY:
            raise PaceError(f"{label} must be 0 to {MAX_PER_DAY}, got {value}")
    if fsrs_enabled(col):
        if retention is None or not MIN_RETENTION <= retention <= MAX_RETENTION:
            raise PaceError(
                f"retention must be {MIN_RETENTION:.2f} to {MAX_RETENTION:.2f}, got {retention}"
            )
    elif retention is not None:
        raise PaceError("retention applies only when FSRS is on in Anki's preferences")
    config = col.decks.config_dict_for_deck_id(DeckId(deck_id))
    config["new"]["perDay"] = new_per_day
    config["rev"]["perDay"] = reviews_per_day
    if retention is not None:
        config["desiredRetention"] = round(retention, 2)
    col.decks.update_config(config)
    return read_pace(col, deck_id)


def fsrs_enabled(col: Collection) -> bool:
    return bool(col.get_config("fsrs", False))


def _check_normal_deck(col: Collection, deck_id: int) -> None:
    deck = col.decks.get(DeckId(deck_id), default=False)
    if deck is None:
        raise PaceError(f"no deck with id {deck_id}")
    if deck["dyn"]:
        raise PaceError("a filtered deck has no daily pace of its own")
