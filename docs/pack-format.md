# Curriculum pack format, version 1

A curriculum pack is the one file a student imports. It lists a module's weeks
and sessions, and for each session the notes it switches on. The add-on reads
it with `src/lecture_switch/pack.py`, which enforces everything below. Smooth
Brain writes the skeleton with `scripts/anki-pack/anki-pack.mjs`.

## Example

```json
{
  "format": "curriculum-pack",
  "version": 1,
  "module": {
    "key": "msk2",
    "name": "Module 2: Musculoskeletal and Integument",
    "start": "2026-10-26",
    "end": "2026-12-11"
  },
  "weeks": [
    { "week": 1, "title": "Skin, Skin Infections & Bioenergetics", "start": "2026-10-26" }
  ],
  "sessions": [
    {
      "id": "ses.msk2.w1.s09",
      "week": 1,
      "session": 9,
      "order": 1,
      "title": "Bioenergetics & Principles of Metabolic Pathways",
      "kind": "lecture",
      "available": "2026-10-26",
      "notes": [{ "guid": "f%Kx2>bQ9a" }]
    }
  ]
}
```

## Fields

| Field | Rule |
|---|---|
| `format` | exactly `"curriculum-pack"` |
| `version` | the integer `1` |
| `module.key`, `module.name` | non-empty text |
| `module.start`, `module.end` | `YYYY-MM-DD`, end not before start |
| `weeks` | non-empty list; each `week` a whole number from 1, listed once |
| `weeks[].title` | non-empty text |
| `weeks[].start` | `YYYY-MM-DD`, inside the module's dates |
| `sessions` | non-empty list; each `id` non-empty text, listed once |
| `sessions[].week` | one of the numbers in `weeks` |
| `sessions[].session` | whole number from 1 (the school's session number) |
| `sessions[].order` | whole number from 0; sorts sessions within a week in teaching order |
| `sessions[].title`, `sessions[].kind` | non-empty text |
| `sessions[].available` | `YYYY-MM-DD`, inside the module's dates: the day the session counts as taught |
| `sessions[].notes` | list, empty until the curator maps the session |
| `sessions[].notes[].guid` | the note's Anki GUID: 1–64 characters, no spaces or control characters, listed once per session |
| `sessions[].notes[].cards` | optional. Template numbers (0 is the note's first card), 0–499, each once: only those cards belong to the session. Left out, every card of the note does |
| `outside` | optional list, same shape as `notes`: cards the curator checked that no session names. The add-on shows them as "Not in the objectives" and can turn them off. A card listed nowhere is left alone |

The same GUID may appear in several sessions. A note taught in two lectures
stays on while either lecture is on.

A picture note with one card per label usually spans lessons, so its entries
carry `cards`: `{ "guid": "f%Kx2>bQ9a", "cards": [0, 3] }`.

## What a pack never contains

Lecture objectives, slide text, transcripts or card content. A pack goes to
classmates, and those are the school's text. Session titles and dates are
schedule facts, and GUIDs point at notes a student already has.

## Who fills a pack

`scripts/build_lab_pack.py` fills the lab sessions of a module by rule: it
matches each card's answer against the structure names the lab objectives list
(`src/lecture_switch/matching.py`). It runs on the curator's machine. The
objectives are read there and never written into the pack: the pack keeps only
which cards matched.

## Compatibility

- Readers ignore fields they don't know, so a field can be added without a new
  version. The planned one is a per-note text fingerprint (Phase 4), as a
  fallback for decks whose GUIDs differ between versions.
- Anything that changes the meaning of an existing field bumps `version`. The
  add-on refuses a newer version and tells the student to update it.
- Until the first pack reaches a classmate, version 1 can still change in place.
