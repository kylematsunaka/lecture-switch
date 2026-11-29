/**
 * An in-memory stand-in for Anki, for the development preview (`npm run dev`)
 * and for tests that want realistic behaviour rather than one canned answer.
 * Its decks follow the USU anatomy deck's shape: modules, lab folders, lessons.
 */

import type { Api, CardFilter, CardQuery, NewCardInput, PaceInput } from './api'
import { BridgeFailure } from './bridge'
import type {
  CardGroup,
  CardState,
  CheckUp,
  DeckEntry,
  DecksData,
  GroupDetail,
  GroupFolder,
  GroupingChoice,
  GroupingKind,
  GroupingsData,
  GroupResults,
  HomeData,
  Pace,
  PackData,
  ProblemReason,
  TagEntry,
  UpdateStatus,
} from './types'

/** A deck as written in the sample: its own cards and what's due in it alone. */
export interface SampleDeck {
  id: number
  name: string
  cards?: number
  off?: number
  new?: number
  review?: number
}

/** A lesson of the sample pack: when it's taught and which sample groups it holds. */
export interface SampleLesson {
  id: string
  week: number
  title: string
  available: string
  taught: boolean
  groups: string[]
}

export interface SamplePack {
  key: string
  name: string
  weeks: { week: number; title: string; start: string }[]
  lessons: SampleLesson[]
  /** Group keys the pack's curator found in no lesson. */
  outside: string[]
}

/** One way a sample deck can be filed. Subdecks, tags and types are read from the groups. */
export interface SampleChoice {
  id: string
  kind: GroupingKind
  name: string | null
  fits: boolean
  same?: GroupingChoice['same']
  /** For the kinds that aren't read from the groups: each group's folder paths, by key. */
  paths?: Record<string, string[][]>
}

export interface SampleFiling {
  auto: string
  choices: SampleChoice[]
}

export interface SampleData {
  decks: SampleDeck[]
  groups: CardGroup[]
  /** How each top-level deck can be filed, by deck id. A deck left out has one way. */
  filing: Record<number, SampleFiling>
  /** Tags by group key. */
  tags: Record<string, string[]>
  /** Broken groups and extra copies, by group key. */
  problems: Record<string, ProblemReason>
  /** Groups with a card forgotten after it was learned, and groups with a flag. */
  missed: string[]
  flagged: string[]
  pack: SamplePack | null
  studiedCards: number
  studiedMinutes: number
}

const ANATOMY = 'USU Official Anatomy Deck'
const MSK = `${ANATOMY}::2 - MSK/I - Musculoskeletal/Integumentary`
const CADAVER = `${MSK}::Anatomy_-_cadaver_(USUHS)`
const NPB = `${ANATOMY}::4 - N/P/B - Neurology/Psychiatric/Behavioral`
const PHARM = 'Pharmacology'
const TYPE_FOLDERS: Record<CardGroup['kind'], string> = {
  basic: 'Question and answer',
  cloze: 'Fill in the blank',
  picture: 'Picture',
}
const OTHER = '__other__'

