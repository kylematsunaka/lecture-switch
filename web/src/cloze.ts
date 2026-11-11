/**
 * Fill-in-the-blank without cloze syntax: the student selects words and hides
 * them, and each hidden part becomes its own card, numbered in order.
 */

const MARKER = /\{\{c(\d+)::(.*?)(?:::[^}]*)?\}\}/gs

export interface HiddenText {
  text: string
  /** Where the caret goes after hiding: just past the new marker. */
  caret: number
}

/** The highest card number already used, 0 when nothing is hidden. */
export function lastBlankNumber(text: string): number {
  let highest = 0
  for (const match of text.matchAll(MARKER)) highest = Math.max(highest, Number(match[1]))
  return highest
}

/** Hide text[start:end] as the next card. Null when the selection is only spaces. */
export function hideSelection(text: string, start: number, end: number): HiddenText | null {
  const from = Math.max(0, Math.min(start, end))
  const to = Math.min(text.length, Math.max(start, end))
  const selected = text.slice(from, to)
  if (selected.trim() === '') return null
  // Keep surrounding spaces outside the blank, so "the  word" doesn't hide a space.
  const leading = selected.length - selected.trimStart().length
  const trailing = selected.length - selected.trimEnd().length
  const core = selected.trim()
  const marker = `{{c${lastBlankNumber(text) + 1}::${core}}}`
  const before = text.slice(0, from + leading)
  const after = text.slice(to - trailing)
  return { text: before + marker + after, caret: before.length + marker.length }
}

/** One line per card, as the front would read: its own blank shown as [...]. */
export function blankPreviews(text: string): string[] {
  const numbers = [...new Set([...text.matchAll(MARKER)].map((match) => Number(match[1])))]
  return numbers
    .sort((a, b) => a - b)
    .map((number) =>
      text.replace(MARKER, (_whole, n: string, answer: string) =>
        Number(n) === number ? '[...]' : answer,
      ),
    )
}
