import type { Bridge } from './bridge'
import type {
  AddedCard,
  CardKind,
  CardResults,
  CardStateFilter,
  DecksData,
  HomeData,
  Pace,
} from './types'

export interface CardQuery {
  text: string
  state: CardStateFilter
  deckId: number | null
  limit: number
}

export interface NewCardInput {
  kind: CardKind
  deckId: number
  front: string
  back: string
  tags: string
  allowDuplicate: boolean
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
  searchCards: (query: CardQuery) => Promise<CardResults>
  readPace: (deckId: number) => Promise<Pace>
  savePace: (input: PaceInput) => Promise<Pace>
  addCard: (input: NewCardInput) => Promise<AddedCard>
  setSuspended: (cardIds: number[], suspended: boolean) => Promise<unknown>
  study: (deckId: number) => Promise<unknown>
  openBrowser: (noteId: number) => Promise<unknown>
  openDeckOptions: (deckId: number) => Promise<unknown>
  openPreferences: () => Promise<unknown>
  importDeck: () => Promise<unknown>
  openAnkiAdd: () => Promise<unknown>
  setClassicHome: (classic: boolean) => Promise<unknown>
}

export function createApi(bridge: Bridge): Api {
  return {
    home: () => bridge.call('home'),
    decks: () => bridge.call('decks'),
    searchCards: (query) => bridge.call('searchCards', { ...query }),
    readPace: (deckId) => bridge.call('readPace', { deckId }),
    savePace: (input) => bridge.call('savePace', { ...input }),
    addCard: (input) => bridge.call('addCard', { ...input }),
    setSuspended: (cardIds, suspended) => bridge.call('setSuspended', { cardIds, suspended }),
    study: (deckId) => bridge.call('study', { deckId }),
    openBrowser: (noteId) => bridge.call('openBrowser', { noteId }),
    openDeckOptions: (deckId) => bridge.call('openDeckOptions', { deckId }),
    openPreferences: () => bridge.call('openPreferences'),
    importDeck: () => bridge.call('importDeck'),
    openAnkiAdd: () => bridge.call('openAnkiAdd'),
    setClassicHome: (classic) => bridge.call('setClassicHome', { classic }),
  }
}
