"""Fill an Anki test profile with the decks a typical student keeps, to try the add-on on.

    uv run python scripts/make_sample_decks.py \
        --into "$HOME/Library/Application Support/Anki2/Lecture Switch Test/collection.anki2" \
        --personal fixtures/private/personal/collection.anki2

Close Anki first. The collection is copied to `--backups` before anything is
added, and the script refuses to run twice on one collection.

What it adds, and what each deck is there to exercise:

    Step 1 Boards              a shared deck filed by tags, two tag trees, mostly switched off
    MSK lectures               self-made, flat, typed up lecture by lecture; four planted problems
    FIM biochem                self-made, filed by the owner's own week tags, all studied
    Micro bugs                 its own note type, with a Category field that repeats
    Missed on practice exams   ten cards: too small to file
    Default                    three strays nobody filed
    Cram for the MSK quiz      a filtered deck over studied lecture cards

`--personal` also brings three language decks from a personal collection, with
their review history: one in subdecks, one flat.

Without `--into` it only writes the package (`--out`), which Anki's own
File > Import takes too. The card text is in `sample_content.py`: filler for
testing, not for studying.

The decks are built in a scratch collection and brought in through Anki's
importer, so the only raw SQL here (backdating notes to the day a student
would have typed them) never touches a real collection.
"""

from __future__ import annotations

import argparse
import shutil
import sys
import tempfile
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import TYPE_CHECKING

from anki.collection import (
    Collection,
    ExportAnkiPackageOptions,
    ImportAnkiPackageOptions,
    ImportAnkiPackageRequest,
    NoteIdsLimit,
    SearchNode,
)
from anki.decks import DeckId
from anki.notes import Note, NoteId

import sample_content as content

if TYPE_CHECKING:
    # Importing anki.cards before anki.collection trips a circular import in Anki's library.
    from anki.cards import CardId

REPO = Path(__file__).resolve().parent.parent
DEFAULT_OUT = REPO / "fixtures" / "private" / "sample-decks.apkg"
DEFAULT_BACKUPS = REPO / "fixtures" / "private" / "backups"

STEP1_DECK = "Step 1 Boards"
LECTURES_DECK = "MSK lectures"
FIM_DECK = "FIM biochem"
MICRO_DECK = "Micro bugs"
MISSED_DECK = "Missed on practice exams"
DEFAULT_DECK = "Default"
CRAM_DECK = "Cram for the MSK quiz"
SAMPLE_DECKS = (STEP1_DECK, LECTURES_DECK, FIM_DECK, MICRO_DECK, MISSED_DECK)
# Decks taken from a personal collection: no pictures to go missing.
PERSONAL_DECKS = ("500 Common Japanese", "Hangeul (Korean Alphabet)", "RTK 1")
BUG_TYPE = "Bug"
# A student switches a shared deck on system by system.
STEP1_SYSTEMS_ON = ("Cardiology", "Microbiology")
# Seconds between one note and the next in a sitting.
TYPING_GAP = 75
CRAM_LIMIT = 20


class SampleError(RuntimeError):
    """A request this script refuses, with the reason and the fix."""


@dataclass(frozen=True)
class Made:
    """A note and the moment a student would have made it."""

    note_id: int
    at: datetime


@dataclass(frozen=True)
class DeckCount:
    """A top-level deck's cards, counted at home even while a filtered deck borrows them."""

    name: str
    cards: int
    on: int
    studied: int
    # For a filtered deck: the cards it has borrowed from other decks.
    borrowed: int = 0


# Building the decks, in a scratch collection.


def build_sample(col: Collection) -> None:
    """Add every sample deck to an empty scratch collection, studied and backdated."""
    add_bug_type(col)
    made = [
        *add_step1(col),
        *add_lectures(col),
        *add_fim(col),
        *add_micro(col),
        *add_missed(col),
        *add_strays(col),
    ]
    simulate_study(col)
    backdate(col, made)


