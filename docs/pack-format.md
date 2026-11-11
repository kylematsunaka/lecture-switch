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

The same GUID may appear in several sessions. A note taught in two lectures
stays on while either lecture is on.

## What a pack never contains

Lecture objectives, slide text, transcripts or card content. A pack goes to
classmates, and those are the school's text. Session titles and dates are
schedule facts, and GUIDs point at notes a student already has.

## Compatibility

- Readers ignore fields they don't know, so a field can be added without a new
  version. The planned one is a per-note text fingerprint (Phase 4), as a
  fallback for decks whose GUIDs differ between versions.
- Anything that changes the meaning of an existing field bumps `version`. The
  add-on refuses a newer version and tells the student to update it.
- Until the first pack reaches a classmate, version 1 can still change in place.
