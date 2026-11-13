import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import { App } from './App'
import { memoryStore, spyApi } from './test/support'

describe('App', () => {
  test('opens on Decks with the Decks tab selected', async () => {
    render(<App api={spyApi()} store={memoryStore()} />)
    expect(screen.getByRole('tab', { name: 'Decks' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('heading', { level: 1, name: 'Decks' })).toBeInTheDocument()
  })

  test('remembers the open folder across a reload', async () => {
    const user = userEvent.setup()
    const store = memoryStore()
    const { unmount } = render(<App api={spyApi()} store={store} />)
    await user.click(await screen.findByRole('button', { name: 'Open Korean vocabulary' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Korean vocabulary' })).toBeTruthy()
    unmount()
    render(<App api={spyApi()} store={store} />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Korean vocabulary' })).toBeTruthy()
  })

  test('remembers the open tab across a reload', async () => {
    const user = userEvent.setup()
    const store = memoryStore()
    const { unmount } = render(<App api={spyApi()} store={store} />)
    await user.click(screen.getByRole('tab', { name: 'Cards' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Cards' })).toBeInTheDocument()
    unmount()
    render(<App api={spyApi()} store={store} />)
    expect(screen.getByRole('tab', { name: 'Cards' })).toHaveAttribute('aria-selected', 'true')
  })

  test('arrow keys move between tabs and take focus with them', async () => {
    const user = userEvent.setup()
    render(<App api={spyApi()} store={memoryStore()} />)
    screen.getByRole('tab', { name: 'Decks' }).focus()
    await user.keyboard('{ArrowRight}')
    const cards = screen.getByRole('tab', { name: 'Cards' })
    expect(cards).toHaveAttribute('aria-selected', 'true')
    expect(cards).toHaveFocus()
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(screen.getByRole('tab', { name: 'Add' })).toHaveFocus()
  })

  test('Settings opens its own view and closes back to the tab', async () => {
    const user = userEvent.setup()
    render(<App api={spyApi()} store={memoryStore()} />)
    const settings = screen.getByRole('button', { name: 'Settings' })
    await user.click(settings)
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument()
    expect(settings).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('tab', { selected: true })).not.toBeInTheDocument()
    await user.click(settings)
    expect(screen.getByRole('heading', { level: 1, name: 'Decks' })).toBeInTheDocument()
  })

  test("a deck's See cards opens Cards filtered to that deck", async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<App api={api} store={memoryStore()} />)
    await user.click(await screen.findByRole('button', { name: 'See cards in MSK Week 1' }))
    expect(screen.getByRole('tab', { name: 'Cards' })).toHaveAttribute('aria-selected', 'true')
    await waitFor(() =>
      expect(api.searchCards).toHaveBeenCalledWith({
        text: '',
        state: 'all',
        kind: 'all',
        deckId: 30,
        tag: null,
        scope: null,
        limit: 50,
      }),
    )
    const trail = await screen.findByRole('navigation', { name: 'Folders' })
    expect(within(trail).getByText('MSK Week 1')).toBeInTheDocument()
  })

  test('broken cards are turned off on opening, and the notice leads to them', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<App api={api} store={memoryStore()} />)
    const seeThem = await screen.findByRole('button', { name: 'See them' })
    const notice = seeThem.closest('[role="status"]')
    expect(notice?.textContent?.replace(/\s+/g, ' ')).toContain(
      'Turned off 7 broken cards and extra copies.',
    )
    expect(api.cleanUp).toHaveBeenCalledTimes(1)
    await user.click(seeThem)
    expect(screen.getByRole('tab', { name: 'Cards' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('button', { name: 'Open Extra copies' })).toBeInTheDocument()
  })

  test('with the automatic clean-up off, nothing is changed on opening', async () => {
    const api = spyApi()
    const store = memoryStore()
    store.setItem('lecture-switch:prefs:v1', JSON.stringify({ autoClean: false }))
    render(<App api={api} store={store} />)
    await screen.findByRole('heading', { level: 1, name: 'Decks' })
    expect(api.checkUp).not.toHaveBeenCalled()
    expect(api.cleanUp).not.toHaveBeenCalled()
  })

  test('adding a card makes its deck a recent one', async () => {
    const user = userEvent.setup()
    render(<App api={spyApi()} store={memoryStore()} />)
    await user.click(screen.getByRole('tab', { name: 'Add' }))
    await user.type(await screen.findByLabelText('Question'), 'New question')
    await user.click(screen.getByRole('button', { name: 'Add card' }))
    const recent = await screen.findByRole('group', { name: 'Recent decks' })
    expect(within(recent).getByRole('button', { name: 'USU Official Anatomy Deck' })).toBeTruthy()
  })

  test('a way of filing chosen on Cards is kept across a reload and shown in Settings', async () => {
    const user = userEvent.setup()
    const store = memoryStore()
    store.setItem(
      'lecture-switch:prefs:v1',
      JSON.stringify({ tab: 'cards', place: { by: 'deck', deckId: 50 }, autoClean: false }),
    )
    const { unmount } = render(<App api={spyApi()} store={store} />)
    expect(await screen.findByRole('button', { name: 'Open Beta blockers' })).toBeInTheDocument()
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Folders by' }), 'added')
    expect(await screen.findByRole('button', { name: 'Open Sep 8, 2025' })).toBeInTheDocument()
    unmount()

    render(<App api={spyApi()} store={store} />)
    expect(await screen.findByRole('button', { name: 'Open Sep 8, 2025' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByRole('combobox', { name: 'Pharmacology' })).toHaveValue('added')
  })
})
