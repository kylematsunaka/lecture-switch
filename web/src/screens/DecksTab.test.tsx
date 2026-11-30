import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import type { Api } from '../api'
import { sampleData } from '../sample'
import { spyApi } from '../test/support'
import type { DeckView } from '../storage'
import { DecksTab } from './DecksTab'

const CADAVER = 'Anatomy - cadaver (USUHS)'

const setup = (onSeeCards = vi.fn(), view: DeckView = 'list', folderId: number | null = null) => {
  const api = spyApi()
  const onViewChange = vi.fn()
  const onFolderChange = vi.fn()
  render(
    <DecksTab
      api={api}
      view={view}
      onViewChange={onViewChange}
      folderId={folderId}
      onFolderChange={onFolderChange}
      onSeeCards={onSeeCards}
      onAddCard={vi.fn()}
    />,
  )
  return { api, onSeeCards, onViewChange, onFolderChange, user: userEvent.setup() }
}

const USU = 'USU Official Anatomy Deck'
const MSK = 'Musculoskeletal/Integumentary'
const tiles = () => screen.findByRole('group', { name: 'Decks and lessons' })
/** The tile itself: a click selects it, a double-click opens it. */
const tile = (name: string) =>
  within(screen.getByRole('group', { name: 'Decks and lessons' })).getByRole('button', { name })
const thisFolder = () => screen.getByRole('list', { name: 'This folder' })

const tree = () => screen.findByRole('list', { name: 'Decks and lessons' })

