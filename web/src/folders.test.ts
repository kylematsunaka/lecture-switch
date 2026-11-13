import { describe, expect, test } from 'vitest'
import {
  CLEANUP_TITLE,
  OUTSIDE_TITLE,
  crumbsFor,
  filterFor,
  foldersAt,
  groupFolderLabel,
  lessonsOf,
  type Sources,
} from './folders'
import { TOP_PLACES, type Place } from './storage'
import { buildTree } from './tree'
import type { CheckUp, DeckEntry, PackData, PackSession, TagEntry } from './types'

function deck(id: number, name: string, parentId: number | null, own = 0, active = own): DeckEntry {
  return {
    id,
    name,
    parentId,
    filtered: false,
    new: 0,
    learning: 0,
    review: 0,
    due: id,
    ownCards: own,
    ownActive: active,
    cards: own,
    active,
  }
}

const decks = buildTree([
  { ...deck(1, 'Anatomy', null), cards: 18, active: 10 },
  { ...deck(2, 'Anatomy::2 - MSK/I - Musculoskeletal', 1), cards: 18, active: 10 },
  deck(3, 'Anatomy::2 - MSK/I - Musculoskeletal::01_-_Back', 2, 10, 10),
  deck(4, 'Anatomy::2 - MSK/I - Musculoskeletal::02_-_Shoulder', 2, 8, 0),
  { ...deck(5, 'Cram', null, 4, 4), filtered: true },
])

const tags: TagEntry[] = [
  { name: 'Anatomy', notes: 3, cards: 6, active: 4 },
  { name: 'Anatomy::Back', notes: 2, cards: 4, active: 4 },
  { name: 'Anatomy::Upper_limb', notes: 1, cards: 2, active: 0 },
  { name: 'High_yield', notes: 1, cards: 1, active: 1 },
  { name: 'LectureSwitch', notes: 1, cards: 1, active: 0 },
  { name: 'LectureSwitch::Broken', notes: 1, cards: 1, active: 0 },
]

const lesson = (
  id: string,
  week: number,
  cards: number,
  active: number,
  taught = true,
): PackSession => ({
  id,
  week,
  order: 0,
  title: `Lab ${id}`,
  kind: 'lab',
  available: week === 1 ? '2026-10-27' : '2026-11-24',
  taught,
  cards,
  active,
  due: 1,
})

const pack: PackData = {
  key: 'msk2',
  name: 'Module 2',
  start: '2026-10-26',
  end: '2026-12-11',
  weeks: [
    { week: 1, title: 'Skin', start: '2026-10-26' },
    { week: 2, title: 'Week 2', start: '2026-11-02' },
    { week: 5, title: 'Week 5', start: '2026-11-23' },
  ],
  sessions: [
    lesson('a', 1, 10, 10),
    lesson('b', 1, 5, 0),
    lesson('c', 5, 3, 3, false),
    lesson('d', 2, 0, 0),
  ],
  outside: { cards: 7, active: 7, due: 0 },
  listedNotes: 30,
  foundNotes: 25,
}

const checkUp: CheckUp = {
  reasons: [
    { reason: 'blank-front', cards: 40, on: 0 },
    { reason: 'extra-copy', cards: 2, on: 2 },
  ],
  cards: 42,
  on: 2,
  mediaIncomplete: false,
}

const sources: Sources = { decks, tags, packs: [pack], checkUp, group: null }
const week = (overrides: Partial<Extract<Place, { by: 'week' }>>): Place => ({
  by: 'week',
  pack: 'msk2',
  week: null,
  sessionId: null,
  outside: false,
  ...overrides,
})
const titles = (place: Place) =>
  foldersAt(place, sources).flatMap((section) => section.folders.map((folder) => folder.title))

describe('deck folders', () => {
  test('top-level decks have no switch; a filtered deck never does', () => {
    const [section] = foldersAt(TOP_PLACES.deck, sources)
    expect(section?.folders.map((folder) => [folder.title, folder.target])).toEqual([
      ['Anatomy', null],
      ['Cram', null],
    ])
    expect(section?.folders[1]?.note).toBe('Filtered deck')
  })

  test('a module shows its tag, its full name, and how many lessons are on', () => {
    const [folder] = foldersAt({ by: 'deck', deckId: 1 }, sources)[0]?.folders ?? []
    expect(folder).toMatchObject({
      title: 'MSK/I',
      sub: 'Musculoskeletal',
      inside: { count: 2, one: 'lesson', many: 'lessons' },
      state: 'mixed',
      detail: '1 of 2 on',
      target: { type: 'deck', deckId: 2 },
    })
  })

  test('a lesson is numbered, has no folders inside, and is on or off', () => {
    const lessons = foldersAt({ by: 'deck', deckId: 2 }, sources)[0]?.folders ?? []
    expect(lessons.map((each) => [each.order, each.title, each.state, each.inside])).toEqual([
      [1, 'Back', 'on', null],
      [2, 'Shoulder', 'off', null],
    ])
    expect(foldersAt({ by: 'deck', deckId: 3 }, sources)).toEqual([])
  })
})

