# Lecture Switch

An Anki add-on that replaces Anki's deck list with a simpler home: Decks, Cards
and Add, with settings in their own menu. Next it gets lecture switches: a
curator maps each lecture to the notes that teach it and publishes a curriculum
pack, and a student switches lectures on as they're taught. "Lecture Switch" is
a working name.

The plan is `/Users/kylematsunaka/test/plans/2026-11-10-med-curriculum-addon.md`.

## Status

- **Phase 0 (2026-11-10):** this repo, test fixtures from real decks, pack format version 1, and Smooth Brain's pack exporter.
- **Phase 1 (2026-11-11):** the add-on loads in Anki and takes over the home screen.
  - **Study:** what's due, and one button to study it.
  - **Cards:** search, filter, open a card, suspend it or edit it in Anki.
  - **Add:** question-and-answer or fill-in-the-blank cards.
  - **Settings:** daily pace, the home-screen switch, and Anki's own options.
- **Phase 2 (2026-11-11):** the home screen works like a file browser.
  - **Decks:** decks are folders and subdecks are files, in a grid or a list. Each one shows what's due, and each lesson has an on/off switch that suspends or unsuspends its cards. Labels come from the deck's own names (module tag, lesson number, dissection code).
  - **Add:** a searchable deck picker with recent decks. A picture box takes a dropped, pasted or chosen image, adds labels, arrows, boxes and text, and saves it with the card.
  - **Cards:** one row per note, occlusion set or exact copy, under its lesson heading, filtered by state, type and deck.
- **Phase 3 (2026-11-11):** Cards is a folder browser too, and the add-on cleans up after a deck.
  - **Folders:** file cards by deck, by tag, or by week and lab (from a curriculum pack). Every folder has an on/off switch. Opening a row shows what it is (front and back, asked both ways, blanks, picture labels), each card inside with its own on/off, and its tags.
  - **Tags:** add or remove a tag on one row or on every result of a search; switch a tag on or off.
  - **Clean-up:** finds cards with nothing on the front, fill-ins with no blank, missing pictures, empty backs and exact extra copies. It suspends and tags them (never deletes), automatically unless that's turned off in Settings. The USU anatomy deck has 6,044 cards with an empty front.
  - **USU packs:** `scripts/build_lab_pack.py` sorts a module's anatomy cards into labs by rule, from the structure names the lab objectives list. The pack holds weeks, lab titles, dates and note GUIDs, never objective text. Settings › School adds a pack.
- **Phase 4 (2026-11-11):** folders fit the deck instead of the other way round.
  - **Detect:** for each top-level deck the add-on scores every way of filing it (its subdecks, each tag branch, a repeating field, the day cards were made, card type, topic, and weeks from a pack) on five counts: how many cards get a folder, whether each card has one home, balance, size, and readable names.
  - **Pick:** the deck's own organization wins when it fits. A flat deck with no organization is filed by topic (words and phrases its notes share), by date if it has no words, or left as one list if it's small.
  - **Change it:** "Folders by" on the Cards tab lists every way a deck offers, marks the best fit, and says why in one line. The choice is remembered per deck, and Settings › Folders shows them all. Every folder has a switch. Nothing moves in Anki.
- **Card menu (2026-11-20):** right-click a card, press its More button, or use a key while it has focus.
  - **Actions:** turn on or off, tags (see, add, remove), a recent tag in one click, move to a deck, edit in Anki, copy its text, go to its deck, select, delete. On a selected card they act on the whole selection.
  - **Delete** removes the whole note and says how many notes and cards first. Delete, move and tag changes each have an Undo that only works while that change is still the last one in Anki.
  - **Keys:** arrows or J/K move, X selects (Shift-click for a range), S switches, T tags, M moves, E edits, Delete deletes, `.` opens the menu, `/` searches.
  - **Folders** have a menu too: open, turn on or off, tag every card inside, study.
