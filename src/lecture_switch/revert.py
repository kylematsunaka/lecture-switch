"""Settings > Revert: take back everything Lecture Switch did to a collection.

One step in Anki's undo list takes back what the add-on did to the collection
(deck option presets excepted: Anki can't undo those):
- every card it turned off comes back on: the ledger of cards it suspended
  (switching.LEDGER_KEY), and, for switches turned off before the ledger
  existed, each switch's cards less the ones that were suspended already;
- its own tags (LectureSwitch::...) come off every note;
- deck option presets it changed get their old limits back;
- its records in the collection config are deleted.

It leaves what the student did by hand on purpose: cards and notes they added,
edited, moved, tagged or deleted. That is their own work, and Anki's Browse and
undo list cover it.

Curriculum packs, the add-on's settings and the screen's preferences live
outside the collection; anki_entry and the screen remove those once this step
has succeeded.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final

from anki.cards import CardId
from anki.collection import Collection, OpChanges, SearchNode
from anki.decks import DeckId

from . import curriculum, decks, grouping, health, pace, switching, tags
from .fit import find_choices
from .pack import Pack

TAG_ROOT: Final = "LectureSwitch"
UNDO_LABEL: Final = "Revert Lecture Switch"
CONFIG_KEYS: Final = (
    decks.OFF_KEY,
    tags.TAGS_OFF_KEY,
    grouping.FOLDERS_OFF_KEY,
    curriculum.SESSIONS_OFF_KEY,
    health.CLEAN_KEY,
    switching.LEDGER_KEY,
    pace.BEFORE_KEY,
)
_MISSING: Final = object()


@dataclass(frozen=True)
class Footprint:
    """What Lecture Switch has changed in a collection, as counts."""

    # Cards it turned off that are still off.
    cards: int
    # Notes carrying one of its tags.
    notes: int
    # Deck option presets whose daily limits it changed.
    presets: int
    # Its records in the collection config.
    records: int

    @property
    def empty(self) -> bool:
        return self.cards == self.notes == self.presets == self.records == 0


def footprint(col: Collection, packs: Sequence[Pack]) -> Footprint:
    """What `revert` would take back."""
    return Footprint(
        cards=len(cards_to_restore(col, packs)),
        notes=len(tagged_notes(col)),
        presets=len(pace.read_before(col)),
        records=len(_records_present(col)),
    )


def revert(col: Collection, packs: Sequence[Pack]) -> tuple[OpChanges, Footprint]:
    """Take back what the add-on did to the collection, as one undo step.

    `packs` are the installed curriculum packs, read here only to find lessons
    turned off before the ledger existed; deleting them is the caller's job.
    """
    cards = sorted(cards_to_restore(col, packs))
    notes = tagged_notes(col)
    # Anki can't undo a preset change and clears its undo list when one is made,
    # so presets go first and the undo step starts after them.
    presets = pace.restore_presets(col)
    position = col.add_custom_undo_entry(UNDO_LABEL)
    if cards:
        # Straight to Anki, not switching.unsuspend: the ledger is deleted below.
        col.sched.unsuspend_cards([CardId(card) for card in cards])
    if notes:
        # Removes the tag and every tag under it, from the notes and the tag list.
        col.tags.remove(TAG_ROOT)
    records = _records_present(col)
    for key in records:
        col.remove_config(key)
    return col.merge_undo_entries(position), Footprint(
        cards=len(cards), notes=len(notes), presets=presets, records=len(records)
    )


def cards_to_restore(col: Collection, packs: Sequence[Pack]) -> set[int]:
    """Suspended cards the add-on turned off, wherever it recorded them."""
    wanted = switching.read_ledger(col)
    wanted |= set(health.read_clean_state(col)["off"])
    wanted |= _from_deck_switches(col)
    wanted |= _from_tag_switches(col)
    if col.get_config(curriculum.SESSIONS_OFF_KEY, default=None) or col.get_config(
        grouping.FOLDERS_OFF_KEY, default=None
    ):
        resolved = [curriculum.resolve(col, pack) for pack in packs]
        wanted |= _from_lesson_switches(col, packs, resolved)
        wanted |= _from_folder_switches(col, resolved)
    _, suspended = switching.split_by_state(col, wanted)
    return set(suspended)


def tagged_notes(col: Collection) -> list[int]:
    """Notes carrying a LectureSwitch tag or one under it."""
    query = col.build_search_string(SearchNode(tag=TAG_ROOT))
    return [int(note) for note in col.find_notes(query)]


def _records_present(col: Collection) -> list[str]:
    return [key for key in CONFIG_KEYS if col.get_config(key, default=_MISSING) is not _MISSING]


# Switches turned off before the ledger: each one's cards, less the ones it found
# suspended already (its "parked" list), the way switching it on would.


def _from_deck_switches(col: Collection) -> set[int]:
    found: set[int] = set()
    for key, parked in decks.read_off_record(col).items():
        if col.decks.name_if_exists(DeckId(int(key))) is None:
            continue
        found.update(set(decks.suspended_cards(col, int(key))) - set(parked))
    return found


def _from_tag_switches(col: Collection) -> set[int]:
    found: set[int] = set()
    for key, parked in switching.read_record(col, tags.TAGS_OFF_KEY).items():
        found.update(set(tags.cards_with_tag(col, key)) - set(parked))
    return found


def _from_lesson_switches(
    col: Collection, packs: Sequence[Pack], resolved: Sequence[curriculum.PackCards]
) -> set[int]:
    record = switching.read_record(col, curriculum.SESSIONS_OFF_KEY)
    found: set[int] = set()
    for pack, cards in zip(packs, resolved, strict=True):
        for each in cards.sessions:
            parked = record.get(curriculum.record_key(pack, each.session))
            if parked is not None:
                found.update(each.card_ids - set(parked))
        parked = record.get(f"{pack.module.key}/outside")
        if parked is not None:
            found.update(cards.outside - set(parked))
    return found


def _from_folder_switches(col: Collection, resolved: Sequence[curriculum.PackCards]) -> set[int]:
    """Folder switches are recorded by a one-way hash, so every folder is tried.

    The Cards tab files top-level decks, so their groupings are the ones tried.
    This reads every top-level deck under every way of filing it: slow, and
    only ever needed for switches turned off before the ledger existed.
    """
    record = switching.read_record(col, grouping.FOLDERS_OFF_KEY)
    found: set[int] = set()
    for entry in col.decks.all_names_and_ids(skip_empty_default=True, include_filtered=False):
        if not record:
            break
        if "::" in entry.name:
            continue
        deck_id = int(entry.id)
        data = grouping.load_deck(col, deck_id)
        for choice in find_choices(col, deck_id, resolved).choices:
            if choice.id == "none" or not record:
                continue
            grouped = grouping.group(col, data, choice.id, resolved)
            for path in _every_folder(grouped):
                parked = record.pop(grouping.record_key(deck_id, choice.id, path), None)
                if parked is not None:
                    found.update(grouping.cards_in(data, grouped, path) - set(parked))
    return found


def _every_folder(grouped: grouping.Grouped) -> set[grouping.FolderPath]:
    folders: set[grouping.FolderPath] = {(grouping.OTHER,)}
    for paths in grouped.paths.values():
        for path in paths:
            folders.update(path[:depth] for depth in range(1, len(path) + 1))
    return folders