describe('tag folders', () => {
  test('the top lists top-level tags, without the add-on’s own', () => {
    expect(titles(TOP_PLACES.tag)).toEqual(['Anatomy', 'High yield'])
  })

  test('a tag lists its children, each switched by what is on', () => {
    const folders = foldersAt({ by: 'tag', tag: 'Anatomy' }, sources)[0]?.folders ?? []
    expect(folders.map((each) => [each.title, each.state, each.detail])).toEqual([
      ['Back', 'on', 'On'],
      ['Upper limb', 'off', 'Off'],
    ])
    const [anatomy] = foldersAt(TOP_PLACES.tag, sources)[0]?.folders ?? []
    expect(anatomy).toMatchObject({
      state: 'mixed',
      detail: '4 of 6 on',
      inside: { count: 2 },
      due: null,
    })
  })
})

describe('week folders', () => {
  test('the top lists each pack’s weeks that have cards, then what is outside', () => {
    const [section] = foldersAt(TOP_PLACES.week, sources)
    expect(section?.heading).toBe('Module 2')
    expect(section?.folders.map((each) => [each.title, each.sub, each.note, each.detail])).toEqual([
      ['Week 1', 'Skin', 'Oct 26', '1 of 2 on'],
      ['Week 5', null, 'Starts Nov 23', '1 of 1 on'],
      [OUTSIDE_TITLE, 'Answers no lab objective names', null, 'On'],
    ])
    expect(section?.folders[0]?.target).toEqual({
      type: 'sessions',
      pack: 'msk2',
      sessionIds: ['a', 'b'],
    })
    expect(section?.folders[0]).toMatchObject({ cards: 15, active: 10, due: 2, state: 'mixed' })
  })

  test('a week lists its lessons; a lesson and the outside list hold only cards', () => {
    expect(titles(week({ week: 1 }))).toEqual(['Lab a', 'Lab b'])
    expect(foldersAt(week({ week: 1, sessionId: 'a' }), sources)).toEqual([])
    expect(foldersAt(week({ outside: true }), sources)).toEqual([])
    expect(lessonsOf(pack).map((each) => each.id)).toEqual(['a', 'b', 'c'])
  })

  test('a pack with nothing in this collection shows nothing', () => {
    const empty = {
      ...pack,
      sessions: [lesson('d', 2, 0, 0)],
      outside: { cards: 0, active: 0, due: 0 },
    }
    expect(foldersAt(TOP_PLACES.week, { ...sources, packs: [empty] })).toEqual([])
  })
})

describe('clean-up folders', () => {
  test('one folder per reason found, none inside a reason', () => {
    expect(titles({ by: 'cleanup', reason: null })).toEqual([
      'Nothing on the front',
      'Extra copies',
    ])
    expect(foldersAt({ by: 'cleanup', reason: 'extra-copy' }, sources)).toEqual([])
  })
})

describe('crumbsFor', () => {
  const labels = (place: Place) => crumbsFor(place, sources).map((crumb) => crumb.label)

  test.each<[Place, string[]]>([
    [TOP_PLACES.deck, ['All decks']],
    [{ by: 'deck', deckId: 3 }, ['All decks', 'Anatomy', 'MSK/I', 'Back']],
    [{ by: 'tag', tag: 'Anatomy::Upper_limb' }, ['All tags', 'Anatomy', 'Upper limb']],
    [week({ week: 1, sessionId: 'a' }), ['All weeks', 'Week 1', 'Lab a']],
    [week({ outside: true }), ['All weeks', OUTSIDE_TITLE]],
    [{ by: 'cleanup', reason: 'extra-copy' }, [CLEANUP_TITLE, 'Extra copies']],
  ])('%j', (place, expected) => {
    expect(labels(place)).toEqual(expected)
  })

  test('each crumb opens the folder it names', () => {
    const crumbs = crumbsFor({ by: 'tag', tag: 'Anatomy::Back' }, sources)
    expect(crumbs.map((crumb) => crumb.place)).toEqual([
      { by: 'tag', tag: null },
      { by: 'tag', tag: 'Anatomy' },
      { by: 'tag', tag: 'Anatomy::Back' },
    ])
  })
})