export function sampleData(): SampleData {
  return {
    decks: [
      { id: 10, name: ANATOMY },
      { id: 11, name: `${ANATOMY}::0 - READ ME - Instructions`, cards: 3 },
      { id: 12, name: `${ANATOMY}::1 - FDN - Foundations`, cards: 259, review: 14 },
      { id: 13, name: MSK },
      { id: 14, name: CADAVER },
      { id: 15, name: `${CADAVER}::01_-_Back`, cards: 232, new: 20, review: 18 },
      { id: 16, name: `${CADAVER}::02_-_Vertebral_Canal`, cards: 70, review: 6 },
      { id: 17, name: `${CADAVER}::03_-_Suboccipital_Triangle`, cards: 102, off: 102 },
      { id: 18, name: `${CADAVER}::04_-_Posterior_Shoulder`, cards: 158, off: 158 },
      { id: 19, name: `${MSK}::Brachial Plexus - Anatomy Deck 1.1`, cards: 331, review: 9 },
      { id: 20, name: NPB },
      { id: 21, name: `${NPB}::2-Midterm` },
      { id: 22, name: `${NPB}::2-Midterm::01.L01_-_External_Brain`, cards: 370, off: 370 },
      { id: 23, name: `${NPB}::2-Midterm::03.D01_-_Scalp_&_Meninges`, cards: 363, off: 363 },
      { id: 30, name: 'MSK Week 1', cards: 40, new: 12, review: 9 },
      { id: 40, name: 'Korean vocabulary' },
      { id: 41, name: 'Korean vocabulary::1 Vowels', cards: 20 },
      { id: 42, name: 'Korean vocabulary::2 Consonants', cards: 28 },
      // A flat deck: no subdecks and no tags, so it is filed by topic.
      { id: 50, name: PHARM, cards: 36 },
    ],
    groups: [
      group(
        1,
        `${CADAVER}::01_-_Back`,
        'picture',
        'Muscles of the back',
        'Trapezius, Latissimus dorsi',
        {
          noteIds: 12,
          states: { review: 9, new: 3 },
          occlusion: true,
        },
      ),
      group(
        2,
        `${CADAVER}::01_-_Back`,
        'basic',
        'Action of the trapezius',
        'Elevates and rotates the scapula',
        {
          noteIds: 1,
          cards: 2,
          states: { review: 2 },
        },
      ),
      group(
        3,
        `${CADAVER}::01_-_Back`,
        'cloze',
        'Latissimus dorsi is innervated by the thoracodorsal nerve (C6 to C8)',
        '',
        {
          noteIds: 1,
          cards: 3,
          states: { new: 2, learning: 1 },
        },
      ),
      group(
        4,
        `${CADAVER}::02_-_Vertebral_Canal`,
        'basic',
        'Roots of the brachial plexus',
        'C5 to T1',
        {
          noteIds: 2,
          copies: 2,
          states: { review: 2 },
        },
      ),
      group(
        5,
        `${CADAVER}::03_-_Suboccipital_Triangle`,
        'basic',
        'Boundaries of the suboccipital triangle',
        'Rectus capitis posterior major, obliquus capitis superior and inferior',
        {
          noteIds: 1,
          states: { suspended: 1 },
        },
      ),
      group(
        6,
        `${MSK}::Brachial Plexus - Anatomy Deck 1.1`,
        'picture',
        'Brachial Plexus with Spinal Root Mapping',
        '',
        {
          noteIds: 166,
          copies: 2,
          states: { new: 160, review: 6 },
          occlusion: true,
        },
      ),
      group(
        7,
        'MSK Week 1',
        'basic',
        'Nerve injured in a midshaft humerus fracture',
        'Radial nerve',
        {
          noteIds: 1,
          states: { new: 1 },
        },
      ),
      group(8, 'MSK Week 1', 'basic', 'Muscle that dorsiflexes the foot', 'Tibialis anterior', {
        noteIds: 1,
        states: { review: 1 },
      }),
      group(9, `${CADAVER}::01_-_Back`, 'picture', 'Deep back, label 14', '', {
        noteIds: 1,
        cards: 6,
        states: { new: 6 },
        occlusion: true,
      }),
      group(10, 'MSK Week 1', 'basic', 'Nerve injured in a midshaft humerus fracture', 'Radial', {
        noteIds: 1,
        states: { new: 1 },
      }),
      group(11, PHARM, 'basic', 'How metoprolol lowers heart rate', 'Blocks beta-1 receptors', {
        noteIds: 6,
        states: { review: 4, new: 2 },
      }),
      group(12, PHARM, 'cloze', 'Beta blockers can mask the signs of low blood sugar', '', {
        noteIds: 5,
        states: { new: 5 },
      }),
      group(13, PHARM, 'basic', 'Why ACE inhibitors cause a cough', 'Bradykinin builds up', {
        noteIds: 7,
        states: { review: 7 },
      }),
      group(14, PHARM, 'basic', 'Where loop diuretics act', 'Thick ascending limb', {
        noteIds: 8,
        states: { new: 8 },
      }),
      group(15, PHARM, 'cloze', 'Loop diuretics can cause low potassium and hearing loss', '', {
        noteIds: 6,
        states: { review: 6 },
      }),
      group(16, PHARM, 'basic', 'Antidote for a warfarin overdose', 'Vitamin K', {
        noteIds: 4,
        states: { new: 4 },
      }),
    ],
    filing: {
      10: {
        auto: 'subdeck',
        choices: [
          {
            id: 'subdeck',
            kind: 'subdeck',
            name: null,
            fits: true,
            same: [{ kind: 'tag', name: 'AnkiHub_Subdeck::USU_Official_Anatomy_Deck' }],
          },
          { id: 'tag:anatomy', kind: 'tag', name: 'Anatomy', fits: true },
          {
            id: 'added',
            kind: 'added',
            name: null,
            fits: true,
            paths: {
              'sample:1': [['Oct 27, 2025']],
              'sample:2': [['Oct 27, 2025']],
              'sample:3': [['Oct 27, 2025']],
              'sample:4': [['Oct 29, 2025']],
              'sample:5': [['Oct 29, 2025']],
              'sample:6': [['Nov 5, 2025']],
              'sample:9': [['Nov 5, 2025']],
            },
          },
          { id: 'type', kind: 'type', name: null, fits: false },
          {
            id: 'topic',
            kind: 'topic',
            name: null,
            fits: true,
            paths: {
              'sample:1': [['Back']],
              'sample:9': [['Back']],
              'sample:2': [['Trapezius']],
              'sample:4': [['Brachial plexus']],
              'sample:6': [['Brachial plexus']],
            },
          },
        ],
      },
      30: {
        auto: 'none',
        choices: [
          {
            id: 'topic',
            kind: 'topic',
            name: null,
            fits: false,
            paths: {
              'sample:7': [['Nerve']],
              'sample:10': [['Nerve']],
              'sample:8': [['Muscle']],
            },
          },
          { id: 'none', kind: 'none', name: null, fits: false },
        ],
      },
      50: {
        auto: 'topic',
        choices: [
          {
            id: 'added',
            kind: 'added',
            name: null,
            fits: true,
            paths: {
              'sample:11': [['Sep 8, 2025']],
              'sample:12': [['Sep 8, 2025']],
              'sample:13': [['Sep 10, 2025']],
              'sample:14': [['Sep 15, 2025']],
              'sample:15': [['Sep 15, 2025']],
              'sample:16': [['Sep 15, 2025']],
            },
          },
          { id: 'type', kind: 'type', name: null, fits: false },
          {
            id: 'topic',
            kind: 'topic',
            name: null,
            fits: true,
            paths: {
              'sample:11': [['Beta blockers']],
              'sample:12': [['Beta blockers']],
              'sample:13': [['ACE inhibitors']],
              'sample:14': [['Loop diuretics']],
              'sample:15': [['Loop diuretics']],
            },
          },
          { id: 'none', kind: 'none', name: null, fits: false },
        ],
      },
    },
    tags: {
      'sample:2': ['Anatomy::Back', 'High_yield'],
      'sample:3': ['Anatomy::Back'],
      'sample:6': ['Anatomy::Upper_limb'],
      'sample:7': ['High_yield'],
    },
    problems: { 'sample:9': 'blank-front', 'sample:10': 'extra-copy' },
    missed: ['sample:2', 'sample:8'],
    flagged: ['sample:4'],
    pack: {
      key: 'msk2',
      name: 'Module 2: Musculoskeletal and Integument',
      weeks: [
        { week: 1, title: 'Skin, Skin Infections & Bioenergetics', start: '2026-10-26' },
        { week: 2, title: 'Nerve, Synapse, Antibiotics & Early Embryo', start: '2026-11-02' },
        { week: 5, title: 'Week 5', start: '2026-11-23' },
      ],
      lessons: [
        {
          id: 'lab.msk2.lab-01',
          week: 1,
          title: 'Lab 1: Vertebral column and spinal cord',
          available: '2026-10-27',
          taught: true,
          groups: ['sample:4'],
        },
        {
          id: 'lab.msk2.lab-02',
          week: 1,
          title: 'Lab 2: Skull, vertebrae, scapula, ilium and the back',
          available: '2026-10-28',
          taught: true,
          groups: ['sample:1', 'sample:2', 'sample:3'],
        },
        {
          id: 'lab.msk2.lab-05',
          week: 2,
          title: 'Lab 5: Axilla and brachial plexus',
          available: '2026-11-05',
          taught: true,
          groups: ['sample:6'],
        },
        {
          id: 'lab.msk2.lab-11',
          week: 5,
          title: 'Lab 11: Pelvis, gluteal region and perineum',
          available: '2026-11-23',
          taught: false,
          groups: [],
        },
      ],
      outside: ['sample:5'],
    },
    studiedCards: 34,
    studiedMinutes: 12,
  }
}