describe('DecksTab', () => {
  test('every folder starts open, with a switch on every lesson', async () => {
    setup()
    const list = await tree()
    expect(within(list).getByRole('switch', { name: 'Back' })).toBeChecked()
    expect(within(list).getByRole('switch', { name: 'Suboccipital Triangle' })).not.toBeChecked()
    expect(within(list).getByRole('switch', { name: 'MSK Week 1' })).toBeChecked()
    const today = screen.getByRole('region', { name: 'Today' })
    expect(today).toHaveTextContent('88')
    expect(today).toHaveTextContent('9 of 13 lessons')
  })

  test('clicking a lesson turns it off and says what that did to today', async () => {
    const { api, user } = setup()
    await tree()
    await user.click(screen.getByRole('switch', { name: 'Back' }))
    expect(api.switchDeck).toHaveBeenCalledWith(15, false, true)
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Back' })).not.toBeChecked())
    const bar = screen.getByRole('status')
    expect(bar).toHaveTextContent('8 of 13 lessons on.')
    await waitFor(() =>
      expect(bar).toHaveTextContent(/Turned off Back\. (Today went from 88 to|Still 88)/),
    )
  })

  test('a partly-on folder says how many are on, and a click turns the rest on', async () => {
    const { api, user } = setup()
    await tree()
    const folder = screen.getByRole('checkbox', { name: CADAVER })
    expect(folder).toHaveAttribute('aria-checked', 'mixed')
    expect(folder).toHaveAccessibleDescription('2 of 4 on')
    await user.click(folder)
    expect(api.switchDeck).toHaveBeenCalledWith(14, true, true)
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: CADAVER })).toHaveAttribute(
        'aria-checked',
        'true',
      ),
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      `Turned on Suboccipital Triangle, Posterior Shoulder in ${CADAVER}.`,
    )
  })

  test('Turn all off switches every deck off, then a lesson can be turned back on', async () => {
    const { api, user } = setup()
    await tree()
    expect(screen.getByRole('button', { name: 'Turn all on' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Turn all off' }))
    expect(await screen.findByText('Turn on a lesson to start')).toBeInTheDocument()
    for (const root of [10, 30, 40, 50]) {
      expect(api.switchDeck).toHaveBeenCalledWith(root, false, true)
    }
    expect(screen.getByRole('status')).toHaveTextContent('0 of 13 lessons on.')
    expect(screen.getByRole('button', { name: 'Turn all off' })).toBeDisabled()
    await user.click(screen.getByRole('switch', { name: 'Back' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1 of 13 lessons on.'))
  })

  test('Undo puts back the lessons the last change touched', async () => {
    const { api, user } = setup()
    await tree()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
    await user.click(screen.getByRole('switch', { name: 'Back' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Back' })).toBeChecked())
    await waitFor(() => expect(api.switchDeck).toHaveBeenLastCalledWith(15, true, false))
    expect(screen.getByRole('status')).toHaveTextContent('Undid: Turned off Back.')
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
  })

  test('the arrow folds a folder away without switching it', async () => {
    const { api, user } = setup()
    await tree()
    await user.click(screen.getByRole('button', { name: `Collapse ${CADAVER}` }))
    expect(screen.queryByRole('switch', { name: 'Back' })).not.toBeInTheDocument()
    expect(api.switchDeck).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: `Expand ${CADAVER}` }))
    expect(screen.getByRole('switch', { name: 'Back' })).toBeInTheDocument()
  })

  test('Show: On hides what is off but the folder still reports all of its lessons', async () => {
    const { user } = setup()
    const list = await tree()
    await user.click(screen.getByRole('radio', { name: 'On' }))
    expect(within(list).queryByRole('switch', { name: 'Suboccipital Triangle' })).toBeNull()
    expect(screen.getByText(/4 lessons hidden by the Show filter\./)).toBeInTheDocument()
    const folder = screen.getByRole('checkbox', { name: CADAVER })
    expect(folder).toHaveAccessibleDescription('2 of 4 on')
    expect(folder).toHaveTextContent('2 of 4 lessons listed')
  })

  test('the search finds a lesson and names what is still on out of sight', async () => {
    const { user } = setup()
    const list = await tree()
    await user.type(screen.getByRole('textbox', { name: 'Find a lesson' }), 'vertebral')
    expect(within(list).getAllByRole('switch')).toHaveLength(1)
    expect(screen.getByText(/12 lessons hidden by the search\. Still on: /)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(within(list).getByRole('switch', { name: 'Back' })).toBeInTheDocument()
  })

  test('Study and Cards act on one lesson', async () => {
    const { api, onSeeCards, user } = setup()
    await tree()
    await user.click(screen.getByRole('button', { name: 'Study Back' }))
    expect(api.study).toHaveBeenCalledWith(15)
    await user.click(screen.getByRole('button', { name: 'See cards in Back' }))
    expect(onSeeCards).toHaveBeenCalledWith(15)
  })

  test('Start studies the deck Anki suggests, with its own count', async () => {
    const { api, user } = setup()
    await tree()
    await user.click(
      screen.getByRole('button', { name: /^Start \d+ cards in USU Official Anatomy Deck$/ }),
    )
    expect(api.study).toHaveBeenCalledWith(10)
  })

  test('a switch moves the moment it is pressed, before Anki has saved it', async () => {
    let finish: () => void = () => undefined
    const switchDeck = vi.fn<Api['switchDeck']>(
      (deckId, on) =>
        new Promise((resolve) => {
          finish = () => resolve({ deckId, on, changed: 1, undo: 'Turn off Back' })
        }),
    )
    const api = spyApi(sampleData(), { switchDeck })
    const user = userEvent.setup()
    render(<DecksTab api={api} onSeeCards={vi.fn()} onAddCard={vi.fn()} />)
    await tree()
    await user.click(screen.getByRole('switch', { name: 'Back' }))
    // Nothing has come back from Anki yet, and the switch is already off.
    expect(screen.getByRole('switch', { name: 'Back' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: 'Vertebral Canal' })).toBeEnabled()
    expect(screen.getByRole('status')).toHaveTextContent('8 of 13 lessons on. Turned off Back.')
    finish()
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/Today went from|Still/),
    )
  })

  test('a change Anki refuses is put back and says why', async () => {
    const switchDeck = vi
      .fn<Api['switchDeck']>()
      .mockRejectedValue(new Error('Anki is busy. Try again.'))
    const api = spyApi(sampleData(), { switchDeck })
    const user = userEvent.setup()
    render(<DecksTab api={api} onSeeCards={vi.fn()} onAddCard={vi.fn()} />)
    await tree()
    await user.click(screen.getByRole('switch', { name: 'Back' }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Back' })).toBeChecked())
    expect(screen.getByRole('alert')).toHaveTextContent('Anki is busy. Try again.')
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
  })

  test('right-clicking a lesson can turn on only that lesson', async () => {
    const { api, user } = setup()
    await tree()
    fireEvent.contextMenu(screen.getByRole('switch', { name: 'Back' }), {
      clientX: 20,
      clientY: 30,
    })
    const menu = await screen.findByRole('menu', { name: 'Actions for Back' })
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.querySelector('.ls-menu-label')?.textContent),
    ).toEqual(['Turn on only this', 'Turn off', 'Study', 'See its cards'])
    await user.click(within(menu).getByRole('menuitem', { name: 'Turn on only this' }))
    // The rest of the anatomy deck goes off at once; Back stays on.
    expect(screen.getByRole('switch', { name: 'Back' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'Vertebral Canal' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: 'MSK Week 1' })).toBeChecked()
    await waitFor(() => expect(api.onlyThis).toHaveBeenCalledWith({ kind: 'deck', deckId: 15 }))
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Vertebral Canal' })).toBeChecked(),
    )
  })

  test('a whole deck has no "only this", and a deck tree long enough splits into two columns', async () => {
    const { user } = setup()
    await tree()
    fireEvent.contextMenu(screen.getByRole('checkbox', { name: 'USU Official Anatomy Deck' }), {
      clientX: 20,
      clientY: 30,
    })
    const menu = await screen.findByRole('menu', { name: 'Actions for USU Official Anatomy Deck' })
    expect(within(menu).queryByRole('menuitem', { name: 'Turn on only this' })).toBeNull()
    await user.keyboard('{Escape}')
    const list = screen.getByRole('list', { name: 'Decks and lessons' })
    expect(list).toHaveClass('ls-tree-splits')
    expect(list.querySelectorAll('.ls-tree-colbreak')).toHaveLength(1)
  })

  test('Tiles show the top-level decks as folders, and a double-click opens one', async () => {
    const { api, onViewChange, onFolderChange, user } = setup()
    await tree()
    await user.click(screen.getByRole('radio', { name: 'Tiles' }))
    expect(onViewChange).toHaveBeenCalledWith('tiles')
    const view = await tiles()
    expect(screen.queryByRole('list', { name: 'Decks and lessons' })).toBeNull()
    expect(within(view).getByRole('checkbox', { name: USU })).toHaveAttribute(
      'aria-checked',
      'mixed',
    )
    expect(within(view).queryByRole('switch', { name: 'Back' })).toBeNull()

    // One click selects; it doesn't open.
    await user.click(tile(USU))
    expect(tile(USU).closest('li')).toHaveAttribute('data-selected', 'true')
    expect(screen.queryByRole('list', { name: 'This folder' })).toBeNull()

    await user.dblClick(tile(USU))
    expect(onFolderChange).toHaveBeenLastCalledWith(10)
    expect(within(thisFolder()).getByRole('checkbox', { name: USU })).toBeInTheDocument()
    await user.dblClick(tile(MSK))
    await user.dblClick(tile(CADAVER))
    expect(screen.getByRole('button', { name: CADAVER, current: 'page' })).toBeInTheDocument()

    const back = within(await tiles()).getByRole('switch', { name: 'Back' })
    expect(back).toBeChecked()
    expect(back.closest('li')).toHaveTextContent(/New 20.*Learning 0.*Due 18/)
    await user.click(back)
    expect(api.switchDeck).toHaveBeenCalledWith(15, false, true)
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Back' })).not.toBeChecked())

    // Back returns to the folder above with the folder just left selected; the path goes anywhere.
    await user.click(screen.getByRole('button', { name: 'Go back' }))
    expect(within(thisFolder()).getByRole('checkbox', { name: MSK })).toBeInTheDocument()
    expect(tile(CADAVER).closest('li')).toHaveAttribute('data-selected', 'true')
    await user.click(screen.getByRole('button', { name: 'Go forward' }))
    expect(within(thisFolder()).getByRole('checkbox', { name: CADAVER })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'All decks' }))
    expect(screen.queryByRole('list', { name: 'This folder' })).toBeNull()
    expect(onFolderChange).toHaveBeenLastCalledWith(null)
  })

  test('Finder keys: arrows select, Cmd-Down opens, Space switches, Cmd-Up goes up', async () => {
    const { api, user } = setup(vi.fn(), 'tiles')
    await tiles()
    await user.click(tile(USU))
    await user.keyboard('{Meta>}{ArrowDown}{/Meta}')
    expect(within(thisFolder()).getByRole('checkbox', { name: USU })).toBeInTheDocument()
    const first = screen.getByRole('button', { name: 'READ ME - Instructions' })
    await waitFor(() => expect(first).toHaveFocus())
    await user.keyboard('{ArrowRight}')
    expect(tile('Foundations')).toHaveFocus()
    await user.keyboard(' ')
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Foundations' })).not.toBeChecked(),
    )
    expect(api.switchDeck).toHaveBeenCalledTimes(1)
    await user.keyboard('{Meta>}{ArrowUp}{/Meta}')
    expect(screen.queryByRole('list', { name: 'This folder' })).toBeNull()
    await waitFor(() => expect(tile(USU)).toHaveFocus())
    expect(tile(USU).closest('li')).toHaveAttribute('data-selected', 'true')
  })

  test('the tiles open where they were left, and a search looks in every deck', async () => {
    const { user } = setup(vi.fn(), 'tiles', 14)
    await tiles()
    expect(within(thisFolder()).getByRole('checkbox', { name: CADAVER })).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: 'Find a lesson' }), 'canal')
    expect(screen.getByText('Lessons matching “canal” in every deck')).toBeInTheDocument()
    const found = within(screen.getByRole('list', { name: 'Lessons found' })).getAllByRole(
      'listitem',
    )
    expect(found).toHaveLength(1)
    expect(found[0]).toHaveTextContent('Vertebral Canal')
    expect(found[0]).toHaveTextContent(`${USU} › ${MSK} › ${CADAVER}`)
  })

  test('a folder that is gone opens the top, and right-click offers Open first', async () => {
    const { user } = setup(vi.fn(), 'tiles', 999_999)
    await tiles()
    expect(screen.queryByRole('list', { name: 'This folder' })).toBeNull()
    fireEvent.contextMenu(tile(USU), { clientX: 20, clientY: 30 })
    const menu = await screen.findByRole('menu', { name: `Actions for ${USU}` })
    const items = within(menu).getAllByRole('menuitem')
    expect(items[0]).toHaveTextContent('Open')
    await user.click(items[0] as HTMLElement)
    expect(within(thisFolder()).getByRole('checkbox', { name: USU })).toBeInTheDocument()
  })
})