def add_note(
    col: Collection, notetype: str, deck: str, fields: Sequence[str], tags: Sequence[str] = ()
) -> int:
    found = col.models.by_name(notetype)
    if found is None:
        raise SampleError(f"no note type named {notetype}")
    deck_id = col.decks.id(deck)
    if deck_id is None:
        raise SampleError(f"couldn't make the deck {deck}")
    note: Note = col.new_note(found)
    for index, value in enumerate(fields):
        note.fields[index] = value
    note.tags = list(tags)
    col.add_note(note, deck_id)
    return int(note.id)


def sitting(start: tuple[int, int, int, int, int], note_ids: Iterable[int]) -> list[Made]:
    """Notes made one after another, starting at `start`."""
    first = datetime(*start)
    return [
        Made(note_id, first + timedelta(seconds=index * TYPING_GAP))
        for index, note_id in enumerate(note_ids)
    ]


def article(noun: str) -> str:
    return "an" if noun[:1].lower() in "aeiou" else "a"


def lower_first(text: str) -> str:
    """ "Supportive care" inside a sentence; "MRSA" and "A proton pump..." read fine as they are."""
    return text[:1].lower() + text[1:] if text[1:2].islower() else text


def add_step1(col: Collection) -> list[Made]:
    """A shared boards deck: every note tagged by system, most also by the resource it follows."""
    made: list[Made] = []
    systems = list(dict.fromkeys(drug.system for drug in content.DRUGS))
    for day, system in enumerate(systems):
        ids: list[int] = []
        for drug in (each for each in content.DRUGS if each.system == system):
            tags = [f"#Step1::{system}::Pharmacology", f"#Resource::Sketchy_Pharm::{system}"]
            name = drug.name.lower()
            blanks = (
                f"{{{{c1::{drug.name}}}}} is {article(drug.drug_class)} "
                f"{{{{c2::{drug.drug_class}}}}}."
            )
            ids.append(add_note(col, "Cloze", STEP1_DECK, [blanks, ""], tags))
            for question, answer in (
                (f"How does {name} work?", drug.mechanism),
                (f"What is {name} used for?", drug.use),
                (f"Main unwanted effects of {name}?", drug.adverse),
            ):
                ids.append(add_note(col, "Basic", STEP1_DECK, [question, f"{answer}."], tags))
        made += sitting((2021, 3, 1 + day * 2, 19, 0), ids)

    categories = list(dict.fromkeys(bug.category for bug in content.BUGS))
    for day, category in enumerate(categories):
        ids = []
        folder = category.replace(" ", "_")
        tags = [f"#Step1::Microbiology::{folder}", f"#Resource::Sketchy_Micro::{folder}"]
        for bug in (each for each in content.BUGS if each.category == category):
            causes = f"{bug.name} causes {{{{c1::{lower_first(bug.disease)}}}}}."
            treated = f"Treatment of {bug.name}: {{{{c1::{lower_first(bug.treatment)}}}}}."
            ids.append(add_note(col, "Cloze", STEP1_DECK, [causes, ""], tags))
            ids.append(add_note(col, "Cloze", STEP1_DECK, [treated, ""], tags))
        made += sitting((2021, 4, 5 + day, 20, 15), ids)

    ids = []
    for disorder in content.DISORDERS:
        tags = [
            f"#Step1::Biochemistry::{disorder.group}",
            "#Resource::Boards_and_Beyond::Biochemistry",
        ]
        blanks = f"{{{{c1::{disorder.name}}}}} is caused by {{{{c2::{disorder.defect}}}}}."
        ids.append(add_note(col, "Cloze", STEP1_DECK, [blanks, ""], tags))
        for question, answer in (
            (f"Key findings in {disorder.name}?", disorder.findings),
            (f"How is {disorder.name} inherited?", disorder.inheritance),
        ):
            ids.append(add_note(col, "Basic", STEP1_DECK, [question, f"{answer}."], tags))
    made += sitting((2021, 5, 10, 18, 30), ids)

    ids = []
    for disease in content.DISEASES:
        # Pathology has no resource tag: not every card in a shared deck follows one.
        tags = [f"#Step1::{disease.system}::Pathology"]
        blanks = f"{{{{c1::{disease.name}}}}} shows {{{{c2::{disease.hallmark}}}}}."
        ids.append(add_note(col, "Cloze", STEP1_DECK, [blanks, ""], tags))
        answer = disease.hallmark[:1].upper() + disease.hallmark[1:]
        ids.append(
            add_note(
                col,
                "Basic",
                STEP1_DECK,
                [f"{disease.name}: what is the hallmark?", f"{answer}."],
                tags,
            )
        )
    made += sitting((2021, 6, 7, 18, 45), ids)
    return made


