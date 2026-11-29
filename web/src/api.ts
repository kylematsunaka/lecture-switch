import type { Bridge } from './bridge'
import type {
  AddedCard,
  CardKind,
  CardStateFilter,
  Changed,
  CheckUp,
  CleanResult,
  CurriculumData,
  DeckTreeData,
  DecksData,
  DeleteResult,
  GroupDetail,
  GroupFoldersData,
  GroupingsData,
  GroupKindFilter,
  GroupResults,
  HomeData,
  MoveResult,
  NoteCounts,
  NoteTags,
  OnlyThisResult,
  OnlyThisTarget,
  Pace,
  PackData,
  PictureInput,
  RevertCounts,
  SearchAction,
  SearchActionResult,
  SearchScope,
  SwitchResult,
  TagEdit,
  TagTreeData,
  UpdateStatus,
} from './types'

/** What to search for and where: a deck, a tag, or a scope, each optional. */
export interface CardFilter {
  text: string
  state: CardStateFilter
  kind: GroupKindFilter
  deckId: number | null
  tag?: string | null
  scope?: SearchScope | null
}

export interface CardQuery extends CardFilter {
  limit: number
}

export interface NewCardInput {
  kind: CardKind
  deckId: number
  front: string
  back: string
  tags: string
  allowDuplicate: boolean
  picture: PictureInput | null
}

export interface PaceInput {
  deckId: number
  newPerDay: number
  reviewsPerDay: number
  retention: number | null
}

/** Every request the screen makes, named for what it does. */
export interface Api {
  home: () => Promise<HomeData>
  decks: () => Promise<DecksData>
  deckTree: () => Promise<DeckTreeData>
  switchDeck: (deckId: number, on: boolean, withSubdecks: boolean) => Promise<SwitchResult>
  searchCards: (query: CardQuery) => Promise<GroupResults>
  /** One action on everything a search finds, not only the rows shown. */
  actOnSearch: (
    filter: CardFilter,
    action: SearchAction,
    tagName?: string,
  ) => Promise<SearchActionResult>
  groupDetail: (noteIds: number[], cardIds: number[] | null) => Promise<GroupDetail>
  tagTree: () => Promise<TagTreeData>
  switchTag: (tag: string, on: boolean) => Promise<Changed>
  editTags: (noteIds: number[], add: string[], remove: string[]) => Promise<TagEdit>
  /** The tags on these notes, each with how many of them carry it. */
  noteTags: (noteIds: number[]) => Promise<NoteTags>
  /** What deleting these notes would remove. */
  noteCounts: (noteIds: number[]) => Promise<NoteCounts>
  /** Deletes notes and every card made from them. One undo step in Anki. */
  deleteNotes: (noteIds: number[]) => Promise<DeleteResult>
  moveCards: (cardIds: number[], deckId: number) => Promise<MoveResult>
  /** Takes back the change called `label`, if nothing else has changed since. */
  undoChange: (label: string) => Promise<unknown>
  checkUp: () => Promise<CheckUp>
  cleanUp: () => Promise<CleanResult>
  restoreCards: (cardIds: number[]) => Promise<{ restored: number; undo: string | null }>
  curriculum: () => Promise<CurriculumData>
  switchSessions: (pack: string, sessionIds: string[], on: boolean) => Promise<Changed>
  switchOutside: (pack: string, on: boolean) => Promise<Changed>
  /** The ways one deck can be filed into folders, scored, and the one it opens with. */
  groupings: (deckId: number, weeks: boolean) => Promise<GroupingsData>
  /** The folders directly inside `path` under one grouping of one deck. */
  groupFolders: (deckId: number, grouping: string, path: string[]) => Promise<GroupFoldersData>
  switchFolder: (deckId: number, grouping: string, path: string[], on: boolean) => Promise<Changed>
  /** Turn on one lesson or folder and turn off the rest of its deck, as one undo step. */
  onlyThis: (target: OnlyThisTarget) => Promise<OnlyThisResult>
  /** Opens Anki's file chooser; rejects with code "cancelled" if none is picked. */
  importPack: () => Promise<PackData>
  removePack: (key: string) => Promise<unknown>
  readPace: (deckId: number) => Promise<Pace>
  savePace: (input: PaceInput) => Promise<Pace>
  addCard: (input: NewCardInput) => Promise<AddedCard>
  setSuspended: (cardIds: number[], suspended: boolean) => Promise<unknown>
  study: (deckId: number) => Promise<unknown>
  openBrowser: (noteIds: number[]) => Promise<unknown>
  openDeckOptions: (deckId: number) => Promise<unknown>
  openPreferences: () => Promise<unknown>
  importDeck: () => Promise<unknown>
  openAnkiAdd: () => Promise<unknown>
  setClassicHome: (classic: boolean) => Promise<unknown>
  /** What Revert would take back. Reads the whole collection, so it can take a moment. */
  revertPreview: () => Promise<RevertCounts>
  /** Take back what Lecture Switch did to the collection and delete its packs and settings. */
  revertAll: () => Promise<RevertCounts>
  /** After the screen has cleared its own storage: show Anki's deck list, and remove the add-on. */
  finishRevert: (removeAddon: boolean) => Promise<unknown>
  updateStatus: () => Promise<UpdateStatus>
  setAutoUpdate: (on: boolean) => Promise<UpdateStatus>
  /** Read the release feed now; answers once it has, with a download done if there was one. */
  checkUpdate: () => Promise<UpdateStatus>
}

