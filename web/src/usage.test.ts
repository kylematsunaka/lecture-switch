import { describe, expect, test } from 'vitest'
import { clearUsage, readUsage, track, USAGE_KEY } from './usage'

function memory() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
  }
}

describe('usage counts', () => {
  test('each use adds one, kept between visits', () => {
    const store = memory()
    track('card-menu', store)
    track('card-menu', store)
    track('only-this', store)
    expect(readUsage(store)).toEqual({ 'card-menu': 2, 'only-this': 1 })
  })

  test('anything stored that is not a known count is dropped', () => {
    const store = memory()
    store.setItem(
      USAGE_KEY,
      JSON.stringify({ 'card-menu': 3, 'made-up': 9, delete: -1, move: 1.5, undo: 'x' }),
    )
    expect(readUsage(store)).toEqual({ 'card-menu': 3 })
    store.setItem(USAGE_KEY, 'not json')
    expect(readUsage(store)).toEqual({})
  })

  test('storage that refuses writes loses the count, not the feature', () => {
    const store = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(() => track('delete', store)).not.toThrow()
    expect(readUsage(null)).toEqual({})
  })

  test('the counts can be cleared', () => {
    const store = memory()
    track('move', store)
    clearUsage(store)
    expect(readUsage(store)).toEqual({})
  })
})
