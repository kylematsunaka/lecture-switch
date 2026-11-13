/**
 * Readable labels from deck names alone. Shared decks number and abbreviate
 * their subdecks ("2 - MSK/I - Musculoskeletal/Integumentary", "01_-_Back",
 * "12.D08_-_Orbit"); this turns those into a module tag, a lesson number and a
 * title. Nothing here guesses at weeks: no deck name carries one.
 */

export interface DeckLabel {
  /** The leading number a deck is sorted by ("01_-_Back" is 1), or null. */
  order: number | null
  /** A session code after the number ("12.D08" gives "D08"), or null. */
  code: string | null
  /** A module abbreviation ("MSK/I"), or null. */
  short: string | null
  title: string
}

// "12.D08 - Orbit": number, code, title.
const NUMBER_CODE = /^(\d{1,3})\.([A-Z]{1,3}\d{1,3})\s*-\s*(.+)$/
// "01 - Back", "1-Neuro Rads": a dash says the number is an index. The rest
// must have a letter, so "101-200" (a range of words) stays a title.
const NUMBER_DASH = /^(\d{1,3})\s*-\s*(.*\p{L}.*)$/u
// "1 Vowels": a space only counts for short numbers, so "500 Common
// Japanese" keeps its number.
const NUMBER_SPACE = /^(\d{1,2})\s+(.*\p{L}.*)$/u
// "MSK/I - Musculoskeletal/Integumentary": an all-caps tag, then the name.
const ABBREVIATION = /^([A-Z][A-Z0-9/&]{0,7}) - (.+)$/

/** One part of a deck name ("Anatomy::Back" has two), as a label. */
export function parseDeckName(segment: string): DeckLabel {
  const cleaned = segment
    .replace(/_/g, ' ')
    .replace(/,(?=\S)/g, ', ')
    .replace(/\s+/g, ' ')
    .trim()
  let order: number | null = null
  let code: string | null = null
  let rest = cleaned
  const numbered =
    NUMBER_CODE.exec(cleaned) ?? NUMBER_DASH.exec(cleaned) ?? NUMBER_SPACE.exec(cleaned)
  if (numbered !== null) {
    order = Number(numbered[1])
    code = numbered.length === 4 ? (numbered[2] ?? null) : null
    rest = (numbered.length === 4 ? numbered[3] : numbered[2]) ?? cleaned
  }
  const abbreviated = ABBREVIATION.exec(rest)
  const tag = abbreviated?.[1] ?? ''
  if (abbreviated !== null && (tag.match(/[A-Z]/g) ?? []).length >= 2) {
    return { order, code, short: tag, title: abbreviated[2] ?? rest }
  }
  return { order, code, short: null, title: rest || cleaned || segment }
}

/** The last part of an Anki deck name: "Anatomy::Back" is "Back". */
export const leafName = (name: string): string => name.split('::').at(-1) ?? name

/** What a deck is called on its own: the module tag if it has one, else the title. */
export function shortTitle(name: string): string {
  const label = parseDeckName(leafName(name))
  return label.short ?? label.title
}

/** A whole deck path the way a student reads it: "USU Anatomy › MSK/I › Back". */
export function deckPath(name: string): string {
  return name
    .split('::')
    .map((part) => {
      const label = parseDeckName(part)
      return label.short ?? label.title
    })
    .join(' › ')
}