- **Playbook pass (2026-11-29):** the app checked against Kyle's app playbook and his prompts.
  - **Switches move at once** on Decks and Cards and save in the background; a refused change is put back and says why.
  - **"Turn on only this"** on a lesson or folder (right-click, on Decks or Cards) turns the rest of its deck off in one step.
  - **Undo on every change message** on Cards: folder switches, the clean-up, "Change all", only-this.
  - **Columns on wide screens:** the deck tree splits in two, an opened card sits beside the list, Add puts question beside answer with Add card always in view, and Settings runs in two columns. On a phone the folder tree folds to one line.
  - **Settings** lists the keyboard shortcuts with a switch to turn the card menu and keys off, and shows what is used (counted on this computer only).
  - **Missed and Flagged** filters; deck folders say "to study", the same figure Today and Start use.
- **Finder look (2026-11-30):** Finder's grays and blue, with Start in orange. Faint separators and a light shadow under the panel replace the dark 1px borders; text is 16px and rows 40px.
  - **List or tiles:** Decks has a View switch. Tiles work like Finder's icon view: one folder at a time, starting with every deck as a tile. A click selects a tile and a double-click opens it (a folder goes in, a lesson shows its cards); Back, Forward and the path above the tiles get you around, and Finder's keys work (arrows, ⌘↓, ⌘↑, ⌘[ and ⌘], plus Space for the switch). Each tile has its own switch, Study and Cards. A search finds lessons in every deck. The view and the open folder are remembered.

## Try it in Anki

The add-on folder is linked into Anki, so Anki loads this repo's code:

```bash
ln -sfn "$PWD/src/lecture_switch" "$HOME/Library/Application Support/Anki2/addons21/lecture_switch"
```

A "Lecture Switch Test" profile holds the USU anatomy deck, so testing never
touches a real profile. To make it again (with Anki closed):

```bash
"$HOME/Library/Application Support/AnkiProgramFiles/.venv/bin/python" scripts/make_test_profile.py --package "<deck>.apkg"
```

In Anki, choose File › Switch Profile › Lecture Switch Test.

To fill that profile with the decks a typical student keeps (with Anki closed;
the collection is copied to `fixtures/private/backups/` first):

```bash
uv run python scripts/make_sample_decks.py \
  --into "$HOME/Library/Application Support/Anki2/Lecture Switch Test/collection.anki2" \
  --personal fixtures/private/personal/collection.anki2
```

It adds a shared boards deck filed by tags, self-made lecture decks, a deck
with a repeating field, a few strays, a filtered deck, and three language
decks with their review history. Each one opens a different way on the Cards
tab. The card text is filler for testing, not for studying.

After changing:

- **The screen (web/):** run `npm run build` in `web/`, then Tools › Reload Lecture Switch screen in Anki.
- **Python (src/lecture_switch/):** quit and reopen Anki.

Tools › Lecture Switch home turns the new home screen off and on. When it's
off, Anki's own deck list is back.

## Set up

```bash
uv sync --python "$HOME/Library/Application Support/AnkiProgramFiles/python/cpython-3.13.5-macos-aarch64-none/bin/python3.13"
cd web && npm install && npm run build
```

Python tests run on the Python that Anki 25.07.5 bundles, against the matching
`anki` library from PyPI. When Anki is upgraded, bump `anki==` in
`pyproject.toml` and the interpreter path together.

## Check

```bash
uv run ruff format --check . && uv run ruff check . && uv run mypy && uv run pytest
cd web && npm run check
```

Both must be clean before anything is called done (the SWE-061 standard).
`npm run check` runs Prettier, ESLint, TypeScript and Vitest.

`npm run dev` in `web/` previews the screen in a browser with sample data, no
Anki needed. Add `?theme=dark` to the URL for night mode.

## Test fixtures

Real decks are the school's copyright or personal review history, so they live
in `fixtures/private/`, which git ignores. Tests that need them are marked
`private_fixture` and skip with a note when the fixtures are missing.

```bash
uv run python scripts/build_fixtures.py \
  --anatomy-apkg "<Smooth Brain>/Module 2 MSK/Anatomy/1 - USU Offical Anatomy Deck v0.9.3 - Updated 22 Oct 2025.apkg" \
  --personal-collection "$HOME/Library/Application Support/Anki2/User 1/collection.anki2"
```