function group(
  id: number,
  deck: string,
  kind: CardGroup['kind'],
  question: string,
  answer: string,
  shape: {
    noteIds: number
    cards?: number
    copies?: number
    states: Partial<Record<CardState, number>>
    occlusion?: boolean
    tags?: string[]
  },
): CardGroup {
  const cards = shape.cards ?? shape.noteIds
  return {
    key: `sample:${id}`,
    noteIds: Array.from({ length: shape.noteIds }, (_, index) => id * 1000 + index),
    cardIds: Array.from({ length: cards }, (_, index) => id * 10_000 + index),
    deck,
    kind,
    question,
    answer,
    image: null,
    copies: shape.copies ?? 1,
    occlusion: shape.occlusion ?? false,
    // Made-up history, fixed by the id so the preview looks the same each time.
    tags: shape.tags ?? sampleTags(deck),
    nextIn: (shape.states.learning ?? 0) > 0 ? 0 : (shape.states.review ?? 0) > 0 ? id % 9 : null,
    interval: (shape.states.review ?? 0) > 0 ? 3 + id * 4 : 0,
    lapses: (shape.states.review ?? 0) > 0 ? id % 4 : 0,
    reviews: (shape.states.review ?? 0) * (2 + (id % 5)),
    states: shape.states,
    due: (shape.states.review ?? 0) + (shape.states.learning ?? 0),
  }
}

/** A tag or two from the deck's name, the way a shared deck tags its cards. */
function sampleTags(deck: string): string[] {
  const parts = deck.split('::')
  const leaf = (parts.at(-1) ?? deck).replace(/[^\w]+/g, '_').replace(/^_|_$/g, '')
  const course = (parts[0] ?? deck).split(' ')[0] ?? deck
  return parts.length > 1 ? [`${course}::${leaf}`] : [leaf]
}

/** Each deck with its subdecks' counts added in, as Python sends them. */
export function deckEntries(decks: readonly SampleDeck[]): DeckEntry[] {
  const parentOf = (name: string): number | null => {
    const parent = name.split('::').slice(0, -1).join('::')
    return decks.find((deck) => deck.name === parent)?.id ?? null
  }
  return decks.map((deck) => {
    const inside = decks.filter(
      (other) => other.name === deck.name || other.name.startsWith(`${deck.name}::`),
    )
    const sum = (read: (each: SampleDeck) => number) =>
      inside.reduce((total, each) => total + read(each), 0)
    const own = deck.cards ?? 0
    const active = (each: SampleDeck) => (each.cards ?? 0) - (each.off ?? 0)
    const newCount = sum((each) => (active(each) > 0 ? (each.new ?? 0) : 0))
    const review = sum((each) => (active(each) > 0 ? (each.review ?? 0) : 0))
    return {
      id: deck.id,
      name: deck.name,
      parentId: parentOf(deck.name),
      filtered: false,
      new: newCount,
      learning: 0,
      review,
      due: newCount + review,
      ownCards: own,
      ownActive: own - (deck.off ?? 0),
      cards: sum((each) => each.cards ?? 0),
      active: sum(active),
    }
  })
}

