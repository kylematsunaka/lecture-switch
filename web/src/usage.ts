/**
 * How often each feature is used, counted on this computer only. Nothing is
 * sent anywhere: the counts sit in this screen's storage and Settings shows
 * them, so a feature nobody uses can be moved or removed.
 */

export const USAGE_KEY = 'lecture-switch:usage:v1'
const MAX_EVENTS = 60
const MAX_NAME_CHARS = 40

/** What each counted thing is called in Settings. A name not listed here isn't counted. */
export const USAGE_NAMES = {
  'card-menu': 'Opened a card’s menu',
  'folder-menu': 'Opened a folder’s menu',
  'deck-menu': 'Opened a lesson’s menu on Decks',
  'only-this': 'Turned on only one lesson',
  undo: 'Pressed Undo on Cards',
  shortcut: 'Used a key on a card',
  'shortcut-list': 'Opened the list of keys',
  'tags-dialog': 'Changed tags from the menu',
  move: 'Moved cards to a deck',
  delete: 'Deleted cards',
  'card-beside': 'Opened a card beside the list',
  'deck-tiles': 'Showed Decks as tiles',
  'tiles-open': 'Opened a folder in the tiles',
} as const

export type UsageEvent = keyof typeof USAGE_NAMES

type Store = Pick<Storage, 'getItem' | 'setItem'>

function storage(): Store | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** The counts, checked: anything that isn't a known name with a whole number is dropped. */
export function readUsage(store: Store | null = storage()): Partial<Record<UsageEvent, number>> {
  if (store === null) return {}
  try {
    const raw: unknown = JSON.parse(store.getItem(USAGE_KEY) ?? '{}')
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
    const kept: Partial<Record<UsageEvent, number>> = {}
    for (const [name, count] of Object.entries(raw).slice(0, MAX_EVENTS)) {
      if (
        name.length <= MAX_NAME_CHARS &&
        name in USAGE_NAMES &&
        typeof count === 'number' &&
        Number.isInteger(count) &&
        count > 0
      ) {
        kept[name as UsageEvent] = count
      }
    }
    return kept
  } catch {
    return {}
  }
}

/** Count one use. Never throws: a full or blocked storage just loses the count. */
export function track(event: UsageEvent, store: Store | null = storage()): void {
  if (store === null) return
  try {
    const counts = readUsage(store)
    counts[event] = (counts[event] ?? 0) + 1
    store.setItem(USAGE_KEY, JSON.stringify(counts))
  } catch {
    // Storage full or blocked: the feature still works, only the count is lost.
  }
}

/** Forget every count. */
export function clearUsage(store: Store | null = storage()): void {
  try {
    store?.setItem(USAGE_KEY, '{}')
  } catch {
    // Nothing to clear.
  }
}
