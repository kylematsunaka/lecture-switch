import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, test } from 'vitest'
import type { Api } from '../api'
import { sampleData } from '../sample'
import { DEFAULT_PREFS, type Prefs } from '../storage'
import { spyApi } from '../test/support'
import type { CardSummary } from '../types'
import { CardsTab } from './CardsTab'

function Harness({ api, initial }: { api: Api; initial?: Prefs['search'] }) {
  const [query, setQuery] = useState(initial ?? DEFAULT_PREFS.search)
  return <CardsTab api={api} query={query} onQueryChange={setQuery} />
}

const results = () => screen.findByRole('region', { name: 'Results' })

/** The whole count line, matched exactly: its numbers are separate mono spans. */
const expectCount = (text: string) =>
  waitFor(() =>
    expect(document.querySelector('.ls-result-count')?.textContent?.replace(/\s+/g, ' ')).toBe(
      text,
    ),
  )

describe('CardsTab', () => {
  test('lists every card with its count', async () => {
    render(<Harness api={spyApi()} />)
    const list = await results()
    expect(within(list).getByRole('status')).toHaveTextContent('5 cards')
    expect(within(list).getAllByRole('listitem')).toHaveLength(5)
  })

  test('searching sends the words and shows only matches', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    await results()
    await user.type(screen.getByLabelText('Search cards'), 'plexus{Enter}')
    expect(api.searchCards).toHaveBeenLastCalledWith({
      text: 'plexus',
      state: 'all',
      deckId: null,
      limit: 50,
    })
    await expectCount('1 card')
  })

  test('the state filter narrows the list', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} />)
    await results()
    await user.click(screen.getByRole('radio', { name: 'Suspended' }))
    await expectCount('1 card')
    expect(screen.getByText('Femoral nerve roots')).toBeInTheDocument()
  })

  test('opening a card shows its answer; suspending updates that row in place', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    const row = await screen.findByRole('button', { name: /Roots of the brachial plexus/ })
    expect(row).toHaveAttribute('aria-expanded', 'false')
    await user.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('C5 to T1')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Suspend' }))
    expect(await screen.findByRole('button', { name: 'Unsuspend' })).toBeInTheDocument()
    expect(api.setSuspended).toHaveBeenCalledWith([1], true)
    // The same row node, still open: nothing under the cursor was rebuilt.
    const sameRow = screen.getByRole('button', { name: /Roots of the brachial plexus/ })
    expect(sameRow).toBe(row)
    expect(within(sameRow).getByText('Suspended')).toBeInTheDocument()
    expect(api.searchCards).toHaveBeenCalledTimes(1)
  })

  test('Edit in Anki opens that note in Anki', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    await user.click(await screen.findByRole('button', { name: /Femoral nerve roots/ }))
    await user.click(screen.getByRole('button', { name: 'Edit in Anki' }))
    expect(api.openBrowser).toHaveBeenCalledWith(104)
  })

  test('no matches says what to change, with no empty list beside it', async () => {
    render(<Harness api={spyApi()} initial={{ text: 'zzz', state: 'all', deckId: null }} />)
    expect(await screen.findByText(/No cards match/)).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  test('long results page by fifty and count honestly', async () => {
    const user = userEvent.setup()
    const data = sampleData()
    const template = data.cards[0] as CardSummary
    data.cards = Array.from({ length: 60 }, (_, index) => ({
      ...template,
      cardId: index + 1,
      question: `Card ${index + 1}`,
    }))
    render(<Harness api={spyApi(data)} />)
    const list = await results()
    expect(within(list).getAllByRole('status')[0]).toHaveTextContent('Showing 50 of 60 cards')
    await user.click(screen.getByRole('button', { name: 'Show 10 more' }))
    await expectCount('60 cards')
    expect(screen.queryByRole('button', { name: /more$/ })).not.toBeInTheDocument()
  })
})
