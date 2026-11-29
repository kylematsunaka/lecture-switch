// The shapes Python sends, defined once in src/lecture_switch/bridge.py
// (home_message, deck_tree_message, groups_message, detail_message,
// tags_message, pack_message, choices_message, folders_message, pace_message,
// _decks, _check_up).

export interface DeckDue {
  id: number
  name: string
  new: number
  learning: number
  review: number
  due: number
  subdecks: number
}

export interface HomeData {
  decks: DeckDue[]
  dueTotal: number
  suggestedDeckId: number | null
  studiedCards: number
  studiedMinutes: number
  totalCards: number
}

/** One deck, parents before children. Due counts include subdecks and Anki's limits. */
export interface DeckEntry {
  id: number
  name: string
  parentId: number | null
  filtered: boolean
  new: number
  learning: number
  review: number
  due: number
  /** Cards in this deck alone, and how many of them aren't suspended. */
  ownCards: number
  ownActive: number
  /** The same, subdecks included. */
  cards: number
  active: number
}

export interface DeckTreeData {
  decks: DeckEntry[]
}

/**
 * A change Anki can take back: `undo` names its step in Anki's undo list, or is
 * null when the change made no step (nothing changed).
 */
export interface Changed {
  changed: number
  undo: string | null
}

export interface SwitchResult extends Changed {
  deckId: number
  on: boolean
}

/** One lesson or folder turned on and the rest of its deck turned off. */
export interface OnlyThisResult {
  off: number
  on: number
  undo: string
}

export type OnlyThisTarget =
  | { kind: 'deck'; deckId: number }
  | { kind: 'folder'; deckId: number; grouping: string; path: string[] }

export interface DeckOption {
  id: number
  name: string
}

export interface DecksData {
  decks: DeckOption[]
  currentDeckId: number | null
}

export const CARD_STATES = [
  'all',
  'due',
  'learning',
  'new',
  'review',
  'missed',
  'flagged',
  'buried',
  'suspended',
] as const
export type CardStateFilter = (typeof CARD_STATES)[number]

export const GROUP_KINDS = ['all', 'basic', 'cloze', 'picture'] as const
export type GroupKindFilter = (typeof GROUP_KINDS)[number]
export type GroupKind = Exclude<GroupKindFilter, 'all'>

export type CardState = 'new' | 'learning' | 'review' | 'suspended' | 'buried'

/** Cards a student would call one thing: a note's cards, an occlusion set, or exact copies. */
export interface CardGroup {
  key: string
  noteIds: number[]
  cardIds: number[]
  deck: string
  kind: GroupKind
  question: string
  answer: string
  image: string | null
  copies: number
  occlusion: boolean
  /** The first note's tags, as Anki stores them. */
  tags: string[]
  /** Days until the soonest card that is on comes up (0: today); null when none is scheduled. */
  nextIn: number | null
  /** The longest interval, in days. */
  interval: number
  /** Times forgotten after being learned, every card added up. */
  lapses: number
  reviews: number
  states: Partial<Record<CardState, number>>
  due: number
}

export interface GroupResults {
  totalGroups: number
  totalCards: number
  /** False when more notes matched than one search reads. */
  complete: boolean
  groups: CardGroup[]
}

/** One tag, or a parent that exists because a child does. Counts include its children. */
export interface TagEntry {
  name: string
  notes: number
  cards: number
  active: number
}

export interface TagTreeData {
  tags: TagEntry[]
}

/** Notes that exist among the ones asked about, and every card made from them. */
export interface NoteCounts {
  notes: number
  cards: number
}

/** The tags on a set of notes, each with how many of the notes carry it. */
export interface NoteTags {
  notes: number
  tags: { name: string; notes: number }[]
}

/** A change that can be taken back: `undo` names it in Anki's undo list. */
export interface Undoable {
  undo: string
}

export interface DeleteResult extends NoteCounts, Undoable {}

export interface MoveResult extends Undoable {
  moved: number
  deckName: string
}

export interface TagEdit extends Undoable {
  tags: string[]
}

export const GROUP_SHAPES = ['front-back', 'both-ways', 'many-ways', 'cloze', 'picture'] as const
export type GroupShape = (typeof GROUP_SHAPES)[number]

/** One card inside an opened row: the label or blank it asks, and its state. */
export interface CardLine {
  id: number
  noteId: number
  label: string
  state: CardState
  due: boolean
}

/** What an opened row shows: its type, sides, cards, tags and decks. */
export interface GroupDetail {
  noteType: string
  shape: GroupShape
  fields: { name: string; text: string }[]
  cards: CardLine[]
  totalCards: number
  tags: string[]
  decks: string[]
}

