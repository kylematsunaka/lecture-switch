import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { sampleData } from '../sample'
import { spyApi } from '../test/support'
import type { Pace } from '../types'
import { SettingsView } from './SettingsView'

const pace = (overrides: Partial<Pace> = {}): Pace => ({
  deckId: 20,
  presetName: 'Default',
  otherDecksSharing: 2,
  newPerDay: 20,
  reviewsPerDay: 200,
  retention: 0.9,
  limits: { maxPerDay: 9999, minRetention: 0.7, maxRetention: 0.99 },
  ...overrides,
})

describe('SettingsView', () => {
  test("shows the remembered deck's pace and what else a change moves", async () => {
    const api = spyApi()
    render(<SettingsView api={api} preferredDeckId={20} />)
    expect(await screen.findByLabelText('New cards a day')).toHaveValue('20')
    expect(api.readPace).toHaveBeenCalledWith(20)
    expect(screen.getByLabelText('Reviews a day')).toHaveValue('200')
    expect(screen.getByRole('slider', { name: /Remember this much/ })).toHaveAttribute(
      'aria-valuetext',
      '90%',
    )
    expect(screen.getByText(/Also changes/)).toHaveTextContent(
      'Also changes 2 other decks using the “Default” options.',
    )
  })

  test('saves the pace typed in', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<SettingsView api={api} preferredDeckId={20} />)
    const newCards = await screen.findByLabelText('New cards a day')
    await user.clear(newCards)
    await user.type(newCards, '35')
    await user.tab()
    await user.click(screen.getByRole('button', { name: 'Save pace' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Pace saved.')
    expect(api.savePace).toHaveBeenCalledWith({
      deckId: 20,
      newPerDay: 35,
      reviewsPerDay: 200,
      retention: 0.9,
    })
  })

  test('an out-of-range number says the range, checked on leaving the box', async () => {
    const user = userEvent.setup()
    render(<SettingsView api={spyApi()} preferredDeckId={20} />)
    const newCards = await screen.findByLabelText('New cards a day')
    await user.clear(newCards)
    await user.type(newCards, '-3')
    expect(screen.queryByText(/Enter a whole number/)).not.toBeInTheDocument()
    await user.tab()
    expect(screen.getByText('Enter a whole number from 0 to 9999.')).toBeInTheDocument()
    expect(newCards).toHaveAttribute('aria-invalid', 'true')
  })

  test('with FSRS off there is no retention to set', async () => {
    const api = spyApi(sampleData(), {
      readPace: vi.fn((deckId: number) => Promise.resolve(pace({ deckId, retention: null }))),
    })
    render(<SettingsView api={api} preferredDeckId={20} />)
    await screen.findByLabelText('New cards a day')
    expect(screen.queryByRole('slider', { name: /Remember/ })).not.toBeInTheDocument()
  })

  test("the home switch hands the screen back to Anki's deck list", async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<SettingsView api={api} preferredDeckId={null} />)
    await user.click(screen.getByRole('switch', { name: "Use Anki's deck list instead" }))
    expect(api.setClassicHome).toHaveBeenCalledWith(true)
  })

  test('Advanced holds the doors into Anki, closed by default', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<SettingsView api={api} preferredDeckId={20} />)
    const advanced = screen.getByText('Advanced').closest('details')
    expect(advanced).not.toHaveAttribute('open')
    await user.click(screen.getByText('Advanced'))
    await user.click(screen.getByRole('button', { name: 'Open Anki preferences' }))
    expect(api.openPreferences).toHaveBeenCalled()
    await user.click(
      await screen.findByRole('button', { name: "All of this deck's options in Anki" }),
    )
    expect(api.openDeckOptions).toHaveBeenCalledWith(20)
  })
})
