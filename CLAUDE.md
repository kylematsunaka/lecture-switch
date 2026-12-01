# Lecture Switch: standing rules

Kyle's app playbook (`kyle-app-playbook` skill) applies to every change, under
`kyle-design-system` (visual rules) and `kyle-voice` (words). This file fills
in its blanks for this add-on. Kyle's instruction in the current prompt wins
over all of it.

## The job

- **Lecture Switch exists so a student can turn on only the cards for what they
  are studying now, and study them.** Every screen is judged by how fast it gets
  there.
- **First screen: Decks.** Today (what to study now, what is coming, one Start)
  beside the tree of switches. Starting is one press; turning on one lesson
  alone is one right-click ("Turn on only this").
- **Sections, in Kyle's words: Decks, Cards, Add, Settings.** The top bar holds
  these and nothing else.
- **Hierarchy:** the deck's own tree (course, module, lesson), or the way that
  deck is filed (`grouping.py`, `fit.py`). At USU, weeks and labs come from a
  curriculum pack.
- **Source of truth:** the student's own Anki collection. For USU, packs hold
  note GUIDs, titles and dates only, never objective text
  (`docs/pack-format.md`).

## Must always hold

- Nothing is deleted except by an explicit press in the Delete dialog, which
  says how many notes and cards go. The clean-up suspends and tags; it never
  deletes.
- A card the student parked (suspended before a switch went off) stays parked
  when the switch comes back on.
- Every change that alters the student's cards can be undone: Decks keeps its
  own history; everything else is one named step in Anki's undo list, and the
  screen's Undo takes back only that step (`actions.undo_change`).
- A switch moves the moment it is pressed and saves in the background; a
  failed save puts it back and says why.
- The same figure is the same number everywhere. A deck's "to study" is Anki's
  count for today (new, learning, reviews), the figure Today and Start use;
  "due" means learning and reviews due.
- No AI model maps cards to lessons or lessons to weeks (USU's rule on outside
  models). Rule-based matching that runs as code is fine.
- CSS stays under `.ls-app`; it shares Anki's page.
- Settings > Revert can take back everything the add-on did, so: cards are
  suspended and unsuspended only through `switching.suspend`/`unsuspend` (they
  keep the ledger Revert reads); every collection config key the add-on writes
  is in `revert.CONFIG_KEYS`; every tag it adds sits under `LectureSwitch::`;
  anything else it changes (like presets in `pace.py`) records what was there.

## Screens

Check every screen at 3440 px (34-inch), 1470 px (MacBook Air) and 393 px
(iPhone 15) in the browser preview, light and dark, before calling it done.
Width goes to columns, never to stretch; a container query styles what is
inside its container, so measure the box around the thing being laid out.

## Done means Anki loads it

1. Checks pass: `uv run ruff check`, `uv run ruff format --check`, `uv run mypy`,
   `uv run pytest`; in `web/`, `npm run check`.
2. `npm run build` in `web/` (Anki serves `src/lecture_switch/web/`).
3. Commit on `main` without asking. `origin` is the public repo
   github.com/kylematsunaka/lecture-switch: push only with Kyle's yes (a
   release counts). Commits use GitHub's no-reply address, set in this repo's
   git config; never commit or push under a personal email.
4. If Anki is open on the "Lecture Switch Test" profile, restart it (quit
   cleanly, then `open -a Anki --args -p "Lecture Switch Test"`). Never touch a
   collection Anki has open, and never restart Anki on Kyle's own profile.
   If Anki is closed, it loads the new build when next opened.
5. Say what Anki now runs, and what was checked only in the preview.

## Models

- Strongest model: the bridge contract (`bridge.py`, `web/src/types.ts`), the
  pack format, the matcher, and anything that suspends, deletes or moves cards,
  where a quiet error costs a student their reviews.
- Cheaper models: screen copy, styling, tests that follow an existing pattern,
  and read-only searches.

## Working here

- One trunk: work lands on `main`; check `git log` and `git status` first,
  since other sessions edit this repo the same day.
- The add-on folder is symlinked into Anki's `addons21`; test in the
  "Lecture Switch Test" profile, which `scripts/make_sample_decks.py` fills.
- Anki's window can't be driven from here: verify in the browser preview
  (`lecture-switch-preview` in `/Users/kylematsunaka/test/.claude/launch.json`)
  and through the bridge on a copy of a collection.
- Usage counts (`web/src/usage.ts`) stay on the student's computer; Settings
  shows them so unused features can be moved or removed.
- Releases: bump `updates.VERSION` and `pyproject.toml`'s version, `npm run
  build` in `web/`, then `uv run python scripts/package_addon.py --notes "…"`.
  It prints the `gh release create` command; publishing makes the release
  public, so ask Kyle each time. Every release carries
  `lecture_switch.ankiaddon` (the same file under a fixed name): the Lecture
  Switch tile on kylematsunaka.com links to
  `releases/latest/download/lecture_switch.ankiaddon`, so leave it out and
  that link breaks. Installed copies read the feed
  (`updates.RELEASE_FEED`) once a day and install a newer version when Anki
  closes; the symlinked development copy never updates itself.
- The plan and its "As built" record:
  `/Users/kylematsunaka/test/plans/2026-11-10-med-curriculum-addon.md`.
