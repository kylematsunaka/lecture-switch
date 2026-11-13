"""Topic folders for a deck with no organization of its own, built from the words its notes share.

1. Each note's text is cut into words, and into two-word phrases where the
   words sit side by side. Filler words ("the", "which") are dropped and
   plurals folded, so "arteries" and "artery" are one word.
2. A term is kept when enough notes share it and it isn't on so much of the
   deck that it says nothing.
3. The term found on the most notes not yet filed becomes a folder holding
   those notes. A phrase counts a little more than a single word, so "brachial
   plexus" wins over "plexus" when they cover about the same notes.
4. That repeats until no term covers enough of what's left. The rest stay
   unfiled.
5. A folder too long to read splits once more, the same way.

Nothing here is a model or a guess: the same notes always give the same
folders, and a note is in a folder because its text holds the folder's name.
The cost is roughness. Synonyms split ("fibularis" and "peroneus"), and a note
with no words can't be filed.
"""

from __future__ import annotations

import heapq
import math
import re
from collections import Counter
from collections.abc import Mapping, Set
from typing import Final

# A term must be on at least this many notes to be a folder.
MIN_SHARED = 4
# A term on more than this share of the notes describes the deck, not a part of it.
MAX_SHARE = 0.2
# A deck this size gets at most about this many folders at one level.
TARGET_FOLDERS = 60
# A folder with more notes than this splits once.
SPLIT_OVER = 60
# Inside a folder being split, a term may be on up to this share of its notes.
MAX_SHARE_INSIDE = 0.6
# How much more a two-word phrase counts than a single word covering the same notes.
PHRASE_WEIGHT = 1.25
MIN_WORD_CHARS = 3
MAX_WORD_CHARS = 30

_WORD = re.compile("[^\\W\\d_]+(?:['\u2019-][^\\W\\d_]+)*")
# Punctuation that ends a phrase: words on either side of it aren't "side by side".
_BREAK = re.compile('[.,;:!?()\\[\\]{}|/\\\\\u2013\u2014\n\r\t"\u201c\u201d]+')
# Words that carry no topic: grammar, the way cards are worded ("name the
# structure indicated by the arrow"), positions and colours. They are skipped,
# and a phrase doesn't reach across one.
_STOP_WORDS: Final = """
    a about above after again against all also am an and any are as at be because been
    before being below between both but by can cannot could did do does doing down during
    each either few for from further had has have having he her here hers him his how if
    in into is it its itself just may might more most must my no nor not of off on once
    one only or other our out over own same she should so some such than that the their
    them then there these they this those through to too two under until up upon very
    was we were what when where which while who whom whose why will with within without
    would you your

    answer arrow called card define defined definition describe described diagram example
    examples figure following found identified identify image include includes including
    indicated known label labeled labelled located name named names note often picture
    probe question refer refers see show shown slide structure structures term terms three
    type types usually via true false yes

    anterior posterior superior inferior medial lateral proximal distal left right deep
    superficial internal external upper lower dorsal ventral cranial caudal front back
    side top bottom

    red blue green yellow purple orange teal pink black white grey gray
"""
_STOP: Final = frozenset(_STOP_WORDS.split())

FolderPath = tuple[str, ...]


