# Lecture Switch

An Anki add-on that replaces Anki's deck list with a simpler home: Study, Cards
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

AnKing isn't in the fixtures yet, because no export of it exists on this machine.

## Layout

| Path | What |
|---|---|
| `src/lecture_switch/` | the add-on folder Anki loads |
| `src/lecture_switch/anki_entry.py` | Anki's side: the hooks, the menu, the actions that open Anki's windows |
| `src/lecture_switch/bridge.py` | every message between the screen and Python, checked and answered |
| `src/lecture_switch/home.py`, `cards.py`, `adding.py`, `pace.py` | what each tab reads and changes |
| `src/lecture_switch/pack.py` | reads and validates curriculum packs |
| `src/lecture_switch/web/` | the built screen (`npm run build`; not in git) |
| `web/` | the screen's source: React, TypeScript, Vite; tokens from Smooth Brain |
| `docs/pack-format.md` | the pack contract |
| `scripts/build_fixtures.py`, `scripts/make_test_profile.py` | test fixtures and the Anki test profile |
| `tests/` | pytest; `helpers.py` builds small test collections |