def add_lectures(col: Collection) -> list[Made]:
    """A self-made deck, flat and untagged, with the slips a real one has."""
    made: list[Made] = []
    for lecture in content.LECTURES:
        ids = [add_note(col, "Cloze", LECTURES_DECK, [text, ""]) for text in lecture.cards]
        if lecture.title == "Wrist and hand":
            # An exact copy, a fill-in with no blank marked, and a card with no answer.
            ids.append(add_note(col, "Cloze", LECTURES_DECK, [lecture.cards[0], ""]))
            ids.append(
                add_note(col, "Cloze", LECTURES_DECK, ["Borders of the anatomical snuffbox", ""])
            )
            ids.append(add_note(col, "Basic", LECTURES_DECK, ["Mnemonic for the carpal bones", ""]))
        if lecture.title == "Collagen":
            ids.append(add_note(col, "Cloze", LECTURES_DECK, [lecture.cards[1], ""]))
        made += sitting(lecture.made, ids)
    return made


def add_fim(col: Collection) -> list[Made]:
    """A self-made deck filed with the owner's own tags: a week tree, an exam, "missed"."""
    made: list[Made] = []
    for number, week in enumerate(content.WEEKS):
        exam = "exam_1" if number < len(content.WEEKS) // 2 else "exam_2"
        ids = []
        for position, (question, answer) in enumerate(week.cards):
            tags = [week.tag, exam, *(["missed"] if position == 1 else [])]
            ids.append(add_note(col, "Basic", FIM_DECK, [question, answer], tags))
        made += sitting(week.made, ids)
    return made


def add_bug_type(col: Collection) -> None:
    """A note type with a field that files its notes: every bug has a Category."""
    notetype = col.models.new(BUG_TYPE)
    for name in ("Organism", "Category", "Lab features", "Disease", "Treatment"):
        col.models.add_field(notetype, col.models.new_field(name))
    disease = col.models.new_template("Disease")
    disease["qfmt"] = "What does <b>{{Organism}}</b> cause?"
    disease["afmt"] = "{{FrontSide}}<hr id=answer>{{Disease}}<br><i>{{Treatment}}</i>"
    features = col.models.new_template("Lab features")
    features["qfmt"] = "Lab features of <b>{{Organism}}</b>?"
    features["afmt"] = "{{FrontSide}}<hr id=answer>{{Lab features}}<br><i>{{Category}}</i>"
    col.models.add_template(notetype, disease)
    col.models.add_template(notetype, features)
    col.models.add(notetype)


def add_micro(col: Collection) -> list[Made]:
    ids = [
        add_note(
            col,
            BUG_TYPE,
            MICRO_DECK,
            [bug.name, bug.category, bug.features, bug.disease, bug.treatment],
        )
        for bug in content.BUGS
    ]
    half = len(ids) // 2
    return sitting((2026, 9, 28, 20, 0), ids[:half]) + sitting((2026, 10, 1, 21, 10), ids[half:])


def add_missed(col: Collection) -> list[Made]:
    made: list[Made] = []
    for index, (question, answer) in enumerate(content.MISSED):
        note_id = add_note(col, "Basic", MISSED_DECK, [question, answer])
        made += sitting((2026, 10, 12 + index * 3 % 19, 22, index * 5), [note_id])
    return made


def add_strays(col: Collection) -> list[Made]:
    made: list[Made] = []
    for index, (front, back) in enumerate(content.STRAYS):
        note_id = add_note(col, "Basic", DEFAULT_DECK, [front, back])
        made += sitting((2026, 7 + index, 3 + index * 6, 9, 30), [note_id])
    return made