describe('filterFor', () => {
  const nothing = { deckId: null, tag: null, scope: null }

  test.each<[Place, object]>([
    [TOP_PLACES.deck, nothing],
    [
      { by: 'deck', deckId: 3 },
      { ...nothing, deckId: 3 },
    ],
    [
      { by: 'tag', tag: 'Anatomy' },
      { ...nothing, tag: 'Anatomy' },
    ],
    [TOP_PLACES.week, nothing],
    [
      week({ week: 1 }),
      { ...nothing, scope: { kind: 'sessions', pack: 'msk2', sessionIds: ['a', 'b'] } },
    ],
    [
      week({ week: 1, sessionId: 'b' }),
      { ...nothing, scope: { kind: 'sessions', pack: 'msk2', sessionIds: ['b'] } },
    ],
    [week({ outside: true }), { ...nothing, scope: { kind: 'outside', pack: 'msk2' } }],
    [
      { by: 'cleanup', reason: null },
      { ...nothing, scope: { kind: 'problems', reason: null } },
    ],
  ])('%j', (place, expected) => {
    expect(filterFor(place, sources)).toEqual(expected)
  })

  test('a week waits for its pack, and a week with no cards has no filter', () => {
    expect(filterFor(week({ week: 1 }), { ...sources, packs: null })).toBeNull()
    expect(filterFor(week({ week: 2 }), sources)).toBeNull()
  })
})

describe('folders of a grouping', () => {
  const root: Extract<Place, { by: 'group' }> = {
    by: 'group',
    deckId: 1,
    grouping: 'tag:unit',
    path: [],
  }
  const filed: Sources = {
    ...sources,
    group: {
      place: root,
      folders: [
        { path: ['01_-_Back'], cards: 10, active: 10, folders: 2 },
        { path: ['02_-_Shoulder'], cards: 8, active: 0, folders: 0 },
        { path: ['__other__'], cards: 3, active: 2, folders: 0 },
      ],
    },
  }

  test('each is a folder with a switch, named the way a deck would be', () => {
    const [back, shoulder, other] = foldersAt(root, filed)[0]?.folders ?? []
    expect(back).toMatchObject({
      key: 'group:tag:unit:01_-_Back',
      place: { ...root, path: ['01_-_Back'] },
      order: 1,
      title: 'Back',
      cards: 10,
      active: 10,
      due: null,
      inside: { count: 2, one: 'folder', many: 'folders' },
      target: { type: 'folder', deckId: 1, grouping: 'tag:unit', path: ['01_-_Back'] },
      state: 'on',
      detail: 'On',
    })
    expect(shoulder).toMatchObject({ title: 'Shoulder', inside: null, state: 'off', detail: 'Off' })
    expect(other).toMatchObject({ title: 'No tag here', state: 'mixed', detail: '2 of 3 on' })
  })

  test('folders loaded for another place are not shown here', () => {
    expect(foldersAt({ ...root, path: ['01_-_Back'] }, filed)).toEqual([])
    expect(foldersAt({ ...root, grouping: 'topic' }, filed)).toEqual([])
    expect(foldersAt({ ...root, deckId: 2 }, filed)).toEqual([])
    expect(foldersAt(root, sources)).toEqual([])
  })

  test('the folder of unfiled cards is named for the kind of grouping', () => {
    expect(groupFolderLabel('topic', '__other__').title).toBe('Other')
    expect(groupFolderLabel('field', '__other__').title).toBe('Nothing in this field')
    expect(groupFolderLabel('week', '__other__').title).toBe('Not in a week')
    // Only tags and subdecks are named like decks; a topic keeps its words.
    expect(groupFolderLabel('topic', '2 - MSK/I - Musculoskeletal').title).toBe(
      '2 - MSK/I - Musculoskeletal',
    )
    expect(groupFolderLabel('tag', '2_-_MSK/I_-_Musculoskeletal')).toEqual({
      order: 2,
      title: 'MSK/I',
      sub: 'Musculoskeletal',
    })
  })

  test('a week holds lessons', () => {
    const weeks: Extract<Place, { by: 'group' }> = { ...root, grouping: 'week' }
    const inside = foldersAt(weeks, {
      ...sources,
      group: { place: weeks, folders: [{ path: ['Week 2'], cards: 4, active: 4, folders: 3 }] },
    })[0]?.folders[0]?.inside
    expect(inside).toEqual({ count: 3, one: 'lesson', many: 'lessons' })
  })

  test('the trail runs from every deck through the deck to the open folder', () => {
    const place: Place = { ...root, path: ['01_-_Back', 'Muscles'] }
    expect(crumbsFor(place, filed)).toEqual([
      { label: 'All decks', place: TOP_PLACES.deck },
      { label: 'Anatomy', place: { by: 'deck', deckId: 1 } },
      { label: 'Back', place: { ...root, path: ['01_-_Back'] } },
      { label: 'Muscles', place },
    ])
  })

  test("a folder's cards are searched by scope, and the deck itself needs none", () => {
    expect(filterFor({ ...root, path: ['01_-_Back'] }, filed)).toEqual({
      deckId: 1,
      tag: null,
      scope: { kind: 'group', deckId: 1, grouping: 'tag:unit', path: ['01_-_Back'] },
    })
    expect(filterFor(root, filed)).toEqual({ deckId: 1, tag: null, scope: null })
  })
})
