import { describe, expect, test } from 'vitest'
import {
  DEFAULT_PREFS,
  loadPrefs,
  normalizePrefs,
  savePrefs,
  STORAGE_KEY,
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
      search: { text: 'plexus', state: 'due', deckId: 10 },
      addKind: 'cloze',
      addDeckId: 20,
    }
    expect(normalizePrefs(prefs)).toEqual(prefs)
  })

  test('replaces every invalid value with its default', () => {
    const prefs = normalizePrefs({
      tab: 'lectures',
      search: { text: 5, state: 'mastered', deckId: -1 },
      addKind: 'picture',
      addDeckId: 2.5,
    })
    expect(prefs).toEqual(DEFAULT_PREFS)
  })

  test.each([null, 'cards', 42, []])('falls back to the defaults for %j', (raw) => {
    expect(normalizePrefs(raw).tab).toBe('study')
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