def simulate_study(col: Collection) -> None:
    """Leave the decks the way a student mid-module has them: some off, some studied, some new."""
    step1 = SearchNode(deck=STEP1_DECK)
    on = {
        card
        for system in STEP1_SYSTEMS_ON
        for card in find_cards(col, step1, SearchNode(tag=f"#Step1::{system}"))
    }
    col.sched.suspend_cards([card for card in find_cards(col, step1) if card not in on])
    study(col, find_cards(col, step1, SearchNode(tag="#Step1::Cardiology")), "0-14")
    study(
        col,
        find_cards(col, step1, SearchNode(tag="#Step1::Microbiology::Pharmacology")),
        "0-10",
    )
    # Every lecture but the last two has been through a first pass.
    done = {text for lecture in content.LECTURES[:-2] for text in lecture.cards}
    lectures = find_cards(col, SearchNode(deck=LECTURES_DECK))
    study(col, [card for card in lectures if col.get_card(card).note().fields[0] in done], "0-5")
    study(col, find_cards(col, SearchNode(deck=FIM_DECK)), "0-30")
    study(col, find_cards(col, SearchNode(deck=MISSED_DECK)), "0-3")


def find_cards(col: Collection, *nodes: SearchNode) -> list[CardId]:
    return list(col.find_cards(col.build_search_string(*nodes)))


def study(col: Collection, cards: Sequence[CardId], due_in_days: str) -> None:
    """Mark the cards as studied, due across the coming days."""
    if cards:
        col.sched.set_due_date(cards, due_in_days)


def backdate(col: Collection, made: Sequence[Made]) -> None:
    """Give each note the id it would have had: the moment it was made, in milliseconds.

    Anki names a note by when it was added. Only ever run on the scratch
    collection: the importer then carries the ids into the real one.
    """
    if col.db is None:
        raise RuntimeError("the collection is closed")
    taken = {int(note_id) for note_id in col.db.list("select id from notes")}
    for each in made:
        new_id = int(each.at.timestamp() * 1000)
        # Terminates: ids are finite and each pass moves to an untaken one.
        while new_id in taken:
            new_id += 1
        taken.add(new_id)
        col.db.execute("update cards set nid = ? where nid = ?", new_id, each.note_id)
        col.db.execute("update notes set id = ? where id = ?", new_id, each.note_id)


def write_sample_package(out: Path) -> int:
    """Build the sample decks and write them as one package. Returns the notes written."""
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as folder:
        col = Collection(str(Path(folder) / "collection.anki2"))
        try:
            build_sample(col)
            return export(col, out, None)
        finally:
            col.close()


def write_personal_package(source: Path, out: Path, decks: Sequence[str] = PERSONAL_DECKS) -> int:
    """Copy `decks` out of a personal collection, review history included, as one package.

    The source is copied first, so it is never opened or changed.
    """
    if not source.is_file():
        raise SampleError(f"no collection at {source}")
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as folder:
        copy = Path(folder) / "collection.anki2"
        shutil.copyfile(source, copy)
        col = Collection(str(copy))
        try:
            search = col.build_search_string(
                *(SearchNode(deck=name) for name in decks), joiner="OR"
            )
            notes = list(col.find_notes(search))
            if not notes:
                raise SampleError(f"{source} has none of: {', '.join(decks)}")
            return export(col, out, notes)
        finally:
            col.close()


def export(col: Collection, out: Path, notes: Sequence[NoteId] | None) -> int:
    return col.export_anki_package(
        out_path=str(out),
        options=ExportAnkiPackageOptions(
            with_scheduling=True, with_deck_configs=False, with_media=False, legacy=False
        ),
        limit=None if notes is None else NoteIdsLimit(notes),
    )


# Adding them to a real collection.


