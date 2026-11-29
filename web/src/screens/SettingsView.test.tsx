import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import type { Api } from '../api'
import { BridgeFailure } from '../bridge'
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

function Settings({
  api,
  preferredDeckId,
  usu = false,
  autoClean = true,
  folderBy = {},
  onUsuChange = () => undefined,
  onAutoCleanChange = () => undefined,
  onFolderByChange = () => undefined,
  cardMenu = true,
  onCardMenuChange = () => undefined,
}: Partial<Parameters<typeof SettingsView>[0]> & { api: Api }) {
  return (
    <SettingsView
      api={api}
      preferredDeckId={preferredDeckId ?? null}
      usu={usu}
      autoClean={autoClean}
      folderBy={folderBy}
      cardMenu={cardMenu}
      onCardMenuChange={onCardMenuChange}
      onUsuChange={onUsuChange}
      onAutoCleanChange={onAutoCleanChange}
      onFolderByChange={onFolderByChange}
    />
  )
}

describe('clean-up and school', () => {
  test('the automatic clean-up is a switch', async () => {
    const user = userEvent.setup()
    const onAutoCleanChange = vi.fn()
    render(<Settings api={spyApi()} onAutoCleanChange={onAutoCleanChange} />)
    const toggle = screen.getByRole('switch', {
      name: 'Turn off broken cards and extra copies automatically',
    })
    expect(toggle).toBeChecked()
    await user.click(toggle)
    expect(onAutoCleanChange).toHaveBeenCalledWith(false)
  })

  test('packs stay out of the way until the student says they are at USU', async () => {
    const user = userEvent.setup()
    const onUsuChange = vi.fn()
    const api = spyApi()
    render(<Settings api={api} onUsuChange={onUsuChange} />)
    expect(screen.queryByRole('heading', { name: 'Curriculum packs' })).not.toBeInTheDocument()
    expect(api.curriculum).not.toHaveBeenCalled()
    await user.click(screen.getByRole('switch', { name: 'I study at USU' }))
    expect(onUsuChange).toHaveBeenCalledWith(true)
  })

  test('lists the packs in use and removes one', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Settings api={api} usu />)
    expect(await screen.findByText('Module 2: Musculoskeletal and Integument')).toBeInTheDocument()
    expect(screen.getByText('3 lessons · 236 of 240 notes found')).toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'Remove Module 2: Musculoskeletal and Integument' }),
    )
    expect(api.removePack).toHaveBeenCalledWith('msk2')
    expect(await screen.findByText(/No packs yet/)).toBeInTheDocument()
  })

  test('adding a pack says what it matched; closing the chooser says nothing', async () => {
    const user = userEvent.setup()
    const data = sampleData()
    data.pack = null
    const api = spyApi(data)
    render(<Settings api={api} usu />)
    await user.click(await screen.findByRole('button', { name: 'Add a pack' }))
    expect(
      await screen.findByText(
        'Added Module 2: Musculoskeletal and Integument: 236 of 240 notes found in your decks.',
      ),
    ).toBeInTheDocument()

    vi.mocked(api.importPack).mockRejectedValueOnce(
      new BridgeFailure('cancelled', 'No file chosen.'),
    )
    await user.click(screen.getByRole('button', { name: 'Add a pack' }))
    await waitFor(() => expect(api.importPack).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    vi.mocked(api.importPack).mockRejectedValueOnce(
      new BridgeFailure('PackError', 'invalid curriculum pack'),
    )
    await user.click(screen.getByRole('button', { name: 'Add a pack' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid curriculum pack')
  })
})

describe('SettingsView', () => {
  test("shows the remembered deck's pace and what else a change moves", async () => {
    const api = spyApi()
    render(<Settings api={api} preferredDeckId={20} />)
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
    render(<Settings api={api} preferredDeckId={20} />)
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
    render(<Settings api={spyApi()} preferredDeckId={20} />)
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
    render(<Settings api={api} preferredDeckId={20} />)
    await screen.findByLabelText('New cards a day')
    expect(screen.queryByRole('slider', { name: /Remember/ })).not.toBeInTheDocument()
  })

  test("the home switch hands the screen back to Anki's deck list", async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Settings api={api} preferredDeckId={null} />)
    await user.click(
      screen.getByRole('switch', { name: "Show Lecture Switch in place of Anki's deck list" }),
    )
    expect(api.setClassicHome).toHaveBeenCalledWith(true)
  })

  test('Advanced holds the doors into Anki, closed by default', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Settings api={api} preferredDeckId={20} />)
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

describe('folders', () => {
  test('each top-level deck shows how it is filed, and why', async () => {
    const api = spyApi()
    render(<Settings api={api} />)
    const anatomy = await screen.findByRole('combobox', { name: 'USU Official Anatomy Deck' })
    expect(anatomy).toHaveValue('subdeck')
    expect(anatomy).toHaveAccessibleDescription(
      '4 folders hold every card. Its tags make the same folders.',
    )
    expect(await screen.findByRole('combobox', { name: 'Pharmacology' })).toHaveValue('topic')
    expect(await screen.findByRole('combobox', { name: 'MSK Week 1' })).toHaveValue('none')
    // A deck with one way to be filed has nothing to choose.
    expect(await screen.findByText(/^Subdecks\. 2 folders hold every card\./)).toBeVisible()
    expect(screen.queryByRole('combobox', { name: 'Korean vocabulary' })).not.toBeInTheDocument()
    expect(api.groupings).toHaveBeenCalledWith(50, false)
  })

  test('a choice is remembered for its deck, and the best fit clears it', async () => {
    const user = userEvent.setup()
    const onFolderByChange = vi.fn()
    render(
      <Settings api={spyApi()} folderBy={{ '50': 'added' }} onFolderByChange={onFolderByChange} />,
    )
    const select = await screen.findByRole('combobox', { name: 'Pharmacology' })
    expect(select).toHaveValue('added')
    await user.selectOptions(select, 'none')
    expect(onFolderByChange).toHaveBeenLastCalledWith(50, 'none')
    await user.selectOptions(select, 'topic')
    expect(onFolderByChange).toHaveBeenLastCalledWith(50, null)
  })

  test('weeks are offered only to a student at USU', async () => {
    const api = spyApi()
    render(<Settings api={api} usu />)
    await screen.findByRole('combobox', { name: 'Pharmacology' })
    expect(api.groupings).toHaveBeenCalledWith(50, true)
  })

  test('with no decks there is nothing to file', async () => {
    render(<Settings api={spyApi({ ...sampleData(), decks: [], groups: [] })} />)
    expect(await screen.findByText(/^No decks yet\./)).toBeVisible()
  })
})

describe('keyboard shortcuts and usage', () => {
  test('Settings lists the keys, with a switch that turns the menu and keys off', async () => {
    const user = userEvent.setup()
    const onCardMenuChange = vi.fn()
    render(<Settings api={spyApi()} cardMenu onCardMenuChange={onCardMenuChange} />)
    const section = screen.getByRole('region', { name: 'Keyboard shortcuts' })
    expect(section).toHaveTextContent('Move between cards')
    await user.click(
      screen.getByRole('switch', { name: 'Right-click menu and keys on the Cards tab' }),
    )
    expect(onCardMenuChange).toHaveBeenCalledWith(false)
  })

  test('with the menu off the keys are not listed', () => {
    render(<Settings api={spyApi()} cardMenu={false} />)
    expect(screen.getByRole('region', { name: 'Keyboard shortcuts' })).not.toHaveTextContent(
      'Move between cards',
    )
  })

  test('what you use is counted on this computer and can be cleared', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(
      'lecture-switch:usage:v1',
      JSON.stringify({ 'card-menu': 4, 'only-this': 1 }),
    )
    render(<Settings api={spyApi()} />)
    await user.click(screen.getByText(/^What you use: 5 uses counted/))
    const rows = screen.getAllByRole('row').map((row) => row.textContent)
    expect(rows).toEqual([
      'FeatureTimes used',
      'Opened a card’s menu4',
      'Turned on only one lesson1',
    ])
    await user.click(screen.getByRole('button', { name: 'Clear the counts' }))
    expect(screen.getByText('Nothing counted yet.')).toBeVisible()
    window.localStorage.removeItem('lecture-switch:usage:v1')
  })
})