export const PROBLEM_REASONS = [
  'blank-front',
  'no-blank',
  'missing-picture',
  'no-answer',
  'extra-copy',
] as const
export type ProblemReason = (typeof PROBLEM_REASONS)[number]

/** Broken cards and extra copies found in the collection, and how many are still on. */
export interface CheckUp {
  reasons: { reason: ProblemReason; cards: number; on: number }[]
  cards: number
  on: number
  /** True when most pictures are missing: media hasn't downloaded yet. */
  mediaIncomplete: boolean
}

export interface CleanResult {
  suspended: number
  byReason: Partial<Record<ProblemReason, number>>
  undo: string | null
}

export interface PackWeek {
  week: number
  title: string
  start: string
}

export interface PackSession {
  id: string
  week: number
  order: number
  title: string
  kind: string
  available: string
  taught: boolean
  cards: number
  active: number
  due: number
}

/** An installed curriculum pack, matched against this collection. */
export interface PackData {
  key: string
  name: string
  start: string
  end: string
  weeks: PackWeek[]
  sessions: PackSession[]
  outside: { cards: number; active: number; due: number }
  listedNotes: number
  foundNotes: number
}

export interface CurriculumData {
  packs: PackData[]
}

export const GROUPING_KINDS = [
  'week',
  'subdeck',
  'tag',
  'field',
  'added',
  'type',
  'topic',
  'none',
] as const
export type GroupingKind = (typeof GROUPING_KINDS)[number]

/** One way to file a deck into folders, scored against that deck (fit.py). */
export interface GroupingChoice {
  /** "subdeck", "tag:<branch>", "field:<name>", "added", "type", "topic", "week" or "none". */
  id: string
  kind: GroupingKind
  /** The tag branch or the field; null for the rest. */
  name: string | null
  /** Folders at the top level, cards that get one, and cards in the deck. */
  folders: number
  covered: number
  total: number
  score: number
  fits: boolean
  /** Other groupings that make the same folders. */
  same: { kind: GroupingKind; name: string | null }[]
}

export interface GroupingsData {
  deckId: number
  cards: number
  /** The id of the choice the deck opens with. */
  auto: string
  choices: GroupingChoice[]
}

/** One folder of a grouping. A path ending in "__other__" holds the cards with no folder. */
export interface GroupFolder {
  path: string[]
  cards: number
  active: number
  /** Folders directly inside it. */
  folders: number
}

export interface GroupFoldersData {
  folders: GroupFolder[]
}

/** Cards a search is narrowed to, beyond a deck or a tag. */
export type SearchScope =
  | { kind: 'sessions'; pack: string; sessionIds: string[] }
  | { kind: 'outside'; pack: string }
  | { kind: 'problems'; reason: ProblemReason | null }
  | { kind: 'group'; deckId: number; grouping: string; path: string[] }

export const SEARCH_ACTIONS = ['suspend', 'unsuspend', 'addTag', 'removeTag'] as const
export type SearchAction = (typeof SEARCH_ACTIONS)[number]

export interface SearchActionResult extends Changed {
  groups: number
  cards: number
}

export interface Pace {
  deckId: number
  presetName: string
  otherDecksSharing: number
  newPerDay: number
  reviewsPerDay: number
  retention: number | null
  limits: { maxPerDay: number; minRetention: number; maxRetention: number }
}

export const CARD_KINDS = ['basic', 'cloze'] as const
export type CardKind = (typeof CARD_KINDS)[number]

export const PICTURE_SIDES = ['front', 'back'] as const
export type PictureSide = (typeof PICTURE_SIDES)[number]

/** A picture with its labels drawn in, as the Add tab sends it. */
export interface PictureInput {
  /** Base64, without a data: prefix. */
  data: string
  mime: 'image/png' | 'image/jpeg'
  side: PictureSide
  caption: string
}

export interface AddedCard {
  noteId: number
  deckName: string
}

/** What Settings > Revert would take back, or took back. */
export interface RevertCounts {
  /** Cards Lecture Switch turned off that are still off. */
  cards: number
  /** Notes carrying one of its tags. */
  notes: number
  /** Deck option presets whose daily limits it changed. */
  presets: number
  /** Its records in the collection. */
  records: number
  packs: number
}

/** The add-on's version and where its updates stand. */
export interface UpdateStatus {
  version: string
  auto: boolean
  /** Why this copy can't update itself (a development copy, an AnkiWeb copy), or null. */
  blocked: string | null
  checking: boolean
  /** Seconds since 1970 of the last check, or null. */
  checkedAt: number | null
  /** The version the feed named at the last check. */
  latest: string | null
  /** A download waiting for Anki to close. */
  pending: { version: string; notes: string } | null
  error: string | null
  /** The files are replaced; Anki needs a restart. */
  restart: boolean
}
