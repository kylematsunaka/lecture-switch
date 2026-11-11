import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { sampleData } from '../sample'
import { spyApi } from '../test/support'
import { StudyTab } from './StudyTab'

const renderStudy = (api = spyApi()) => {
  const onAddCard = vi.fn()
  const onSeeCards = vi.fn()
  render(<StudyTab api={api} onAddCard={onAddCard} onSeeCards={onSeeCards} />)
  return { api, onAddCard, onSeeCards }
}

describe('StudyTab', () => {
  test('loading and loaded never show together', async () => {
    renderStudy()
    expect(screen.getByRole('status', { name: 'Loading your decks' })).toBeInTheDocument()
    expect(screen.queryByText('Due today')).not.toBeInTheDocument()
    expect(await screen.findByText('Due today')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading your decks' })).not.toBeInTheDocument()
  })

  test('one primary button studies the deck chosen for you', async () => {
    const user = userEvent.setup()
    const { api } = renderStudy()
    // The deck's own row repeats this action; the primary one lives in Today.
    const today = await screen.findByRole('region', { name: 'Due today' })
    const study = within(today).getByRole('button', { name: 'Study USU Official Anatomy Deck' })
    expect(within(today).getAllByRole('button')).toEqual([study])
    expect(screen.getByText('106')).toBeInTheDocument()
    expect(screen.getByText(/more in other decks below/)).toHaveTextContent(
      '21 more in other decks below.',
    )
    await user.click(study)
    expect(api.study).toHaveBeenCalledWith(10)
  })

  test('decks with cards due come first; the rest wait behind a count', async () => {
    renderStudy()
    const decks = await screen.findByRole('region', { name: 'Decks' })
    const disclosure = within(decks).getByText('1 deck with nothing due').closest('details')
    expect(disclosure).not.toHaveAttribute('open')
    expect(within(decks).getByRole('button', { name: 'Study MSK Week 1' })).toBeInTheDocument()
    expect(within(decks).queryByRole('button', { name: 'Study Korean vocabulary' })).toBeNull()
  })

  test('See cards hands the deck to the Cards tab', async () => {
    const user = userEvent.setup()
    const { onSeeCards } = renderStudy()
    await user.click(await screen.findByRole('button', { name: 'See cards in MSK Week 1' }))
    expect(onSeeCards).toHaveBeenCalledWith(20)
  })

  test('with nothing due there is no study button, and the decks list is open', async () => {
    const data = sampleData()
    data.decks = data.decks.map((deck) => ({ ...deck, new: 0, learning: 0, review: 0, due: 0 }))
    renderStudy(spyApi(data))
    expect(await screen.findByText('Nothing is due right now.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Study / })).not.toBeInTheDocument()
    expect(screen.getByText('3 decks with nothing due').closest('details')).toHaveAttribute('open')
  })

  test('an empty collection offers adding or importing', async () => {
    const user = userEvent.setup()
    const data = sampleData()
    data.cards = []
    data.decks = []
    const { api, onAddCard } = renderStudy(spyApi(data))
    expect(await screen.findByText('No cards yet.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Import a deck' }))
    expect(api.importDeck).toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Add a card' }))
    expect(onAddCard).toHaveBeenCalled()
  })

  test('a failed load says why and can try again', async () => {
    const user = userEvent.setup()
    const home = vi
      .fn()
      .mockRejectedValueOnce(new Error('The collection is closed.'))
      .mockResolvedValue({
        decks: [],
        dueTotal: 0,
        suggestedDeckId: null,
        studiedCards: 0,
        studiedMinutes: 0,
        totalCards: 0,
      })
    renderStudy(spyApi(sampleData(), { home }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The collection is closed.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No cards yet.')).toBeInTheDocument()
    expect(home).toHaveBeenCalledTimes(2)
  })
})
