import { describe, expect, test } from 'vitest'
import { buildTree, isFolder, lessonCount, pathTo, subtree, switchState } from './tree'
import type { DeckEntry } from './types'

function entry(
  id: number,
  name: string,
  parentId: number | null,
  own = 0,
  active = own,
): DeckEntry {
  return {
    id,
    name,
    parentId,
    filtered: false,
    new: 0,
    learning: 0,
    review: 0,
    due: 0,
    ownCards: own,
    ownActive: active,
    cards: own,
    active,
  }
}

const decks = [
  entry(1, 'Anatomy', null),
  entry(2, 'Anatomy::2 - MSK/I - Musculoskeletal', 1),
  entry(3, 'Anatomy::2 - MSK/I - Musculoskeletal::01_-_Back', 2, 10, 10),
  entry(4, 'Anatomy::2 - MSK/I - Musculoskeletal::02_-_Shoulder', 2, 8, 0),
  entry(5, 'Anatomy::Read me', 1, 3, 2),
  entry(6, 'Korean', null, 5, 5),
]

describe('buildTree', () => {
  const tree = buildTree(decks)

  test('links children under their parents in order', () => {
    expect(tree.roots.map((node) => node.id)).toEqual([1, 6])
    expect(tree.byId.get(1)?.children.map((node) => node.id)).toEqual([2, 5])
    expect(tree.byId.get(2)?.label).toMatchObject({ short: 'MSK/I', title: 'Musculoskeletal' })
    expect(tree.byId.get(3)?.label).toMatchObject({ order: 1, title: 'Back' })
  })

  test('a deck whose parent is missing becomes a top-level deck', () => {
    expect(buildTree([entry(9, 'Orphan::Child', 77)]).roots.map((node) => node.id)).toEqual([9])
  })

  test('folders have subdecks, files do not', () => {
    expect(isFolder(tree.byId.get(1)!)).toBe(true)
    expect(isFolder(tree.byId.get(3)!)).toBe(false)
  })

  test('subtree lists the deck first, then its decks in order', () => {
    expect(subtree(tree.byId.get(1)!).map((node) => node.id)).toEqual([1, 2, 3, 4, 5])
  })

  test('pathTo walks from the top down', () => {
    expect(pathTo(tree, 3).map((node) => node.id)).toEqual([1, 2, 3])
    expect(pathTo(tree, 404)).toEqual([])
  })
})

describe('switches', () => {
  const tree = buildTree(decks)

  test('counts lessons that hold cards and how many are on', () => {
    expect(lessonCount(tree.byId.get(1)!)).toEqual({ on: 2, total: 3 })
    expect(lessonCount(tree.byId.get(2)!)).toEqual({ on: 1, total: 2 })
  })

  test('a lesson with one parked card is still on', () => {
    expect(switchState(tree.byId.get(5)!)).toBe('on')
  })

  test.each([
    [3, 'on'],
    [4, 'off'],
    [2, 'mixed'],
    [6, 'on'],
  ] as const)('deck %i is %s', (id, state) => {
    expect(switchState(tree.byId.get(id)!)).toBe(state)
  })

  test('a folder with no cards has nothing to switch', () => {
    const empty = buildTree([entry(1, 'Empty', null), entry(2, 'Empty::Child', 1)])
    expect(switchState(empty.byId.get(1)!)).toBe('empty')
  })

  test('filtered decks are not lessons', () => {
    const withFiltered = buildTree([
      entry(1, 'Deck', null, 2, 2),
      { ...entry(2, 'Cram', null, 4, 4), filtered: true },
    ])
    expect(lessonCount(withFiltered.byId.get(2)!)).toEqual({ on: 0, total: 0 })
  })
})
