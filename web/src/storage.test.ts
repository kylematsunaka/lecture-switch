import { describe, expect, test } from 'vitest'
import {
  DEFAULT_PREFS,
  isTop,
  loadPrefs,
  normalizeFolderBy,
  normalizePlace,
  normalizePrefs,
  rememberDeck,
  rememberTag,
  savePrefs,
  withFolderChoice,
  STORAGE_KEY,
  TOP_PLACES,
  type Place,
  type PrefsStore,
} from './storage'

function memoryStore(initial: Record<string, string> = {}): PrefsStore & {
  values: Record<string, string>
} {
  const values = { ...initial }
  return {
    values,
    getItem: (key) => values[key] ?? null,
    setItem: (key, value) => {
      values[key] = value
    },
  }
}

describe('normalizePrefs', () => {
  test('keeps valid choices', () => {
    const prefs = {
      tab: 'cards',
      folderId: 14,
      deckView: 'tiles',
      search: { text: 'plexus', state: 'due', kind: 'picture' },
      place: { by: 'week', pack: 'msk2', week: 2, sessionId: 'lab.msk2.lab-05', outside: false },
      folderBy: { '10': 'tag:anatomy', '50': 'added' },
      folderOpen: 'inPlace',
      background: 'paper',
      usu: true,
      autoClean: false,
      addKind: 'cloze',
      addDeckId: 20,
      recentDecks: [20, 15],
      recentTags: ['High yield', 'missed'],
      cardMenu: false,
      seenTips: ['card-menu'],
      pictureSide: 'back',
    }
    expect(normalizePrefs(prefs)).toEqual(prefs)
  })

  test('a deck filter saved before folders opens as that deck’s folder', () => {
    const old = { search: { text: 'plexus', state: 'all', kind: 'all', deckId: 10 } }
    expect(normalizePrefs(old).place).toEqual({ by: 'deck', deckId: 10 })
    expect(normalizePrefs(old).search).toEqual({ text: 'plexus', state: 'all', kind: 'all' })
  })

  test('the clean-up is automatic unless it was turned off', () => {
    expect(normalizePrefs({}).autoClean).toBe(true)
    expect(normalizePrefs({ autoClean: 'no' }).autoClean).toBe(true)
    expect(normalizePrefs({ autoClean: false }).autoClean).toBe(false)
    expect(normalizePrefs({ usu: 'yes' }).usu).toBe(false)
  })

  test('replaces every invalid value with its default', () => {
    const prefs = normalizePrefs({
      tab: 'lectures',
      folderId: 'top',
      deckView: 'cards',
      search: { text: 5, state: 'mastered', kind: 'video', deckId: -1 },
      place: { by: 'shelf', deckId: 3 },
      usu: 1,
      autoClean: null,
      addKind: 'picture',
      addDeckId: 2.5,
      recentDecks: 'none',
      pictureSide: 'middle',
    })
    expect(prefs).toEqual(DEFAULT_PREFS)
  })

  test('the old grid view, gone since the design pass, opens as the list', () => {
    expect(normalizePrefs({ deckView: 'grid' }).deckView).toBe('list')
  })

  test('the old Study tab opens as Decks', () => {
    expect(normalizePrefs({ tab: 'study' }).tab).toBe('decks')
  })

  test('recent decks keep only real ids, without repeats, three at most', () => {
    expect(normalizePrefs({ recentDecks: [3, 3, 'x', -1, 4, 5, 6] }).recentDecks).toEqual([3, 4, 5])
  })

  test.each([null, 'cards', 42, []])('falls back to the defaults for %j', (raw) => {
    expect(normalizePrefs(raw)).toEqual(DEFAULT_PREFS)
  })
})

describe('rememberDeck', () => {
  test('puts the newest first and drops the oldest past three', () => {
    expect(rememberDeck([], 1)).toEqual([1])
    expect(rememberDeck([1, 2, 3], 4)).toEqual([4, 1, 2])
    expect(rememberDeck([1, 2, 3], 3)).toEqual([3, 1, 2])
  })
})

describe('loadPrefs and savePrefs', () => {
  test('a saved choice comes back', () => {
    const store = memoryStore()
    savePrefs(store, { ...DEFAULT_PREFS, tab: 'add' })
    expect(Object.keys(store.values)).toEqual([STORAGE_KEY])
    expect(loadPrefs(store).tab).toBe('add')
  })

  test('a first visit, a corrupt value or no storage all start from the defaults', () => {
    expect(loadPrefs(memoryStore())).toEqual(DEFAULT_PREFS)
    expect(loadPrefs(memoryStore({ [STORAGE_KEY]: '{not json' }))).toEqual(DEFAULT_PREFS)
    expect(loadPrefs(null)).toEqual(DEFAULT_PREFS)
  })

  test('storage that throws never breaks the screen', () => {
    const broken: PrefsStore = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('full')
      },
    }
    expect(loadPrefs(broken)).toEqual(DEFAULT_PREFS)
    expect(() => savePrefs(broken, DEFAULT_PREFS)).not.toThrow()
  })
})

