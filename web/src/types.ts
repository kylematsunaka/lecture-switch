// The shapes Python sends, defined once in src/lecture_switch/bridge.py
// (home_message, cards_message, pace_message, _decks).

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

export interface DeckOption {
  id: number
  name: string
}

export interface DecksData {
  decks: DeckOption[]
  currentDeckId: number | null
}

export const CARD_STATES = ['all', 'due', 'new', 'suspended'] as const
export type CardStateFilter = (typeof CARD_STATES)[number]

export interface CardSummary {
  cardId: number
  noteId: number
  deck: string
  question: string
  answer: string
  image: string | null
  state: 'new' | 'learning' | 'review' | 'suspended' | 'buried'
}

export interface CardResults {
  total: number
  cards: CardSummary[]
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

export interface AddedCard {
  noteId: number
  deckName: string
}