def add_to_collection(
    collection: Path, packages: Sequence[Path], backups: Path, now: datetime
) -> tuple[Path, list[DeckCount]]:
    """Back the collection up, import the packages, add the filtered deck.

    Returns where the backup went and what each top-level deck now holds.
    """
    if not collection.is_file():
        raise SampleError(f"no collection at {collection}")
    if collection.with_name(f"{collection.name}-wal").exists():
        raise SampleError("Anki has this collection open. Close Anki, then run this again.")
    backups.mkdir(parents=True, exist_ok=True)
    backup = backups / f"{collection.parent.name} {now:%Y%m%d-%H%M%S}.anki2"
    shutil.copyfile(collection, backup)
    col = Collection(str(collection))
    try:
        there = {entry.name for entry in col.decks.all_names_and_ids(include_filtered=True)}
        again = sorted(there & {*SAMPLE_DECKS, CRAM_DECK})
        if again:
            raise SampleError(
                f"this collection already has: {', '.join(again)}. "
                "Delete those decks in Anki to add them afresh."
            )
        for package in packages:
            col.import_anki_package(
                ImportAnkiPackageRequest(
                    package_path=str(package),
                    options=ImportAnkiPackageOptions(with_scheduling=True),
                )
            )
        add_cram_deck(col)
        return backup, count_decks(col)
    finally:
        col.close()


def add_cram_deck(col: Collection) -> None:
    """A filtered deck, the way a student crams: studied lecture cards, no rescheduling."""
    deck = col.sched.get_or_create_filtered_deck(DeckId(0))
    deck.name = CRAM_DECK
    deck.allow_empty = True
    deck.config.reschedule = False
    del deck.config.search_terms[:]
    deck.config.search_terms.add(search=f'deck:"{LECTURES_DECK}" is:review', limit=CRAM_LIMIT)
    col.sched.add_or_update_filtered_deck(deck)


def count_decks(col: Collection) -> list[DeckCount]:
    """Per top-level deck: its cards, how many aren't suspended, how many have been studied."""
    if col.db is None:
        raise RuntimeError("the collection is closed")
    names = {
        int(entry.id): entry.name for entry in col.decks.all_names_and_ids(include_filtered=True)
    }
    totals: dict[str, list[int]] = {}
    for deck_id, cards, active, studied in col.db.all(
        "select case when odid != 0 then odid else did end as home, count(), "
        "sum(queue != -1), sum(type = 2) from cards group by home"
    ):
        top = names.get(int(deck_id), "?").split("::")[0]
        total = totals.setdefault(top, [0, 0, 0])
        total[0] += int(cards)
        total[1] += int(active or 0)
        total[2] += int(studied or 0)
    counts = [DeckCount(name, *totals[name]) for name in totals]
    counts += [
        DeckCount(names.get(int(deck_id), "?"), 0, 0, 0, borrowed=int(cards))
        for deck_id, cards in col.db.all(
            "select did, count() from cards where odid != 0 group by did"
        )
    ]
    return sorted(counts, key=lambda count: count.name.casefold())


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="where the package goes")
    parser.add_argument("--into", type=Path, help="a collection to add the decks to")
    parser.add_argument(
        "--personal", type=Path, help="a personal collection to take language decks from"
    )
    parser.add_argument("--backups", type=Path, default=DEFAULT_BACKUPS)
    args = parser.parse_args(argv)
    try:
        notes = write_sample_package(args.out)
        print(f"wrote {args.out} ({notes} notes)")
        packages = [args.out]
        if args.personal is not None:
            personal = args.out.with_name("personal-decks.apkg")
            notes = write_personal_package(args.personal, personal)
            print(f"wrote {personal} ({notes} notes)")
            packages.append(personal)
        if args.into is None:
            return 0
        backup, decks = add_to_collection(args.into, packages, args.backups, datetime.now())
    except (SampleError, OSError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(f"backup: {backup}")
    for deck in decks:
        if deck.borrowed:
            print(f"  {deck.borrowed:6d} cards borrowed by the filtered deck {deck.name}")
        else:
            print(
                f"  {deck.cards:6d} cards, {deck.on:6d} on, {deck.studied:5d} studied  {deck.name}"
            )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
