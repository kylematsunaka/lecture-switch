/**
 * Choices worth keeping between visits: the open tab and folder, the last
 * search, how the student adds cards. Stored under a versioned key and checked
 * against the set of valid values on load, so a stale or hand-edited value
 * can't break a screen.
 */

import {
  CARD_KINDS,
  CARD_STATES,
  GROUP_KINDS,
  PICTURE_SIDES,
  PROBLEM_REASONS,
  type CardKind,
  type CardStateFilter,
  type GroupKindFilter,
  type PictureSide,
  type ProblemReason,
} from './types'

export const STORAGE_KEY = 'lecture-switch:prefs:v1'
export const TABS = ['decks', 'cards', 'add'] as const
export type Tab = (typeof TABS)[number]
/** How the Decks tab shows the tree: Finder's list view, or its lessons as tiles under each folder. */
export const DECK_VIEWS = ['list', 'tiles'] as const
export type DeckView = (typeof DECK_VIEWS)[number]
/** How the Cards tab opens a folder: as its own page, or in place inside a tree. */
export const FOLDER_OPEN = ['pages', 'inPlace'] as const
export type FolderOpen = (typeof FOLDER_OPEN)[number]
/** The colour behind the panel. Night mode keeps its own. */
export const BACKGROUNDS = ['mist', 'paper', 'slate', 'graphite'] as const
export type Background = (typeof BACKGROUNDS)[number]
export const MAX_RECENT_DECKS = 3
export const MAX_RECENT_TAGS = 4
export const MAX_TAG_CHARS = 100
/** The ways the Cards tab files cards into folders. */
export const BROWSE_BY = ['week', 'deck', 'tag'] as const
export type BrowseBy = (typeof BROWSE_BY)[number]

/**
 * The folder open on the Cards tab. Each kind's null fields mean "the top":
 * every deck, every tag, every week. "cleanup" is the folder of broken cards
 * and extra copies.
 */
export type Place =
  | { by: 'deck'; deckId: number | null }
  | { by: 'tag'; tag: string | null }
  | {
      by: 'week'
      pack: string | null
      week: number | null
      sessionId: string | null
      outside: boolean
    }
  | { by: 'cleanup'; reason: ProblemReason | null }
  /** A folder of one top-level deck under one grouping; an empty path is the deck itself. */
  | { by: 'group'; deckId: number; grouping: string; path: string[] }

export const MAX_GROUPING_CHARS = 300
export const MAX_PATH_PARTS = 8
export const MAX_PART_CHARS = 200
export const MAX_FOLDER_CHOICES = 200

export const TOP_PLACES: Record<BrowseBy, Place> = {
  week: { by: 'week', pack: null, week: null, sessionId: null, outside: false },
  deck: { by: 'deck', deckId: null },
  tag: { by: 'tag', tag: null },
}

export const isTop = (place: Place): boolean =>
  (place.by === 'deck' && place.deckId === null) ||
  (place.by === 'tag' && place.tag === null) ||
  (place.by === 'week' && place.pack === null)

export interface Prefs {
  tab: Tab
  /** The folder open on the Decks tab, or null for the top level. */
  folderId: number | null
  deckView: DeckView
  search: { text: string; state: CardStateFilter; kind: GroupKindFilter }
  /** The folder open on the Cards tab. */
  place: Place
  /**
   * How each top-level deck is filed, by deck id: a grouping the student chose.
   * A deck left out is filed the way that fits it best.
   */
  folderBy: Record<string, string>
  folderOpen: FolderOpen
  background: Background
  /** The student is at USU: show weeks and labs from curriculum packs. */
  usu: boolean
  /** Turn off broken cards and extra copies without asking. */
  autoClean: boolean
  addKind: CardKind
  addDeckId: number | null
  /** Decks cards were last added to, newest first. */
  recentDecks: number[]
  /** Tags last added from the Cards tab, newest first: one click in a card's menu. */
  recentTags: string[]
  /** Right-click menus and one-key shortcuts on the Cards tab. */
  cardMenu: boolean
  /** One-time tips already shown and closed, by name. */
  seenTips: string[]
  pictureSide: PictureSide
}

export const DEFAULT_PREFS: Prefs = {
  tab: 'decks',
  folderId: null,
  deckView: 'list',
  search: { text: '', state: 'all', kind: 'all' },
  place: TOP_PLACES.deck,
  folderBy: {},
  folderOpen: 'inPlace',
  background: 'mist',
  usu: false,
  autoClean: true,
  addKind: 'basic',
  addDeckId: null,
  recentDecks: [],
  recentTags: [],
  cardMenu: true,
  seenTips: [],
  pictureSide: 'front',
}

/** The subset of Storage the app uses, so tests can hand in a fake. */
export type PrefsStore = Pick<Storage, 'getItem' | 'setItem'>

const isOneOf = <T extends string>(options: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value)

const isDeckId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0

const deckIdOrNull = (value: unknown): number | null => (isDeckId(value) ? value : null)

const textOrNull = (value: unknown, maxChars: number): string | null =>
  typeof value === 'string' && value !== '' && value.length <= maxChars ? value : null