Packs come from Smooth Brain:

```bash
node "<Smooth Brain>/scripts/anki-pack/anki-pack.mjs" --module msk2 --out fixtures/private/packs/msk2.json
```

To fill a module's anatomy labs (the objectives are read on this machine and
never written into the pack):

```bash
uv run python scripts/build_lab_pack.py \
  --pack fixtures/private/packs/msk2.json \
  --objectives "<Smooth Brain>/content/module-2-msk2/anatomy-review/objectives.json" \
  --calendar "<Smooth Brain>/content/module-2-msk2/calendar.json" \
  --collection fixtures/private/anatomy/collection.anki2 \
  --deck "2 - MSK/I" \
  --out fixtures/private/packs/msk2-labs.json
```

It prints where each subdeck landed and why. `--choose "SUBDECK=lab-07"`
overrules one; `--replace` overwrites the output. In Anki, add the pack with
Settings › School › I study at USU › Add a pack.

AnKing isn't in the fixtures yet, because no export of it exists on this machine.

## Layout

`CLAUDE.md` holds the standing rules for working on this repo.

| Path | What |
|---|---|
| `src/lecture_switch/` | the add-on folder Anki loads |
| `src/lecture_switch/anki_entry.py` | Anki's side: the hooks, the menu, the actions that open Anki's windows |
| `src/lecture_switch/bridge.py` | every message between the screen and Python, checked and answered |
| `src/lecture_switch/home.py`, `decks.py`, `cards.py`, `adding.py`, `pace.py` | what each tab reads and changes |
| `src/lecture_switch/detail.py` | what an opened row shows, and what each card of a note type asks |
| `src/lecture_switch/tags.py`, `switching.py` | tag folders, tagging, and on/off for any set of cards |
| `src/lecture_switch/health.py` | the clean-up: finds broken cards and extra copies, suspends and tags them |
| `src/lecture_switch/actions.py` | changes made by hand from a card's menu: delete, move, and undo one |
| `src/lecture_switch/grouping.py`, `fit.py`, `topics.py` | ways to file a deck into folders, which one fits, and topic folders for a deck with none |
| `src/lecture_switch/pack.py`, `curriculum.py` | reads curriculum packs; installed packs as weeks and lessons with switches |
| `src/lecture_switch/matching.py` | the curator's rules that sort cards into lessons by the names objectives list |
| `src/lecture_switch/user_files/packs/` | packs a student added in Anki (not in git) |
| `src/lecture_switch/web/` | the built screen (`npm run build`; not in git) |
| `web/` | the screen's source: React, TypeScript, Vite; tokens from Smooth Brain |
| `web/src/labels.ts`, `tree.ts` | deck-name labels and the folder tree |
| `web/src/folders.ts` | the Cards tab's folders by deck, tag, week, clean-up reason, or a deck's own grouping |
| `web/src/filing.ts`, `FolderBy.tsx` | what each way of filing is called and why it fits; the picker |
| `web/src/layout.ts`, `usage.ts` | width and phone checks, switches that move at once, and the local usage counts |
| `web/src/Menu.tsx`, `Dialog.tsx`, `screens/CardActions.tsx` | the right-click menu, its dialogs (tags, move, delete) and the shortcut list |
| `web/src/screens/GroupRow.tsx` | one row of cards, and what it shows when opened |
| `web/src/annotate.ts`, `draw.ts`, `picture.ts`, `PictureEditor.tsx` | the picture labeling tools |
| `docs/pack-format.md` | the pack contract |
| `scripts/build_fixtures.py`, `scripts/make_test_profile.py` | test fixtures and the Anki test profile |
| `scripts/build_lab_pack.py` | fills a module's pack with its anatomy labs |
| `scripts/make_sample_decks.py`, `sample_content.py` | fills the test profile with a typical student's decks |
| `tests/` | pytest; `helpers.py` builds small test collections |