const pause = <T>(value: T): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(value), 120))

export function createSampleApi(data: SampleData = sampleData()): Api {
  let nextNote = 1000
  const updates: UpdateStatus = {
    version: '0.2.0',
    auto: true,
    blocked: null,
    checking: false,
    checkedAt: null,
    latest: null,
    pending: null,
    error: null,
    restart: false,
  }
  // The last change that can be taken back, the way Anki keeps one undo list.
  let undoStep: { label: string; restore: () => void } | null = null
  /** Remember how everything stands, so the change about to be made can be undone. */
  const step = (label: string): string => {
    const before = {
      decks: data.decks,
      groups: data.groups,
      tags: data.tags,
      problems: data.problems,
    }
    undoStep = {
      label,
      restore: () => {
        Object.assign(data, before)
      },
    }
    return label
  }
  const paces = new Map<number, Pace>()
  const entries = () => deckEntries(data.decks)
  const decksData = (): DecksData => ({
    decks: data.decks.map(({ id, name }) => ({ id, name })),
    currentDeckId: data.decks[0]?.id ?? null,
  })
  const home = (): HomeData => {
    const roots = entries().filter((deck) => deck.parentId === null)
    return {
      decks: roots.map((deck) => ({ ...deck, subdecks: 0 })),
      dueTotal: roots.reduce((sum, deck) => sum + deck.due, 0),
      suggestedDeckId: roots.find((deck) => deck.due > 0)?.id ?? null,
      studiedCards: data.studiedCards,
      studiedMinutes: data.studiedMinutes,
      totalCards: roots.reduce((sum, deck) => sum + deck.cards, 0),
    }
  }
  const deckNamed = (deckId: number) => data.decks.find((deck) => deck.id === deckId)?.name
  const groupsIn = (deckId: number): CardGroup[] => {
    const name = deckNamed(deckId)
    return name === undefined
      ? []
      : data.groups.filter((each) => each.deck === name || each.deck.startsWith(`${name}::`))
  }
  /** The ways one sample deck can be filed: what it was given, else its subdecks or one list. */
  const filingOf = (deckId: number): SampleFiling => {
    const given = data.filing[deckId]
    if (given !== undefined) return given
    const name = deckNamed(deckId) ?? ''
    const kind = data.decks.some((deck) => deck.name.startsWith(`${name}::`)) ? 'subdeck' : 'none'
    return { auto: kind, choices: [{ id: kind, kind, name: null, fits: kind === 'subdeck' }] }
  }
  /** The folders one way of filing gives a group; none means the group has no folder. */
  const pathsOf = (deckId: number, grouping: string, each: CardGroup): string[][] => {
    const choice = filingOf(deckId).choices.find((found) => found.id === grouping)
    if (choice === undefined || choice.kind === 'none') return []
    if (choice.kind === 'subdeck') {
      const below = each.deck.split('::').slice((deckNamed(deckId) ?? '').split('::').length)
      return below.length > 0 ? [below] : []
    }
    if (choice.kind === 'type') return [[TYPE_FOLDERS[each.kind]]]
    if (choice.kind === 'tag') {
      const prefix = `${(choice.name ?? '').toLowerCase()}::`
      return (data.tags[each.key] ?? [])
        .filter((tag) => tag.toLowerCase().startsWith(prefix))
        .map((tag) => tag.slice(prefix.length).split('::'))
    }
    return choice.paths?.[each.key] ?? []
  }
  const inFolder = (paths: string[][], path: readonly string[]): boolean =>
    path.length === 1 && path[0] === OTHER
      ? paths.length === 0
      : paths.some((each) => path.every((part, index) => each[index] === part))
  const keysInFolder = (deckId: number, grouping: string, path: readonly string[]): string[] =>
    groupsIn(deckId)
      .filter((each) => inFolder(pathsOf(deckId, grouping, each), path))
      .map((each) => each.key)
  const cardsOf = (groups: readonly CardGroup[]) =>
    groups.reduce((sum, each) => sum + each.cardIds.length, 0)
  const groupings = (deckId: number): GroupingsData => {
    const groups = groupsIn(deckId)
    const filing = filingOf(deckId)
    return {
      deckId,
      cards: cardsOf(groups),
      auto: filing.auto,
      choices: filing.choices.map((choice) => {
        // The sample's subdecks hold more than its few groups, so they count as a whole.
        const whole = choice.kind === 'subdeck'
        const filed = groups.filter((each) => whole || pathsOf(deckId, choice.id, each).length > 0)
        const tops = new Set(
          filed.flatMap((each) => pathsOf(deckId, choice.id, each).map((path) => path[0])),
        )
        const name = deckNamed(deckId) ?? ''
        const subdecks = data.decks.filter(
          (deck) =>
            deck.name.startsWith(`${name}::`) && !deck.name.slice(name.length + 2).includes('::'),
        ).length
        return {
          id: choice.id,
          kind: choice.kind,
          name: choice.name,
          folders: whole ? subdecks : tops.size,
          covered: cardsOf(filed),
          total: cardsOf(groups),
          score: choice.fits ? 0.9 : 0.3,
          fits: choice.fits,
          same: choice.same ?? [],
        }
      }),
    }
  }
  const groupFolders = (deckId: number, grouping: string, path: readonly string[]) => {
    const names: string[] = []
    for (const each of groupsIn(deckId)) {
      for (const found of pathsOf(deckId, grouping, each)) {
        const name = found[path.length]
        if (inFolder([found], path) && name !== undefined && !names.includes(name)) {
          names.push(name)
        }
      }
    }
    const folderAt = (inner: string[]): GroupFolder => {
      const members = keysInFolder(deckId, grouping, inner).map(groupOf)
      const groups = members.filter((each) => each !== undefined)
      const below = new Set(
        groups.flatMap((each) =>
          pathsOf(deckId, grouping, each)
            .filter((found) => inFolder([found], inner) && found.length > inner.length)
            .map((found) => found[inner.length]),
        ),
      )
      return {
        path: inner,
        cards: cardsOf(groups),
        active: cardsOf(groups.filter((each) => !isOff(each))),
        folders: below.size,
      }
    }
    const folders = names.map((name) => folderAt([...path, name]))
    const rest = folderAt([OTHER])
    if (path.length === 0 && folders.length > 0 && rest.cards > 0) folders.push(rest)
    return { folders }
  }
  const scoped = (filter: CardFilter): Set<string> | null => {
    const scope = filter.scope ?? null
    if (scope === null) return null
    if (scope.kind === 'problems') {
      return new Set(
        Object.entries(data.problems)
          .filter(([, reason]) => scope.reason === null || reason === scope.reason)
          .map(([key]) => key),
      )
    }
    if (scope.kind === 'group') {
      return new Set(keysInFolder(scope.deckId, scope.grouping, scope.path))
    }
    if (data.pack === null || data.pack.key !== scope.pack) return new Set()
    if (scope.kind === 'outside') return new Set(data.pack.outside)
    return new Set(
      data.pack.lessons
        .filter((lesson) => scope.sessionIds.includes(lesson.id))
        .flatMap((lesson) => lesson.groups),
    )
  }
  const hasTag = (key: string, tag: string): boolean =>
    (data.tags[key] ?? []).some((each) => {
      const lower = each.toLowerCase()
      return lower === tag.toLowerCase() || lower.startsWith(`${tag.toLowerCase()}::`)
    })
  const matching = (filter: CardFilter): CardGroup[] => {
    const words = filter.text.toLowerCase()
    const deckName = data.decks.find((deck) => deck.id === filter.deckId)?.name
    const scope = scoped(filter)
    const tag = filter.tag ?? null
    return data.groups.filter(
      (each) =>
        (words === '' || `${each.question} ${each.answer}`.toLowerCase().includes(words)) &&
        (filter.kind === 'all' || each.kind === filter.kind) &&
        (deckName === undefined ||
          each.deck === deckName ||
          each.deck.startsWith(`${deckName}::`)) &&
        (scope === null || scope.has(each.key)) &&
        (tag === null || hasTag(each.key, tag)) &&
        (filter.state === 'all' ||
          (filter.state === 'due'
            ? each.due > 0
            : filter.state === 'missed' || filter.state === 'flagged'
              ? (filter.state === 'missed' ? data.missed : data.flagged).includes(each.key)
              : (each.states[filter.state] ?? 0) > 0)),
    )
  }
  const search = (query: CardQuery): GroupResults => {
    const matches = matching(query)
    return {
      totalGroups: matches.length,
      totalCards: matches.reduce((sum, each) => sum + each.cardIds.length, 0),
      complete: true,
      groups: matches.slice(0, query.limit),
    }
  }
  const isOff = (each: CardGroup): boolean => (each.states.suspended ?? 0) === each.cardIds.length
  /** Turn whole groups on or off; returns how many cards changed. */
  const setGroups = (keys: Iterable<string>, on: boolean): number => {
    const wanted = new Set(keys)
    let changed = 0
    data.groups = data.groups.map((each) => {
      if (!wanted.has(each.key) || isOff(each) === !on) return each
      changed += each.cardIds.length
      return on
        ? { ...each, states: { review: each.cardIds.length }, due: 0 }
        : { ...each, states: { suspended: each.cardIds.length }, due: 0 }
    })
    return changed
  }
  const groupOf = (key: string) => data.groups.find((each) => each.key === key)
  const countsOf = (keys: readonly string[]) => {
    const groups = keys.map(groupOf).filter((each) => each !== undefined)
    return {
      cards: groups.reduce((sum, each) => sum + each.cardIds.length, 0),
      active: groups.reduce((sum, each) => sum + (isOff(each) ? 0 : each.cardIds.length), 0),
      due: groups.reduce((sum, each) => sum + each.due, 0),
    }
  }
  const packData = (pack: SamplePack): PackData => ({
    key: pack.key,
    name: pack.name,
    start: '2026-10-26',
    end: '2026-12-11',
    weeks: pack.weeks,
    sessions: pack.lessons.map((lesson, order) => ({
      id: lesson.id,
      week: lesson.week,
      order,
      title: lesson.title,
      kind: 'lab',
      available: lesson.available,
      taught: lesson.taught,
      ...countsOf(lesson.groups),
    })),
    outside: countsOf(pack.outside),
    listedNotes: 240,
    foundNotes: 236,
  })
  const tagTree = (): TagEntry[] => {
    const totals = new Map<string, TagEntry>()
    for (const each of data.groups) {
      const seen = new Set<string>()
      for (const tag of data.tags[each.key] ?? []) {
        const parts = tag.split('::')
        parts.forEach((_, index) => {
          const name = parts.slice(0, index + 1).join('::')
          if (seen.has(name)) return
          seen.add(name)
          const entry = totals.get(name) ?? { name, notes: 0, cards: 0, active: 0 }
          totals.set(name, {
            name,
            notes: entry.notes + each.noteIds.length,
            cards: entry.cards + each.cardIds.length,
            active: entry.active + (isOff(each) ? 0 : each.cardIds.length),
          })
        })
      }
    }
    return [...totals.values()].sort((a, b) => a.name.localeCompare(b.name))
  }
  const checkUp = (): CheckUp => {
    const byReason = new Map<ProblemReason, { cards: number; on: number }>()
    for (const [key, reason] of Object.entries(data.problems)) {
      const found = groupOf(key)
      if (found === undefined) continue
      const entry = byReason.get(reason) ?? { cards: 0, on: 0 }
      byReason.set(reason, {
        cards: entry.cards + found.cardIds.length,
        on: entry.on + (isOff(found) ? 0 : found.cardIds.length),
      })
    }
    const reasons = [...byReason.entries()].map(([reason, each]) => ({ reason, ...each }))
    return {
      reasons,
      cards: reasons.reduce((sum, each) => sum + each.cards, 0),
      on: reasons.reduce((sum, each) => sum + each.on, 0),
      mediaIncomplete: false,
    }
  }
  const detail = (noteIds: number[]): GroupDetail => {
    const found = data.groups.find((each) => each.noteIds.includes(noteIds[0] ?? -1))
    if (found === undefined) throw new BridgeFailure('CardSearchError', 'Those cards are gone.')
    const perCopy = Math.round(found.cardIds.length / found.copies)
    const labels = found.kind === 'picture' ? found.answer.split(', ') : []
    const states = Object.entries(found.states).flatMap(([state, count]) =>
      Array.from({ length: count }, () => state as CardState),
    )
    return {
      noteType:
        found.kind === 'picture' ? 'Cadaver Anatomy' : found.kind === 'cloze' ? 'Cloze' : 'Basic',
      shape:
        found.kind === 'picture'
          ? 'picture'
          : found.kind === 'cloze'
            ? 'cloze'
            : perCopy === 2
              ? 'both-ways'
              : 'front-back',
      fields: [
        { name: 'Front', text: found.question },
        { name: 'Back', text: found.answer },
      ],
      cards: found.cardIds.slice(0, 300).map((id, index) => ({
        id,
        noteId: found.noteIds[0] ?? 0,
        label: labels[index] ?? '',
        state: states[index] ?? 'new',
        due: false,
      })),
      totalCards: found.cardIds.length,
      tags: data.tags[found.key] ?? [],
      decks: [found.deck],
    }
  }
  const keysWithNotes = (noteIds: readonly number[]): string[] =>
    data.groups
      .filter((each) => each.noteIds.some((id) => noteIds.includes(id)))
      .map((each) => each.key)
  const cleanTag = (tag: string): string => tag.trim().split(/\s+/).join('_')
  const retag = (keys: readonly string[], add: readonly string[], remove: readonly string[]) => {
    for (const key of keys) {
      const kept = (data.tags[key] ?? []).filter((tag) => !remove.map(cleanTag).includes(tag))
      data.tags = { ...data.tags, [key]: [...new Set([...kept, ...add.map(cleanTag)])] }
    }
  }
  const pace = (deckId: number): Pace =>
    paces.get(deckId) ?? {
      deckId,
      presetName: 'Default',
      otherDecksSharing: 2,
      newPerDay: 20,
      reviewsPerDay: 200,
      retention: 0.9,
      limits: { maxPerDay: 9999, minRetention: 0.7, maxRetention: 0.99 },
    }

  return {
    home: () => pause(home()),
    decks: () => pause(decksData()),
    deckTree: () => pause({ decks: entries() }),
    switchDeck: (deckId, on, withSubdecks) => {
      const target = data.decks.find((deck) => deck.id === deckId)
      if (target === undefined)
        return Promise.reject(new BridgeFailure('DeckError', 'No such deck.'))
      const undo = step(`Turn ${on ? 'on' : 'off'} ${target.name.split('::').at(-1) ?? ''}`)
      let changed = 0
      data.decks = data.decks.map((deck) => {
        const inside =
          deck.id === deckId || (withSubdecks && deck.name.startsWith(`${target.name}::`))
        if (!inside || deck.cards === undefined) return deck
        changed += on ? (deck.off ?? 0) : deck.cards - (deck.off ?? 0)
        return { ...deck, off: on ? 0 : deck.cards }
      })
      return pause({ deckId, on, changed, undo })
    },
    onlyThis: (target) => {
      const lesson = data.decks.find((deck) => deck.id === target.deckId)
      if (lesson === undefined) {
        return Promise.reject(new BridgeFailure('DeckError', 'No such deck.'))
      }
      const course = lesson.name.split('::')[0] ?? lesson.name
      if (target.kind === 'deck' && !lesson.name.includes('::')) {
        return Promise.reject(
          new BridgeFailure('DeckError', 'This is a whole deck already; pick a lesson inside it.'),
        )
      }
      const inCourse = (name: string) => name === course || name.startsWith(`${course}::`)
      const keep =
        target.kind === 'deck'
          ? (name: string) => name === lesson.name || name.startsWith(`${lesson.name}::`)
          : () => false
      const title =
        target.kind === 'deck' ? (lesson.name.split('::').at(-1) ?? '') : (target.path.at(-1) ?? '')
      const undo = step(`Turn on only ${title}`)
      let off = 0
      let on = 0
      data.decks = data.decks.map((deck) => {
        if (!inCourse(deck.name) || deck.cards === undefined) return deck
        if (keep(deck.name)) {
          on += deck.off ?? 0
          return { ...deck, off: 0 }
        }
        off += deck.cards - (deck.off ?? 0)
        return { ...deck, off: deck.cards }
      })
      if (target.kind === 'folder') {
        const wanted = new Set(keysInFolder(target.deckId, target.grouping, target.path))
        const others = groupsIn(target.deckId)
          .map((each) => each.key)
          .filter((key) => !wanted.has(key))
        off += setGroups(others, false)
        on += setGroups(wanted, true)
      }
      return pause({ off, on, undo })
    },
    searchCards: (query) => pause(search(query)),
    actOnSearch: (filter, action, tagName) => {
      const matches = matching(filter)
      if (matches.length === 0) {
        return Promise.reject(new BridgeFailure('BridgeError', 'No cards match.'))
      }
      const keys = matches.map((each) => each.key)
      const cards = matches.reduce((sum, each) => sum + each.cardIds.length, 0)
      const tagging = (name: string): number => {
        retag(keys, action === 'addTag' ? [name] : [], action === 'removeTag' ? [name] : [])
        return matches.reduce((sum, each) => sum + each.noteIds.length, 0)
      }
      const undo = step(
        action === 'suspend' || action === 'unsuspend'
          ? `Turn ${action === 'suspend' ? 'off' : 'on'} ${matches.length} search results`
          : 'Change tags',
      )
      const changed =
        action === 'suspend' || action === 'unsuspend'
          ? setGroups(keys, action === 'unsuspend')
          : tagging(tagName ?? '')
      return pause({ groups: matches.length, cards, changed, undo })
    },
    groupDetail: (noteIds) => {
      try {
        return pause(detail(noteIds))
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('Something went wrong.'))
      }
    },
    tagTree: () => pause({ tags: tagTree() }),
    switchTag: (tag, on) => {
      const undo = step(`Turn ${on ? 'on' : 'off'} ${tag.split('::').at(-1) ?? tag}`)
      const keys = data.groups.filter((each) => hasTag(each.key, tag)).map((each) => each.key)
      return pause({ changed: setGroups(keys, on), undo })
    },
    editTags: (noteIds, add, remove) => {
      const keys = keysWithNotes(noteIds)
      const before = data.tags
      retag(keys, add, remove)
      undoStep = {
        label: 'Change tags',
        restore: () => {
          data.tags = before
        },
      }
      return pause({
        tags: [...new Set(keys.flatMap((key) => data.tags[key] ?? []))].sort(),
        undo: undoStep.label,
      })
    },
    noteTags: (noteIds) => {
      const groups = keysWithNotes(noteIds)
        .map(groupOf)
        .filter((each) => each !== undefined)
      const counts = new Map<string, number>()
      for (const each of groups) {
        for (const tag of data.tags[each.key] ?? []) {
          counts.set(tag, (counts.get(tag) ?? 0) + each.noteIds.length)
        }
      }
      return pause({
        notes: groups.reduce((sum, each) => sum + each.noteIds.length, 0),
        tags: [...counts.entries()]
          .map(([name, notes]) => ({ name, notes }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      })
    },
    noteCounts: (noteIds) => {
      const groups = keysWithNotes(noteIds)
        .map(groupOf)
        .filter((each) => each !== undefined)
      return pause({
        notes: groups.reduce((sum, each) => sum + each.noteIds.length, 0),
        cards: cardsOf(groups),
      })
    },
    deleteNotes: (noteIds) => {
      const keys = keysWithNotes(noteIds)
      const gone = data.groups.filter((each) => keys.includes(each.key))
      if (gone.length === 0) {
        return Promise.reject(new BridgeFailure('ActionError', 'Those cards are already gone.'))
      }
      const before = data.groups
      const notes = gone.reduce((sum, each) => sum + each.noteIds.length, 0)
      data.groups = data.groups.filter((each) => !keys.includes(each.key))
      undoStep = {
        label: `Delete ${notes} ${notes === 1 ? 'note' : 'notes'}`,
        restore: () => {
          data.groups = before
        },
      }
      return pause({ notes, cards: cardsOf(gone), undo: undoStep.label })
    },
    moveCards: (cardIds, deckId) => {
      const deck = data.decks.find((each) => each.id === deckId)
      if (deck === undefined) {
        return Promise.reject(new BridgeFailure('ActionError', 'No such deck.'))
      }
      const before = data.groups
      let moved = 0
      data.groups = data.groups.map((each) => {
        if (!each.cardIds.some((id) => cardIds.includes(id)) || each.deck === deck.name) {
          return each
        }
        moved += each.cardIds.length
        return { ...each, deck: deck.name }
      })
      undoStep = {
        label: `Move cards to ${deck.name.split('::').at(-1) ?? deck.name}`,
        restore: () => {
          data.groups = before
        },
      }
      return pause({ moved, deckName: deck.name, undo: undoStep.label })
    },
    undoChange: (label) => {
      if (undoStep === null || undoStep.label !== label) {
        return Promise.reject(
          new BridgeFailure(
            'ActionError',
            "Something else changed after that, so it can't be undone from here.",
          ),
        )
      }
      undoStep.restore()
      undoStep = null
      return pause({})
    },
    checkUp: () => pause(checkUp()),
    cleanUp: () => {
      const undo = step('Clean up cards')
      const suspended = setGroups(Object.keys(data.problems), false)
      return pause({ suspended, byReason: {}, undo })
    },
    restoreCards: (cardIds) => {
      const keys = data.groups
        .filter((each) => each.cardIds.some((id) => cardIds.includes(id)))
        .map((each) => each.key)
      const undo = step('Turn cards back on')
      data.problems = Object.fromEntries(
        Object.entries(data.problems).filter(([key]) => !keys.includes(key)),
      )
      return pause({ restored: setGroups(keys, true), undo })
    },
    curriculum: () => pause({ packs: data.pack === null ? [] : [packData(data.pack)] }),
    switchSessions: (pack, sessionIds, on) => {
      if (data.pack === null || data.pack.key !== pack) {
        return Promise.reject(new BridgeFailure('CurriculumError', 'No such pack.'))
      }
      const keys = data.pack.lessons
        .filter((lesson) => sessionIds.includes(lesson.id))
        .flatMap((lesson) => lesson.groups)
      const undo = step(`Turn ${on ? 'on' : 'off'} ${sessionIds.length} lessons`)
      return pause({ changed: setGroups(keys, on), undo })
    },
    switchOutside: (pack, on) => {
      if (data.pack === null || data.pack.key !== pack) {
        return Promise.reject(new BridgeFailure('CurriculumError', 'No such pack.'))
      }
      const undo = step(`Turn ${on ? 'on' : 'off'} cards not in the objectives`)
      return pause({ changed: setGroups(data.pack.outside, on), undo })
    },
    groupings: (deckId) => pause(groupings(deckId)),
    groupFolders: (deckId, grouping, path) => pause(groupFolders(deckId, grouping, path)),
    switchFolder: (deckId, grouping, path, on) => {
      const undo = step(`Turn ${on ? 'on' : 'off'} ${path.at(-1) ?? ''}`)
      return pause({ changed: setGroups(keysInFolder(deckId, grouping, path), on), undo })
    },
    importPack: () => {
      const pack = data.pack ?? sampleData().pack
      if (pack === null) return Promise.reject(new BridgeFailure('cancelled', 'No file chosen.'))
      data.pack = pack
      return pause(packData(pack))
    },
    removePack: () => {
      data.pack = null
      return pause({})
    },
    readPace: (deckId) => pause(pace(deckId)),
    savePace: (input: PaceInput) => {
      const saved = { ...pace(input.deckId), ...input }
      paces.set(input.deckId, saved)
      return pause(saved)
    },
    addCard: (input: NewCardInput) => {
      const deck = data.decks.find((each) => each.id === input.deckId)
      if (deck === undefined) return Promise.reject(new BridgeFailure('deck', 'No such deck.'))
      const duplicate = data.groups.some((each) => each.question === input.front.trim())
      if (duplicate && !input.allowDuplicate) {
        return Promise.reject(
          new BridgeFailure('duplicate', 'A card with this question already exists.'),
        )
      }
      nextNote += 1
      return pause({ noteId: nextNote, deckName: deck.name })
    },
    setSuspended: (cardIds, suspended) =>
      pause({
        cardIds,
        suspended,
        states: Object.fromEntries(cardIds.map((id) => [id, suspended ? 'suspended' : 'review'])),
      }),
    study: () => pause({}),
    openBrowser: () => pause({}),
    openDeckOptions: () => pause({}),
    openPreferences: () => pause({}),
    importDeck: () => pause({}),
    openAnkiAdd: () => pause({}),
    setClassicHome: () => pause({}),
    revertPreview: () => pause({ cards: 214, notes: 9, presets: 1, records: 4, packs: 1 }),
    revertAll: () => pause({ cards: 214, notes: 9, presets: 1, records: 4, packs: 1 }),
    finishRevert: () => pause({}),
    updateStatus: () => pause({ ...updates }),
    setAutoUpdate: (on) => {
      updates.auto = on
      return pause({ ...updates })
    },
    checkUpdate: () => {
      updates.checkedAt = Math.floor(Date.now() / 1000)
      updates.latest = updates.version
      return new Promise((resolve) => setTimeout(() => resolve({ ...updates }), 900))
    },
  }
}