/** A stored place, checked field by field; anything odd falls back to every deck. */
export function normalizePlace(raw: unknown, legacyDeckId: number | null = null): Place {
  if (typeof raw !== 'object' || raw === null) return { by: 'deck', deckId: legacyDeckId }
  const record = raw as Record<string, unknown>
  if (record.by === 'tag') return { by: 'tag', tag: textOrNull(record.tag, 100) }
  if (record.by === 'cleanup') {
    return { by: 'cleanup', reason: isOneOf(PROBLEM_REASONS, record.reason) ? record.reason : null }
  }
  if (record.by === 'group') {
    const grouping = textOrNull(record.grouping, MAX_GROUPING_CHARS)
    if (!isDeckId(record.deckId) || grouping === null) return { by: 'deck', deckId: legacyDeckId }
    const parts = Array.isArray(record.path) ? record.path : []
    const valid =
      parts.length <= MAX_PATH_PARTS &&
      parts.every((part) => textOrNull(part, MAX_PART_CHARS) !== null)
    // A path that doesn't check out opens the deck instead of a folder that isn't there.
    return { by: 'group', deckId: record.deckId, grouping, path: valid ? (parts as string[]) : [] }
  }
  if (record.by === 'week') {
    const pack = textOrNull(record.pack, 40)
    const week =
      typeof record.week === 'number' && Number.isInteger(record.week) && record.week > 0
        ? record.week
        : null
    const outside = pack !== null && record.outside === true
    return {
      by: 'week',
      pack,
      week: pack === null || outside ? null : week,
      sessionId:
        pack === null || outside || week === null ? null : textOrNull(record.sessionId, 200),
      outside,
    }
  }
  return { by: 'deck', deckId: record.by === 'deck' ? deckIdOrNull(record.deckId) : legacyDeckId }
}

/** Stored grouping choices, keeping only "<deck id>": "<grouping>" pairs that check out. */
export function normalizeFolderBy(raw: unknown): Record<string, string> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const kept: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw).slice(0, MAX_FOLDER_CHOICES)) {
    if (/^[1-9]\d{0,15}$/.test(key) && textOrNull(value, MAX_GROUPING_CHARS) !== null) {
      kept[key] = value as string
    }
  }
  return kept
}

/** The choices with one deck's set, or cleared when `grouping` is null (back to the best fit). */
export function withFolderChoice(
  choices: Readonly<Record<string, string>>,
  deckId: number,
  grouping: string | null,
): Record<string, string> {
  const key = String(deckId)
  const rest = Object.fromEntries(Object.entries(choices).filter(([each]) => each !== key))
  return grouping === null ? rest : { ...rest, [key]: grouping }
}

/** The newest tag first, no repeats whatever the case, at most MAX_RECENT_TAGS. */
export function rememberTag(recent: readonly string[], tag: string): string[] {
  const name = tag.trim()
  if (name === '' || name.length > MAX_TAG_CHARS) return [...recent]
  const lower = name.toLowerCase()
  return [name, ...recent.filter((each) => each.toLowerCase() !== lower)].slice(0, MAX_RECENT_TAGS)
}

/** The newest choice first, no repeats, at most MAX_RECENT_DECKS. */
export function rememberDeck(recent: readonly number[], deckId: number): number[] {
  return [deckId, ...recent.filter((id) => id !== deckId)].slice(0, MAX_RECENT_DECKS)
}

export function normalizePrefs(raw: unknown): Prefs {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return DEFAULT_PREFS
  const record = raw as Record<string, unknown>
  const search = (
    typeof record.search === 'object' && record.search !== null ? record.search : {}
  ) as Record<string, unknown>
  const recent = Array.isArray(record.recentDecks) ? record.recentDecks.filter(isDeckId) : []
  return {
    // "study" was the first tab before Decks replaced it.
    tab: record.tab === 'study' ? 'decks' : isOneOf(TABS, record.tab) ? record.tab : 'decks',
    folderId: deckIdOrNull(record.folderId),
    deckView: isOneOf(DECK_VIEWS, record.deckView) ? record.deckView : DEFAULT_PREFS.deckView,
    search: {
      text: typeof search.text === 'string' ? search.text.slice(0, 200) : '',
      state: isOneOf(CARD_STATES, search.state) ? search.state : 'all',
      kind: isOneOf(GROUP_KINDS, search.kind) ? search.kind : 'all',
    },
    // Before folders, the search kept its own deck filter.
    place: normalizePlace(record.place, deckIdOrNull(search.deckId)),
    folderBy: normalizeFolderBy(record.folderBy),
    background: isOneOf(BACKGROUNDS, record.background) ? record.background : 'mist',
    folderOpen: isOneOf(FOLDER_OPEN, record.folderOpen) ? record.folderOpen : 'inPlace',
    usu: record.usu === true,
    autoClean: record.autoClean !== false,
    addKind: isOneOf(CARD_KINDS, record.addKind) ? record.addKind : DEFAULT_PREFS.addKind,
    addDeckId: deckIdOrNull(record.addDeckId),
    recentDecks: [...new Set(recent)].slice(0, MAX_RECENT_DECKS),
    recentTags: (Array.isArray(record.recentTags) ? record.recentTags : [])
      .filter((tag): tag is string => textOrNull(tag, MAX_TAG_CHARS) !== null)
      .reduceRight<string[]>((kept, tag) => rememberTag(kept, tag), []),
    cardMenu: record.cardMenu !== false,
    seenTips: (Array.isArray(record.seenTips) ? record.seenTips : [])
      .filter((tip): tip is string => textOrNull(tip, 40) !== null)
      .slice(0, 20),
    pictureSide: isOneOf(PICTURE_SIDES, record.pictureSide) ? record.pictureSide : 'front',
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

/**
 * Forget everything the screen stored on this computer: prefs, usage counts,
 * tips seen. Settings > Revert calls it; every key starts with the app's prefix.
 */
export function clearAllStored(store: Storage | null = browserLocalStorage()): void {
  if (store === null) return
  try {
    const keys = Array.from({ length: store.length }, (_, index) => store.key(index))
    for (const key of keys) {
      if (key !== null && key.startsWith('lecture-switch:')) store.removeItem(key)
    }
  } catch {
    // Storage the browser refuses can't hold anything to clear.
  }
}

function browserLocalStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}
