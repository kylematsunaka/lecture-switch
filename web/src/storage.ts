/**
 * Choices worth keeping between visits: the open tab, the last search, how the
 * student adds cards. Stored under a versioned key and checked against the set
 * of valid values on load, so a stale or hand-edited value can't break a screen.
 */

import { CARD_KINDS, CARD_STATES, type CardKind, type CardStateFilter } from './types'

export const STORAGE_KEY = 'lecture-switch:prefs:v1'
export const TABS = ['study', 'cards', 'add'] as const
export type Tab = (typeof TABS)[number]

export interface Prefs {
  tab: Tab
  search: { text: string; state: CardStateFilter; deckId: number | null }
  addKind: CardKind
  addDeckId: number | null
}

export const DEFAULT_PREFS: Prefs = {
  tab: 'study',
  search: { text: '', state: 'all', deckId: null },
  addKind: 'basic',
  addDeckId: null,
}

/** The subset of Storage the app uses, so tests can hand in a fake. */
export type PrefsStore = Pick<Storage, 'getItem' | 'setItem'>

const isOneOf = <T extends string>(options: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value)

const deckIdOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null

export function normalizePrefs(raw: unknown): Prefs {
  if (typeof raw !== 'object' || raw === null) return DEFAULT_PREFS
  const record = raw as Record<string, unknown>
  const search = (
    typeof record.search === 'object' && record.search !== null ? record.search : {}
  ) as Record<string, unknown>
  return {
    tab: isOneOf(TABS, record.tab) ? record.tab : DEFAULT_PREFS.tab,
    search: {
      text: typeof search.text === 'string' ? search.text.slice(0, 200) : '',
      state: isOneOf(CARD_STATES, search.state) ? search.state : 'all',
      deckId: deckIdOrNull(search.deckId),
    },
    addKind: isOneOf(CARD_KINDS, record.addKind) ? record.addKind : DEFAULT_PREFS.addKind,
    addDeckId: deckIdOrNull(record.addDeckId),
  }
}

export function loadPrefs(store: PrefsStore | null): Prefs {
  if (store === null) return DEFAULT_PREFS
  try {
    const stored = store.getItem(STORAGE_KEY)
    return stored === null ? DEFAULT_PREFS : normalizePrefs(JSON.parse(stored))
  } catch {
    // Unreadable storage or a corrupt value: start from the defaults, which
    // is what a first visit sees anyway.
    return DEFAULT_PREFS
  }
}

export function savePrefs(store: PrefsStore | null, prefs: Prefs): void {
  if (store === null) return
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Storage full or blocked: the choice still applies for this visit.
  }
}

/** The page's localStorage, or null where the browser refuses access to it. */
export function browserStore(): PrefsStore | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}
