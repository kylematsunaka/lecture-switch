import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import { App } from './App'
import { memoryStore, spyApi } from './test/support'

describe('App', () => {
  test('opens on Study with the Study tab selected', async () => {
    render(<App api={spyApi()} store={memoryStore()} />)
    expect(screen.getByRole('tab', { name: 'Study' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('heading', { level: 1, name: 'Study' })).toBeInTheDocument()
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
    screen.getByRole('tab', { name: 'Study' }).focus()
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
    expect(screen.getByRole('heading', { level: 1, name: 'Study' })).toBeInTheDocument()
  })

  test("a deck's See cards opens Cards filtered to that deck", async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<App api={api} store={memoryStore()} />)
    await user.click(await screen.findByRole('button', { name: 'See cards in MSK Week 1' }))
    expect(screen.getByRole('tab', { name: 'Cards' })).toHaveAttribute('aria-selected', 'true')
    expect(api.searchCards).toHaveBeenCalledWith({ text: '', state: 'all', deckId: 20, limit: 50 })
    expect(await screen.findByRole('option', { name: 'MSK Week 1', selected: true })).toBeTruthy()
  })
})