describe('normalizePlace', () => {
  test.each<[unknown, Place]>([
    [
      { by: 'deck', deckId: 15 },
      { by: 'deck', deckId: 15 },
    ],
    [
      { by: 'deck', deckId: 'x' },
      { by: 'deck', deckId: null },
    ],
    [
      { by: 'tag', tag: 'Anatomy::Back' },
      { by: 'tag', tag: 'Anatomy::Back' },
    ],
    [
      { by: 'tag', tag: '' },
      { by: 'tag', tag: null },
    ],
    [
      { by: 'cleanup', reason: 'extra-copy' },
      { by: 'cleanup', reason: 'extra-copy' },
    ],
    [
      { by: 'cleanup', reason: 'boring' },
      { by: 'cleanup', reason: null },
    ],
    [
      { by: 'week', pack: 'msk2', week: 2, sessionId: 's', outside: true },
      { by: 'week', pack: 'msk2', week: null, sessionId: null, outside: true },
    ],
    [
      { by: 'week', pack: null, week: 2, sessionId: 's' },
      { by: 'week', pack: null, week: null, sessionId: null, outside: false },
    ],
    [
      { by: 'week', pack: 'msk2', week: 0, sessionId: 's' },
      { by: 'week', pack: 'msk2', week: null, sessionId: null, outside: false },
    ],
    [
      { by: 'group', deckId: 10, grouping: 'tag:anatomy', path: ['Back', 'Muscles'] },
      { by: 'group', deckId: 10, grouping: 'tag:anatomy', path: ['Back', 'Muscles'] },
    ],
    [
      { by: 'group', deckId: 10, grouping: 'topic' },
      { by: 'group', deckId: 10, grouping: 'topic', path: [] },
    ],
    [
      { by: 'group', deckId: 10, grouping: 'topic', path: ['Back', 7] },
      { by: 'group', deckId: 10, grouping: 'topic', path: [] },
    ],
    [
      { by: 'group', deckId: 10, grouping: 'topic', path: Array.from({ length: 9 }, () => 'x') },
      { by: 'group', deckId: 10, grouping: 'topic', path: [] },
    ],
    [
      { by: 'group', deckId: 'ten', grouping: 'topic', path: [] },
      { by: 'deck', deckId: null },
    ],
    [
      { by: 'group', deckId: 10, grouping: '', path: [] },
      { by: 'deck', deckId: null },
    ],
    ['deck', { by: 'deck', deckId: null }],
    [null, { by: 'deck', deckId: null }],
  ])('%j becomes %j', (raw, place) => {
    expect(normalizePlace(raw)).toEqual(place)
  })

  test('isTop is true only with nothing opened', () => {
    expect(isTop(TOP_PLACES.deck)).toBe(true)
    expect(isTop(TOP_PLACES.tag)).toBe(true)
    expect(isTop(TOP_PLACES.week)).toBe(true)
    expect(isTop({ by: 'deck', deckId: 3 })).toBe(false)
    expect(isTop({ by: 'cleanup', reason: null })).toBe(false)
    expect(isTop({ by: 'group', deckId: 3, grouping: 'topic', path: [] })).toBe(false)
  })
})

describe('how each deck is filed', () => {
  test('keeps "<deck id>": "<grouping>" pairs and drops the rest', () => {
    const stored = {
      '10': 'tag:anatomy',
      '50': 'added',
      '0': 'topic',
      deck: 'topic',
      '12': 7,
      '13': '',
      '14': 'x'.repeat(301),
    }
    expect(normalizeFolderBy(stored)).toEqual({ '10': 'tag:anatomy', '50': 'added' })
    expect(normalizeFolderBy(['topic'])).toEqual({})
    expect(normalizeFolderBy(null)).toEqual({})
  })

  test('a choice is set for one deck, and null clears it', () => {
    const chosen = withFolderChoice({ '10': 'added' }, 50, 'topic')
    expect(chosen).toEqual({ '10': 'added', '50': 'topic' })
    expect(withFolderChoice(chosen, 10, null)).toEqual({ '50': 'topic' })
    expect(withFolderChoice(chosen, 99, null)).toEqual(chosen)
  })
})

describe('tags used lately', () => {
  test('the newest comes first, with no repeats whatever the case, and only a few are kept', () => {
    expect(rememberTag(['Exam 2', 'missed'], 'Missed')).toEqual(['Missed', 'Exam 2'])
    expect(rememberTag(['a', 'b', 'c', 'd'], 'e')).toEqual(['e', 'a', 'b', 'c'])
    expect(rememberTag(['a'], '   ')).toEqual(['a'])
    expect(rememberTag(['a'], 'x'.repeat(101))).toEqual(['a'])
  })

  test('stored tags that are not short text are dropped', () => {
    const stored = { recentTags: ['High yield', 7, '', 'high yield', 'missed'] }
    expect(normalizePrefs(stored).recentTags).toEqual(['High yield', 'missed'])
    expect(normalizePrefs({ recentTags: 'High yield' }).recentTags).toEqual([])
  })
})