export function createApi(bridge: Bridge): Api {
  return {
    home: () => bridge.call('home'),
    decks: () => bridge.call('decks'),
    deckTree: () => bridge.call('deckTree'),
    switchDeck: (deckId, on, withSubdecks) =>
      bridge.call('switchDeck', { deckId, on, withSubdecks }),
    searchCards: (query) => bridge.call('searchCards', { ...query }),
    actOnSearch: (filter, action, tagName) =>
      bridge.call('actOnSearch', {
        ...filter,
        action,
        ...(tagName === undefined ? {} : { tagName }),
      }),
    groupDetail: (noteIds, cardIds) => bridge.call('groupDetail', { noteIds, cardIds }),
    tagTree: () => bridge.call('tagTree'),
    switchTag: (tag, on) => bridge.call('switchTag', { tag, on }),
    editTags: (noteIds, add, remove) => bridge.call('editTags', { noteIds, add, remove }),
    noteTags: (noteIds) => bridge.call('noteTags', { noteIds }),
    noteCounts: (noteIds) => bridge.call('noteCounts', { noteIds }),
    deleteNotes: (noteIds) => bridge.call('deleteNotes', { noteIds }),
    moveCards: (cardIds, deckId) => bridge.call('moveCards', { cardIds, deckId }),
    undoChange: (label) => bridge.call('undoChange', { label }),
    checkUp: () => bridge.call('checkUp'),
    cleanUp: () => bridge.call('cleanUp'),
    restoreCards: (cardIds) => bridge.call('restoreCards', { cardIds }),
    curriculum: () => bridge.call('curriculum'),
    switchSessions: (pack, sessionIds, on) =>
      bridge.call('switchSessions', { pack, sessionIds, on }),
    switchOutside: (pack, on) => bridge.call('switchOutside', { pack, on }),
    groupings: (deckId, weeks) => bridge.call('groupings', { deckId, weeks }),
    groupFolders: (deckId, grouping, path) =>
      bridge.call('groupFolders', { deckId, grouping, path }),
    switchFolder: (deckId, grouping, path, on) =>
      bridge.call('switchFolder', { deckId, grouping, path, on }),
    onlyThis: (target) => bridge.call('onlyThis', { ...target }),
    importPack: () => bridge.call('importPack'),
    removePack: (key) => bridge.call('removePack', { key }),
    readPace: (deckId) => bridge.call('readPace', { deckId }),
    savePace: (input) => bridge.call('savePace', { ...input }),
    addCard: (input) => bridge.call('addCard', { ...input }),
    setSuspended: (cardIds, suspended) => bridge.call('setSuspended', { cardIds, suspended }),
    study: (deckId) => bridge.call('study', { deckId }),
    openBrowser: (noteIds) => bridge.call('openBrowser', { noteIds }),
    openDeckOptions: (deckId) => bridge.call('openDeckOptions', { deckId }),
    openPreferences: () => bridge.call('openPreferences'),
    importDeck: () => bridge.call('importDeck'),
    openAnkiAdd: () => bridge.call('openAnkiAdd'),
    setClassicHome: (classic) => bridge.call('setClassicHome', { classic }),
    revertPreview: () => bridge.call('revertPreview'),
    revertAll: () => bridge.call('revertAll'),
    finishRevert: (removeAddon) => bridge.call('finishRevert', { removeAddon }),
    updateStatus: () => bridge.call('updateStatus'),
    setAutoUpdate: (on) => bridge.call('setAutoUpdate', { on }),
    checkUpdate: () => bridge.call('checkUpdate'),
  }
}
