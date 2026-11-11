/**
 * An in-memory stand-in for Anki, for the development preview (`npm run dev`)
 * and for tests that want realistic behaviour rather than one canned answer.
 */

import type { Api, CardQuery, NewCardInput, PaceInput } from './api'
import { BridgeFailure } from './bridge'
import type { CardResults, CardSummary, DeckDue, DecksData, HomeData, Pace } from './types'

export interface SampleData {
  decks: DeckDue[]
  cards: CardSummary[]
  studiedCards: number
  studiedMinutes: number
}

export function sampleData(): SampleData {
  return {
    decks: [
      {
        id: 10,
        name: 'USU Official Anatomy Deck',
        new: 20,
        learning: 4,
        review: 61,
        due: 85,
        subdecks: 77,
      },
      { id: 20, name: 'MSK Week 1', new: 12, learning: 0, review: 9, due: 21, subdecks: 0 },
      { id: 30, name: 'Korean vocabulary', new: 0, learning: 0, review: 0, due: 0, subdecks: 3 },
    ],
    cards: [
      card(1, 'Upper limb', 'Roots of the brachial plexus', 'C5 to T1', 'review'),
      card(2, 'Upper limb', 'Nerve injured in a midshaft humerus fracture', 'Radial nerve', 'new'),
      card(3, 'Lower limb', 'Muscle that dorsiflexes the foot', 'Tibialis anterior', 'learning'),
      card(4, 'Lower limb', 'Femoral nerve roots', 'L2 to L4', 'suspended'),
      card(5, 'Back', 'Number 4 on this photo', 'Latissimus dorsi', 'new'),
    ],
    studiedCards: 34,
    studiedMinutes: 12,
  }
}

function card(
  id: number,
  subdeck: string,
  question: string,
  answer: string,
  state: CardSummary['state'],
): CardSummary {
  return {
    cardId: id,
    noteId: 100 + id,
    deck: `USU Official Anatomy Deck::${subdeck}`,
    question,
    answer,
    image: null,
    state,
  }
}

const pause = <T>(value: T): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(value), 120))

export function createSampleApi(data: SampleData = sampleData()): Api {
  let nextNote = 1000
  const paces = new Map<number, Pace>()
  const decksData = (): DecksData => ({
    decks: data.decks.map(({ id, name }) => ({ id, name })),
    currentDeckId: data.decks[0]?.id ?? null,
  })
  const home = (): HomeData => ({
    decks: data.decks,
    dueTotal: data.decks.reduce((sum, deck) => sum + deck.due, 0),
    suggestedDeckId: data.decks.find((deck) => deck.due > 0)?.id ?? null,
    studiedCards: data.studiedCards,
    studiedMinutes: data.studiedMinutes,
    totalCards: data.cards.length,
  })
  const search = (query: CardQuery): CardResults => {
    const words = query.text.toLowerCase()
    const matches = data.cards.filter(
      (each) =>
        (words === '' || `${each.question} ${each.answer}`.toLowerCase().includes(words)) &&
        (query.state === 'all' ||
          (query.state === 'due' && (each.state === 'review' || each.state === 'learning')) ||
          each.state === query.state),
    )
    return { total: matches.length, cards: matches.slice(0, query.limit) }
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
    searchCards: (query) => pause(search(query)),
    readPace: (deckId) => pause(pace(deckId)),
    savePace: (input: PaceInput) => {
      const saved = { ...pace(input.deckId), ...input }
      paces.set(input.deckId, saved)
      return pause(saved)
    },
    addCard: (input: NewCardInput) => {
      const deck = data.decks.find((each) => each.id === input.deckId)
      if (deck === undefined) return Promise.reject(new BridgeFailure('deck', 'No such deck.'))
      const duplicate = data.cards.some((each) => each.question === input.front.trim())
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
  }
}
