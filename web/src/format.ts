/** A deck path the way a student reads it: "Anatomy › Upper limb", not Anki's "Anatomy::Upper limb". */
export const deckLabel = (name: string): string =>
  name
    .split('::')
    .map((part) => part.trim())
    .join(' › ')

/** A count with thousands separators, the same on every machine: 1888 becomes "1,888". */
export const formatCount = (value: number): string => value.toLocaleString('en-US')

/** Lets a long "A/B/C" name wrap after its slashes instead of mid-word. */
export const breakable = (text: string): string => text.replace(/\//g, '/\u200b')

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-10-28" as "Oct 28", the same on every machine; anything else comes back unchanged. */
export function shortDate(iso: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(iso)
  const month = match === null ? undefined : MONTHS[Number(match[1]) - 1]
  return match === null || month === undefined ? iso : `${month} ${Number(match[2])}`
}

/** A tag the way a student reads it: "Anatomy::Upper_limb" is "Upper limb". */
export const tagLeaf = (tag: string): string => (tag.split('::').at(-1) ?? tag).replace(/_/g, ' ')

/** A whole tag path: "Anatomy › Upper limb". */
export const tagPath = (tag: string): string =>
  tag
    .split('::')
    .map((part) => part.replace(/_/g, ' '))
    .join(' › ')