def topic_paths(texts: Mapping[int, str]) -> dict[int, FolderPath]:
    """Each note's topic folder, keyed by note id. A note with no shared term is left out.

    `texts` maps a note id to its readable text (question and answer).
    """
    surfaces: dict[str, Counter[str]] = {}
    terms_of = {note: _terms(text, surfaces) for note, text in texts.items()}
    notes = set(terms_of)
    if len(notes) < MIN_SHARED * 2:
        return {}
    limit = max(MIN_SHARED, int(len(notes) * MAX_SHARE))
    # Bigger decks need bigger folders, or there are too many to read.
    least = max(MIN_SHARED, math.ceil(len(notes) / (TARGET_FOLDERS * 4)))
    paths: dict[int, FolderPath] = {}
    for term, members in _cover(terms_of, notes, least, limit, frozenset()):
        name = _display(term, surfaces)
        if len(members) <= SPLIT_OVER:
            paths.update((note, (name,)) for note in members)
            continue
        inside = {note: terms_of[note] for note in members}
        used = frozenset({term, *term.split(" ")})
        most = int(len(members) * MAX_SHARE_INSIDE)
        # Inside a folder, phrases go first: "Axillary nerve" says more than "Axillary".
        found = _cover(inside, set(members), MIN_SHARED, most, used, phrases_only=True)
        filed = {note for _, sub_members in found for note in sub_members}
        found += _cover(inside, set(members) - filed, MIN_SHARED, most, used)
        paths.update((note, (name,)) for note in members)
        for sub_term, sub_members in found:
            sub_name = _display(sub_term, surfaces)
            paths.update((note, (name, sub_name)) for note in sub_members)
    return paths


def _terms(text: str, surfaces: dict[str, Counter[str]]) -> frozenset[str]:
    """The words and side-by-side phrases of one note, plurals folded."""
    found: set[str] = set()
    for run in _BREAK.split(text):
        previous: tuple[str, str] | None = None
        for match in _WORD.finditer(run):
            raw = match.group()
            lowered = raw.casefold()
            if not MIN_WORD_CHARS <= len(lowered) <= MAX_WORD_CHARS or lowered in _STOP:
                previous = None
                continue
            stem = _singular(lowered)
            found.add(stem)
            surfaces.setdefault(stem, Counter())[lowered] += 1
            if previous is not None and previous[0] != stem:
                phrase = f"{previous[0]} {stem}"
                found.add(phrase)
                surfaces.setdefault(phrase, Counter())[f"{previous[1]} {lowered}"] += 1
            previous = (stem, lowered)
    return frozenset(found)


def _singular(word: str) -> str:
    """Fold common English plurals: "arteries" and "artery", "plexuses" and "plexus"."""
    if len(word) > 4 and word.endswith("ies"):
        return f"{word[:-3]}y"
    if len(word) > 4 and word.endswith(("ses", "xes", "zes", "ches", "shes")):
        return word[:-2]
    if len(word) > 3 and word.endswith("s") and not word.endswith(("ss", "us", "is")):
        return word[:-1]
    return word


def _cover(
    terms_of: Mapping[int, Set[str]],
    notes: set[int],
    least: int,
    limit: int,
    skip: Set[str],
    phrases_only: bool = False,
) -> list[tuple[str, list[int]]]:
    """Folders chosen greedily: (term, its notes), largest remaining cover first.

    Terminates: each pass either files at least `least` notes or lowers one
    term's count, and both are bounded.
    """
    postings: dict[str, set[int]] = {}
    for note in notes:
        for term in terms_of[note]:
            if term not in skip and (" " in term or not phrases_only):
                postings.setdefault(term, set()).add(note)
    usable = {term: members for term, members in postings.items() if least <= len(members) <= limit}
    heap = [(-_weight(term, len(members)), term) for term, members in usable.items()]
    heapq.heapify(heap)
    unfiled = set(notes)
    chosen: list[tuple[str, list[int]]] = []
    while heap:
        stale, term = heapq.heappop(heap)
        gain = usable[term] & unfiled
        if len(gain) < least:
            continue
        fresh = -_weight(term, len(gain))
        # Counts only fall, so a term whose count hasn't changed is still the best.
        if fresh != stale:
            heapq.heappush(heap, (fresh, term))
            continue
        chosen.append((term, sorted(gain)))
        unfiled -= gain
    return chosen


def _weight(term: str, count: int) -> float:
    return count * PHRASE_WEIGHT if " " in term else float(count)


def _display(term: str, surfaces: Mapping[str, Counter[str]]) -> str:
    """The spelling notes use most, with a capital: "Brachial plexus"."""
    spellings = surfaces.get(term)
    if not spellings:
        return term.capitalize()
    best = min(spellings.items(), key=lambda item: (-item[1], item[0]))[0]
    return best[:1].upper() + best[1:]
