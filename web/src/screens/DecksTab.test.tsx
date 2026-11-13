import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, test, vi } from 'vitest'
import type { Api } from '../api'
import type { DeckView } from '../storage'
import { spyApi } from '../test/support'
import { DecksTab } from './DecksTab'

function Harness({
  api,
  folder = null,
  view: initialView = 'grid',
}: {
  api: Api
  folder?: number | null
  view?: DeckView
}) {
  const [folderId, setFolderId] = useState<number | null>(folder)
  const [view, setView] = useState<DeckView>(initialView)
  return (
    <DecksTab
      api={api}
      view={view}
      folderId={folderId}
      onViewChange={setView}
      onOpenFolder={setFolderId}
      onSeeCards={vi.fn()}
      onAddCard={vi.fn()}
    />
  )
}

const decksList = () => screen.findByRole('list', { name: 'Decks in this folder' })

describe('DecksTab', () => {
  test('the top level shows each deck as a folder with what is due', async () => {
    render(<Harness api={spyApi()} />)
    const list = await decksList()
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(4)
    const anatomy = items[0]!
    expect(within(anatomy).getByRole('button', { name: 'Open USU Official Anatomy Deck' }))
    expect(anatomy).toHaveTextContent('67 due')
    // No switches at the top: a whole deck goes off from inside its folder.
    expect(within(list).queryByRole('switch')).not.toBeInTheDocument()
  })

  test('one primary button studies the deck chosen for you', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    const today = await screen.findByRole('region', { name: 'Due today' })
    expect(today).toHaveTextContent('88 cards')
    await user.click(within(today).getByRole('button', { name: 'Study USU Official Anatomy Deck' }))
    expect(api.study).toHaveBeenCalledWith(10)
  })

  test('opening folders walks down, and the path walks back', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} />)
    await user.click(await screen.findByRole('button', { name: 'Open USU Official Anatomy Deck' }))
    await user.click(
      await screen.findByRole('button', { name: 'Open Musculoskeletal/Integumentary' }),
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Musculoskeletal/IntegumentaryMSK/I',
    )
    const crumbs = screen.getByRole('navigation', { name: 'Folders' })
    expect(within(crumbs).getByText('MSK/I').closest('li')).toHaveAttribute('aria-current', 'page')
    await user.click(within(crumbs).getByRole('button', { name: 'USU Official Anatomy Deck' }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('USU Official Anatomy Deck')
    await user.click(within(crumbs).getByRole('button', { name: 'Decks' }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Decks')
  })

  test('lessons are files with numbers, due counts and on/off switches', async () => {
    render(<Harness api={spyApi()} folder={14} view="list" />)
    const list = await decksList()
    const rows = within(list).getAllByRole('listitem')
    expect(rows.map((row) => row.querySelector('.ls-item-title')?.textContent)).toEqual([
      '01Back',
      '02Vertebral Canal',
      '03Suboccipital Triangle',
      '04Posterior Shoulder',
    ])
    expect(within(rows[0]!).getByRole('switch', { name: 'Back' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(rows[0]).toHaveTextContent('38 due')
    expect(within(rows[2]!).getByRole('switch', { name: 'Suboccipital Triangle' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    expect(rows[2]).toHaveTextContent('all suspended')
  })

  test('a switch suspends the lesson and the counts refresh', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} folder={14} view="list" />)
    await decksList()
    await user.click(screen.getByRole('switch', { name: 'Back' }))
    expect(api.switchDeck).toHaveBeenCalledWith(15, false, true)
    expect(await screen.findByRole('status')).toHaveTextContent('Back is off: 232 cards suspended.')
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Back' })).toHaveAttribute('aria-checked', 'false'),
    )
    expect(api.deckTree).toHaveBeenCalledTimes(2)
  })

  test("a folder's switch is mixed when some lessons are on, and turns them all on", async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} folder={14} />)
    const summary = await screen.findByRole('region', { name: 'This folder' })
    const all = within(summary).getByRole('switch', { name: 'All of Anatomy - cadaver (USUHS)' })
    expect(all).toHaveAttribute('aria-checked', 'false')
    expect(all).toHaveAccessibleDescription('2 of 4 lessons on')
    await user.click(all)
    expect(api.switchDeck).toHaveBeenCalledWith(14, true, true)
  })

  test('grid or list is the student’s choice', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} />)
    const list = await decksList()
    expect(list).toHaveClass('ls-grid')
    await user.click(screen.getByRole('radio', { name: 'List' }))
    expect(await decksList()).toHaveClass('ls-deck-list')
  })

  test('a folder whose deck is gone falls back to the top', async () => {
    render(<Harness api={spyApi()} folder={9999} />)
    await decksList()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Decks')
    expect(screen.getByRole('region', { name: 'Due today' })).toBeInTheDocument()
  })

  test('a remembered lesson opens the folder it sits in', async () => {
    render(<Harness api={spyApi()} folder={15} />)
    await decksList()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Anatomy - cadaver (USUHS)')
  })

  test('See cards and Study act on one lesson', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    const onSeeCards = vi.fn()
    render(
      <DecksTab
        api={api}
        view="list"
        folderId={14}
        onViewChange={vi.fn()}
        onOpenFolder={vi.fn()}
        onSeeCards={onSeeCards}
        onAddCard={vi.fn()}
      />,
    )
    await user.click(await screen.findByRole('button', { name: 'Study Back' }))
    expect(api.study).toHaveBeenCalledWith(15)
    await user.click(screen.getByRole('button', { name: 'See cards in Back' }))
    expect(onSeeCards).toHaveBeenCalledWith(15)
  })
})
