import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, test, vi } from 'vitest'
import type { Api } from '../api'
import { sampleData } from '../sample'
import {
  DEFAULT_PREFS,
  rememberTag,
  TOP_PLACES,
  withFolderChoice,
  type Place,
  type Prefs,
} from '../storage'
import { spyApi } from '../test/support'
import type { CardGroup } from '../types'
import { CardsTab, groupKindLabel, groupStatus, groupTitle, sectionsOf } from './CardsTab'
import { shapeLabel } from './GroupRow'

const ANATOMY: Place = { by: 'deck', deckId: 10 }
const EVERYTHING = { deckId: null, tag: null, scope: null }

function Harness({
  api,
  query: initialQuery,
  place: initialPlace = TOP_PLACES.deck,
  usu = false,
  folderBy: initialFolderBy = {},
  recentTags: initialRecentTags = [],
  cardMenu = true,
  folderOpen = 'pages',
}: {
  api: Api
  query?: Prefs['search']
  place?: Place
  usu?: boolean
  folderBy?: Prefs['folderBy']
  recentTags?: string[]
  cardMenu?: boolean
  folderOpen?: 'pages' | 'inPlace'
}) {
  const [query, setQuery] = useState(initialQuery ?? DEFAULT_PREFS.search)
  const [place, setPlace] = useState(initialPlace)
  const [folderBy, setFolderBy] = useState(initialFolderBy)
  const [recentTags, setRecentTags] = useState(initialRecentTags)
  const [seenTips, setSeenTips] = useState<string[]>([])
  return (
    <>
      <CardsTab
        api={api}
        query={query}
        place={place}
        usu={usu}
        folderBy={folderBy}
        recentTags={recentTags}
        cardMenu={cardMenu}
        folderOpen={folderOpen}
        seenTips={seenTips}
        onTipSeen={(tip) => setSeenTips((previous) => [...previous, tip])}
        onTagUsed={(tag) => setRecentTags((previous) => rememberTag(previous, tag))}
        onQueryChange={setQuery}
        onPlaceChange={setPlace}
        onFolderByChange={(deckId, grouping) =>
          setFolderBy((previous) => withFolderChoice(previous, deckId, grouping))
        }
      />
      <output data-testid="folder-by">{JSON.stringify(folderBy)}</output>
      <output data-testid="recent-tags">{JSON.stringify(recentTags)}</output>
    </>
  )
}

const results = () => screen.findByRole('region', { name: 'Results' })
const open = (name: string) => screen.findByRole('button', { name: `Open ${name}` })

/** The whole count line, matched exactly: its numbers are separate mono spans. */
const expectCount = (text: string) =>
  waitFor(() =>
    expect(document.querySelector('.ls-result-count')?.textContent?.replace(/\s+/g, ' ')).toBe(
      text,
    ),
  )

const sampleGroup = (key: string): CardGroup => {
  const found = sampleData().groups.find((group) => group.key === key)
  if (found === undefined) throw new Error(`no sample group ${key}`)
  return found
}

describe('folders', () => {
  test('the top shows folders, and no card list until one is opened or searched', async () => {
    render(<Harness api={spyApi()} />)
    expect(await open('USU Official Anatomy Deck')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open MSK Week 1' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Results' })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Folders' })).not.toBeInTheDocument()
  })

  test('opening folders down to a lesson lists its cards, each thing once', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    await user.click(await open('USU Official Anatomy Deck'))
    await user.click(await open('MSK/I'))
    await user.click(await open('Anatomy - cadaver (USUHS)'))
    await user.click(await open('Back'))
    await expectCount('4 results · 23 cards')
    expect(api.searchCards).toHaveBeenLastCalledWith({
      text: '',
      state: 'all',
      kind: 'all',
      deckId: 15,
      tag: null,
      scope: null,
      limit: 50,
    })
    const trail = within(screen.getByRole('navigation', { name: 'Folders' }))
    expect(trail.getByText('Back')).toHaveAttribute('class', 'ls-crumb-current')
    await user.click(trail.getByRole('button', { name: 'All decks' }))
    expect(await open('Korean vocabulary')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Results' })).not.toBeInTheDocument()
  })

  test("a lesson's switch turns it off and says what changed", async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={{ by: 'deck', deckId: 14 }} />)
    const back = await screen.findByRole('switch', { name: 'Back' })
    expect(back).toBeChecked()
    await user.click(back)
    expect(api.switchDeck).toHaveBeenCalledWith(15, false, true)
    expect(await screen.findByText('Back is off: 232 cards turned off.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Back' })).not.toBeChecked())
  })

  test('a whole top-level deck has no switch', async () => {
    render(<Harness api={spyApi()} />)
    await open('USU Official Anatomy Deck')
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
  })

  test('tags are folders with switches, and a tag covers its children', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    await user.click(await screen.findByRole('radio', { name: 'Tag' }))
    expect(await open('Anatomy')).toBeInTheDocument()
    await user.click(await screen.findByRole('switch', { name: 'High yield' }))
    expect(api.switchTag).toHaveBeenCalledWith('High_yield', false)
    await user.click(await open('Anatomy'))
    expect(await open('Back')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Upper limb' })).toBeInTheDocument()
    await expectCount('3 results · 171 cards')
    expect(api.searchCards).toHaveBeenLastCalledWith(
      expect.objectContaining({ tag: 'Anatomy', deckId: null }),
    )
  })

  test('weeks are offered only to a USU student with a pack', async () => {
    const { unmount } = render(<Harness api={spyApi()} />)
    await open('MSK Week 1')
    expect(screen.queryByRole('radio', { name: 'Week' })).not.toBeInTheDocument()
    unmount()
    const data = sampleData()
    data.pack = null
    render(<Harness api={spyApi(data)} usu />)
    await open('MSK Week 1')
    expect(screen.queryByRole('radio', { name: 'Week' })).not.toBeInTheDocument()
  })

  test('a pack files cards by week, then lab, each with a switch', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} usu />)
    await user.click(await screen.findByRole('radio', { name: 'Week' }))
    expect(
      await screen.findByRole('heading', { name: 'Module 2: Musculoskeletal and Integument' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Week 2' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open Week 5' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Not in the objectives' })).toBeInTheDocument()

    await user.click(await open('Week 1'))
    await expectCount('4 results · 19 cards')
    await user.click(
      await screen.findByRole('switch', {
        name: 'Lab 2: Skull, vertebrae, scapula, ilium and the back',
      }),
    )
    expect(api.switchSessions).toHaveBeenCalledWith('msk2', ['lab.msk2.lab-02'], false)

    await user.click(await open('Lab 1: Vertebral column and spinal cord'))
    await expectCount('1 result · 2 cards')
    expect(api.searchCards).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scope: { kind: 'sessions', pack: 'msk2', sessionIds: ['lab.msk2.lab-01'] },
      }),
    )
  })

  test('cards no objective names can be turned off together', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} usu place={TOP_PLACES.week} />)
    await user.click(await screen.findByRole('switch', { name: 'Not in the objectives' }))
    expect(api.switchOutside).toHaveBeenCalledWith('msk2', true)
  })
})

describe('clean-up', () => {
  test('one button turns off broken cards and extra copies', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    const banner = await screen.findByRole('region', { name: 'Clean-up' })
    expect(banner.textContent?.replace(/\s+/g, ' ')).toContain(
      '7 cards that are broken or extra copies are still on.',
    )
    await user.click(within(banner).getByRole('button', { name: 'Turn them off' }))
    expect(api.cleanUp).toHaveBeenCalledTimes(1)
    expect(await screen.findByText(/7 cards turned off/)).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Clean-up' })).not.toBeInTheDocument(),
    )
    expect(await open('Broken cards and extra copies')).toBeInTheDocument()
  })

  test('its folder lists each reason, and turning a card on keeps it on', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    await user.click(await screen.findByRole('button', { name: 'See them' }))
    expect(await open('Nothing on the front')).toBeInTheDocument()
    await user.click(await open('Extra copies'))
    await expectCount('1 result · 1 card')
    await user.click(
      await screen.findByRole('button', {
        name: /^(?!Actions for ).*Nerve injured in a midshaft humerus fracture/,
      }),
    )
    await user.click(await screen.findByRole('button', { name: 'Turn off' }))
    await user.click(await screen.findByRole('button', { name: 'Turn on' }))
    await waitFor(() => expect(api.restoreCards).toHaveBeenCalledWith([100_000]))
  })

  test('says when pictures have not downloaded yet', async () => {
    const api = spyApi(sampleData(), {
      checkUp: () =>
        Promise.resolve({
          reasons: [{ reason: 'missing-picture', cards: 40, on: 40 }],
          cards: 40,
          on: 0,
          mediaIncomplete: true,
        }),
    })
    render(<Harness api={api} place={{ by: 'cleanup', reason: null }} />)
    expect(await screen.findByText(/Most pictures aren't on this computer yet/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Turn them off' })).not.toBeInTheDocument()
  })
})

describe('searching', () => {
  test('from the top it searches everything', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    await user.type(screen.getByLabelText('Search cards'), 'plexus{Enter}')
    await expectCount('2 results · 168 cards')
    expect(api.searchCards).toHaveBeenLastCalledWith({
      text: 'plexus',
      state: 'all',
      kind: 'all',
      ...EVERYTHING,
      limit: 50,
    })
  })

  test('the type filter shows only pictures', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} place={ANATOMY} />)
    await expectCount('7 results · 192 cards')
    await user.click(screen.getByRole('radio', { name: 'Picture' }))
    await expectCount('3 results · 184 cards')
    expect(screen.getByText('Picture · 12 labels')).toBeInTheDocument()
    expect(screen.getByText('Picture · 83 labels · 2 copies')).toBeInTheDocument()
  })

  test('the Off filter narrows the list', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} place={ANATOMY} />)
    await results()
    await user.click(screen.getByRole('radio', { name: 'Off' }))
    await expectCount('1 result · 1 card')
    expect(screen.getByText('Boundaries of the suboccipital triangle')).toBeInTheDocument()
  })

  test('one action changes every result, shown or not', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} query={{ text: 'plexus', state: 'all', kind: 'all' }} />)
    await user.click(await screen.findByText('Change all 2 results'))
    await user.click(screen.getByRole('button', { name: 'Turn all off' }))
    const filter = { text: 'plexus', state: 'all', kind: 'all', ...EVERYTHING }
    expect(api.actOnSearch).toHaveBeenCalledWith(filter, 'suspend', undefined)
    expect(await screen.findByText('168 cards turned off.')).toBeInTheDocument()

    await user.click(await screen.findByText('Change all 2 results'))
    await user.type(screen.getByLabelText('Tag for all of them'), 'High yield')
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    expect(api.actOnSearch).toHaveBeenLastCalledWith(filter, 'addTag', 'High yield')
    expect(await screen.findByText('Tagged 168 notes "High yield".')).toBeInTheDocument()
  })

  test('no matches says what to change, with no empty list beside it', async () => {
    render(<Harness api={spyApi()} query={{ text: 'zzz', state: 'all', kind: 'all' }} />)
    expect(await screen.findByText(/No cards here match/)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Results' })).not.toBeInTheDocument()
  })

  test('long results page by fifty and count honestly', async () => {
    const user = userEvent.setup()
    const data = sampleData()
    const template = sampleGroup('sample:7')
    data.groups = Array.from({ length: 60 }, (_, index) => ({
      ...template,
      key: `g${index}`,
      question: `Card ${index + 1}`,
    }))
    render(<Harness api={spyApi(data)} place={{ by: 'deck', deckId: 30 }} />)
    await expectCount('Showing 50 of 60 results · 60 cards')
    await user.click(screen.getByRole('button', { name: 'Show 10 more' }))
    await expectCount('60 results · 60 cards')
    expect(screen.queryByRole('button', { name: /more$/ })).not.toBeInTheDocument()
  })
})

describe('an opened row', () => {
  test('says what it is, shows both sides, and turns off in place', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={ANATOMY} />)
    const row = await screen.findByRole('button', {
      name: /^(?!Actions for ).*Action of the trapezius/,
    })
    expect(within(row).getByText('Asked both ways')).toBeInTheDocument()
    await user.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByText('A front and a back, asked both ways')).toBeVisible()
    expect(screen.getByText(/Note type: Basic/)).toBeVisible()
    expect(screen.getByText('Elevates and rotates the scapula')).toBeVisible()
    expect(api.groupDetail).toHaveBeenCalledWith([2000], [20_000, 20_001])
    expect(screen.getByText('2 cards inside')).toBeVisible()

    const searches = vi.mocked(api.searchCards).mock.calls.length
    await user.click(screen.getByRole('button', { name: 'Turn off all 2' }))
    expect(await screen.findByRole('button', { name: 'Turn on' })).toBeInTheDocument()
    expect(api.setSuspended).toHaveBeenCalledWith([20_000, 20_001], true)
    // The same row node, still open: nothing under the cursor was rebuilt.
    const sameRow = screen.getByRole('button', {
      name: /^(?!Actions for ).*Action of the trapezius/,
    })
    expect(sameRow).toBe(row)
    expect(within(sameRow).getByText('Off')).toBeInTheDocument()
    expect(api.searchCards).toHaveBeenCalledTimes(searches)
  })

  test('one label of a picture can be turned off on its own', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={ANATOMY} />)
    const row = await screen.findByRole('button', {
      name: /^(?!Actions for ).*Muscles of the back/,
    })
    await user.click(row)
    expect(await screen.findByText('One picture with 12 labels, a card for each')).toBeVisible()
    expect(screen.getByText('Label 3')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Turn off Trapezius' }))
    expect(api.setSuspended).toHaveBeenCalledWith([10_000], true)
    expect(await screen.findByRole('button', { name: 'Turn on Trapezius' })).toBeInTheDocument()
    expect(within(row).getByText(/· 1 off$/)).toBeInTheDocument()
  })

  test('tags can be added and removed', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={ANATOMY} />)
    await user.click(
      await screen.findByRole('button', { name: /^(?!Actions for ).*Action of the trapezius/ }),
    )
    const tags = await screen.findByRole('list', { name: 'Tags on this card' })
    expect(within(tags).getByText('Anatomy › Back')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Add a tag'), 'Week 2{Enter}')
    expect(api.editTags).toHaveBeenCalledWith([2000], ['Week 2'], [])
    expect(await within(tags).findByText('Week 2')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Remove tag High yield' }))
    expect(api.editTags).toHaveBeenLastCalledWith([2000], [], ['High_yield'])
    await waitFor(() => expect(within(tags).queryByText('High yield')).not.toBeInTheDocument())
  })

  test('Edit in Anki opens every note in the row', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={ANATOMY} />)
    await user.click(
      await screen.findByRole('button', {
        name: /^(?!Actions for ).*Roots of the brachial plexus/,
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Edit in Anki' }))
    expect(api.openBrowser).toHaveBeenCalledWith([4000, 4001])
  })
})

describe('row labels', () => {
  test.each([
    ['sample:1', 'Picture · 12 labels'],
    ['sample:2', 'Asked both ways'],
    ['sample:3', 'Fill in the blank · 3 blanks'],
    ['sample:4', 'Question and answer · 2 copies'],
  ])('%s reads as %s', (key, label) => {
    expect(groupKindLabel(sampleGroup(key))).toBe(label)
  })

  test('a picture without a header is named by its labels', () => {
    const picture = { ...sampleGroup('sample:1'), question: '' }
    expect(groupTitle(picture)).toBe('Picture: Trapezius, Latissimus dorsi')
    expect(groupTitle({ ...picture, answer: '' })).toBe('Picture')
  })

  test('the status chip names the one thing worth knowing', () => {
    expect(groupStatus(sampleGroup('sample:5'))).toEqual({ label: 'Off', tone: 'suspended' })
    expect(groupStatus(sampleGroup('sample:2'))).toEqual({ label: '2 due', tone: 'due' })
    expect(groupStatus(sampleGroup('sample:7'))).toEqual({ label: 'New', tone: 'new' })
    expect(
      groupStatus({
        ...sampleGroup('sample:7'),
        cardIds: [1, 2],
        states: { new: 1, suspended: 1 },
      }),
    ).toEqual({ label: '1 off', tone: 'suspended' })
  })

  test.each([
    ['front-back', 1, 'A front and a back'],
    ['both-ways', 2, 'A front and a back, asked both ways'],
    ['many-ways', 10, 'One note asked 10 ways'],
    ['cloze', 3, 'One text with 3 blanks, a card for each'],
    ['cloze', 1, 'One text with one blank'],
    ['picture', 12, 'One picture with 12 labels, a card for each'],
    ['picture', 1, 'One picture, one label'],
  ] as const)('a %s of %i reads "%s"', (shape, cards, label) => {
    expect(shapeLabel(shape, cards)).toBe(label)
  })

  test('sections keep Python order and split on each new deck', () => {
    const [a, b] = [sampleGroup('sample:1'), sampleGroup('sample:7')]
    expect(sectionsOf([a, a, b, a]).map((section) => section.groups.length)).toEqual([2, 1, 1])
  })
})

describe('how a deck is filed', () => {
  const PHARMACOLOGY: Place = { by: 'deck', deckId: 50 }
  const picker = () => screen.findByRole('combobox', { name: 'Folders by' })
  const folderNames = async () => {
    await screen.findByRole('list', { name: 'Folders' })
    return screen
      .getAllByRole('button', { name: /^Open / })
      .map((button) => button.getAttribute('aria-label')?.replace('Open ', ''))
  }
  const saved = () => screen.getByTestId('folder-by').textContent

  test('a flat deck opens filed the way that fits it best, and says why', async () => {
    const api = spyApi()
    render(<Harness api={api} place={PHARMACOLOGY} />)
    expect(await folderNames()).toEqual([
      'Beta blockers',
      'ACE inhibitors',
      'Loop diuretics',
      'Other',
    ])
    const select = await picker()
    expect(select).toHaveValue('topic')
    expect(select).toHaveAccessibleDescription('3 folders hold 32 of 36 cards.')
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      'Date added · 3 folders',
      'Card type · 2 folders',
      'Topics · 3 folders · best fit',
      'One list',
    ])
    expect(api.groupings).toHaveBeenCalledWith(50, false)
    // Nothing was chosen, so nothing is remembered: the deck follows its best fit.
    expect(saved()).toBe('{}')
  })

  test('opening one of its folders lists that folder’s cards and shows the way back', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={PHARMACOLOGY} />)
    await user.click(await open('Loop diuretics'))
    await expectCount('2 results · 14 cards')
    expect(api.searchCards).toHaveBeenLastCalledWith({
      text: '',
      state: 'all',
      kind: 'all',
      deckId: 50,
      tag: null,
      scope: { kind: 'group', deckId: 50, grouping: 'topic', path: ['Loop diuretics'] },
      limit: 50,
    })
    const trail = within(screen.getByRole('navigation', { name: 'Folders' }))
    expect(trail.getByText('Loop diuretics')).toHaveAttribute('class', 'ls-crumb-current')
    await user.click(trail.getByRole('button', { name: 'Pharmacology' }))
    expect(await open('Beta blockers')).toBeInTheDocument()
  })

  test('the cards with no folder are still one click away', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} place={PHARMACOLOGY} />)
    await user.click(await open('Other'))
    await expectCount('1 result · 4 cards')
  })

  test('a folder’s switch turns its cards off', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={PHARMACOLOGY} />)
    const toggle = await screen.findByRole('switch', { name: 'Beta blockers' })
    expect(toggle).toBeChecked()
    await user.click(toggle)
    expect(api.switchFolder).toHaveBeenCalledWith(50, 'topic', ['Beta blockers'], false)
    expect(await screen.findByText('Beta blockers is off: 11 cards turned off.')).toBeVisible()
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Beta blockers' })).not.toBeChecked(),
    )
  })

  test('choosing another way refiles the deck and is remembered for it', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} place={PHARMACOLOGY} />)
    await user.selectOptions(await picker(), 'added')
    expect(await open('Sep 8, 2025')).toBeInTheDocument()
    expect(await folderNames()).toEqual(['Sep 8, 2025', 'Sep 10, 2025', 'Sep 15, 2025'])
    expect(await picker()).toHaveAccessibleDescription('3 folders hold every card.')
    expect(saved()).toBe('{"50":"added"}')

    // Choosing the best fit again forgets the choice.
    await user.selectOptions(await picker(), 'topic')
    expect(await open('Beta blockers')).toBeInTheDocument()
    expect(saved()).toBe('{}')
  })

  test('one list shows the cards with no folders', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} place={PHARMACOLOGY} />)
    await user.selectOptions(await picker(), 'none')
    await expectCount('6 results · 36 cards')
    expect(screen.queryByRole('list', { name: 'Folders' })).not.toBeInTheDocument()
    expect(saved()).toBe('{"50":"none"}')
  })

  test('a deck with subdecks opens on them, and offers its other ways', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} place={ANATOMY} />)
    expect(await open('MSK/I')).toBeInTheDocument()
    const select = await picker()
    expect(select).toHaveValue('subdeck')
    expect(select).toHaveAccessibleDescription(
      '4 folders hold every card. Its tags make the same folders.',
    )
    // The picker is the deck's own, so the collection-wide one steps aside.
    expect(screen.queryByRole('radio', { name: 'Tag' })).not.toBeInTheDocument()

    await user.selectOptions(select, 'tag:anatomy')
    expect(await folderNames()).toEqual(['Back', 'Upper limb', 'No tag here'])
    expect(saved()).toBe('{"10":"tag:anatomy"}')
  })

  test('the choice holds on the way down through subdecks', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} place={ANATOMY} />)
    await user.click(await open('MSK/I'))
    await user.click(await open('Anatomy - cadaver (USUHS)'))
    expect(await picker()).toHaveValue('subdeck')
    // Choosing from inside a subdeck refiles the whole deck from its top.
    await user.selectOptions(await picker(), 'topic')
    expect(await folderNames()).toEqual(['Back', 'Trapezius', 'Brachial plexus', 'Other'])
    const trail = within(screen.getByRole('navigation', { name: 'Folders' }))
    expect(trail.getByText('USU Official Anatomy Deck')).toHaveAttribute(
      'class',
      'ls-crumb-current',
    )
  })

  test('a remembered choice is used instead of the best fit', async () => {
    render(<Harness api={spyApi()} place={ANATOMY} folderBy={{ '10': 'tag:anatomy' }} />)
    expect(await folderNames()).toEqual(['Back', 'Upper limb', 'No tag here'])
    expect(await picker()).toHaveValue('tag:anatomy')
  })

  test('a remembered choice the deck no longer offers gives way to the best fit', async () => {
    render(<Harness api={spyApi()} place={PHARMACOLOGY} folderBy={{ '50': 'tag:gone' }} />)
    expect(await open('Beta blockers')).toBeInTheDocument()
    expect(await picker()).toHaveValue('topic')
  })

  test('a saved folder of a way the deck no longer offers opens the deck instead', async () => {
    const gone: Place = { by: 'group', deckId: 50, grouping: 'tag:gone', path: ['Old'] }
    render(<Harness api={spyApi()} place={gone} />)
    expect(await open('Beta blockers')).toBeInTheDocument()
  })

  test('a small deck with nothing to file by is one list, with topics on offer', async () => {
    render(<Harness api={spyApi()} place={{ by: 'deck', deckId: 30 }} />)
    await expectCount('3 results · 3 cards')
    const select = await picker()
    expect(select).toHaveValue('none')
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Topics · 2 folders', 'One list · best fit'])
    expect(screen.queryByRole('list', { name: 'Folders' })).not.toBeInTheDocument()
  })

  test('a deck with one way to file it shows no picker', async () => {
    render(<Harness api={spyApi()} place={{ by: 'deck', deckId: 40 }} />)
    expect(await open('Vowels')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('status', { name: 'Loading folders' })).toBeNull(),
    )
    expect(screen.queryByRole('combobox', { name: 'Folders by' })).not.toBeInTheDocument()
  })

  test('weeks are asked for only when the student is at USU', async () => {
    const api = spyApi()
    render(<Harness api={api} place={PHARMACOLOGY} usu />)
    await picker()
    expect(api.groupings).toHaveBeenCalledWith(50, true)
  })

  test('a failure to read the deck’s ways still shows its cards, and can be retried', async () => {
    const user = userEvent.setup()
    const groupings = vi
      .fn<Api['groupings']>()
      .mockRejectedValueOnce(new Error('Anki is busy.'))
      .mockImplementation((deckId, weeks) => spyApi().groupings(deckId, weeks))
    render(<Harness api={spyApi(sampleData(), { groupings })} place={PHARMACOLOGY} />)
    expect(await screen.findByText('Anki is busy.')).toBeVisible()
    await expectCount('6 results · 36 cards')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await open('Beta blockers')).toBeInTheDocument()
  })
})

describe('selection', () => {
  const LESSON: Place = { by: 'deck', deckId: 30 }

  test('ticked rows are switched together from the bar, and Undo puts them back', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={LESSON} />)
    const list = await results()
    expect(screen.queryByRole('button', { name: /^Turn \d+ cards? o(ff|n)$/ })).toBeNull()
    await user.click(within(list).getByRole('checkbox', { name: /^Select all \d+ listed$/ }))
    const act = screen.getByRole('button', { name: /^Turn \d+ cards? off$/ })
    await user.click(act)
    await waitFor(() => expect(api.setSuspended).toHaveBeenCalled())
    expect(vi.mocked(api.setSuspended).mock.calls.every((call) => call[1])).toBe(true)
    expect(await within(list).findByText(/cards? turned off\.$/)).toBeInTheDocument()
    // The bar goes away once the selection is used.
    expect(screen.queryByRole('button', { name: /^Turn \d+ cards? o(ff|n)$/ })).toBeNull()
    await user.click(within(list).getByRole('button', { name: 'Undo' }))
    expect(await within(list).findByText(/^Undid: .* turned on\.$/)).toBeInTheDocument()
    expect(vi.mocked(api.setSuspended).mock.calls.at(-1)?.[1]).toBe(false)
  })

  test('one ticked row shows the bar, and Clear puts it away', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} place={LESSON} />)
    const list = await results()
    const boxes = within(list).getAllByRole('checkbox', { name: /^Select: / })
    await user.click(boxes[0]!)
    expect(screen.getByText('1')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect(boxes[0]).not.toBeChecked()
  })
})

describe('more states and a wider search', () => {
  test('Learning, Review and Buried are states to show', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={ANATOMY} query={{ text: 'a', state: 'all', kind: 'all' }} />)
    await user.click(await screen.findByRole('radio', { name: 'Learning' }))
    await waitFor(() =>
      expect(api.searchCards).toHaveBeenCalledWith(expect.objectContaining({ state: 'learning' })),
    )
    expect(screen.getByRole('radio', { name: 'Review' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Buried' })).toBeInTheDocument()
  })

  test('a search inside a folder says so and can be widened to every card', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(
      <Harness
        api={api}
        place={{ by: 'deck', deckId: 30 }}
        query={{ text: 'zzzz', state: 'all', kind: 'all' }}
      />,
    )
    expect(await screen.findByText(/Searched in MSK Week 1\./)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Search every card' }))
    await waitFor(() =>
      expect(api.searchCards).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'zzzz', deckId: null }),
      ),
    )
    expect(screen.queryByText(/Searched in/)).toBeNull()
  })
})

describe('folders in place', () => {
  function TreeHarness({ api }: { api: Api }) {
    const [place, setPlace] = useState<Place>(TOP_PLACES.deck)
    const [query, setQuery] = useState(DEFAULT_PREFS.search)
    return (
      <CardsTab
        api={api}
        query={query}
        place={place}
        usu={false}
        folderBy={{}}
        folderOpen="inPlace"
        onFolderOpenChange={vi.fn()}
        onQueryChange={setQuery}
        onPlaceChange={setPlace}
        onFolderByChange={vi.fn()}
      />
    )
  }

  test('a folder opens under itself and its cards list beside the tree', async () => {
    const user = userEvent.setup()
    render(<TreeHarness api={spyApi()} />)
    const tree = await screen.findByRole('navigation', { name: 'Folder tree' })
    // Every card is listed on arrival, before any folder is picked.
    expect(await results()).toBeInTheDocument()
    await user.click(await within(tree).findByRole('button', { name: 'Open MSK Week 1' }))
    // The other decks are still there: nothing was replaced by a new page.
    expect(within(tree).getByRole('button', { name: 'Open Korean vocabulary' })).toBeInTheDocument()
    expect(within(tree).getByRole('button', { name: 'Open MSK Week 1' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(await results()).toBeInTheDocument()
  })

  test('the arrow shows what is inside without leaving, with a switch on each row', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<TreeHarness api={api} />)
    const tree = await screen.findByRole('navigation', { name: 'Folder tree' })
    await user.click(await within(tree).findByRole('button', { name: 'Expand Korean vocabulary' }))
    const vowels = await within(tree).findByRole('switch', { name: 'Vowels' })
    await user.click(vowels)
    await waitFor(() => expect(api.switchDeck).toHaveBeenCalledWith(41, false, true))
    await user.click(within(tree).getByRole('button', { name: 'Collapse Korean vocabulary' }))
    expect(within(tree).queryByRole('switch', { name: 'Vowels' })).not.toBeInTheDocument()
  })
})

describe('a card’s menu and shortcuts', () => {
  const BACK: Place = { by: 'deck', deckId: 15 }
  const TRAPEZIUS = 'Action of the trapezius'
  const LATISSIMUS = 'Latissimus dorsi is innervated by the thoracodorsal nerve (C6 to C8)'
  const rowButton = (title: string) =>
    screen.findByRole('button', { name: (name) => name.startsWith(title) })
  const menuFor = (label: string) => screen.findByRole('menu', { name: `Actions for ${label}` })
  const itemNames = (menu: HTMLElement) =>
    within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.querySelector('.ls-menu-label')?.textContent)
  const choose = async (
    user: ReturnType<typeof userEvent.setup>,
    menu: HTMLElement,
    name: string,
  ) => user.click(within(menu).getByRole('menuitem', { name: (label) => label.startsWith(name) }))
  const status = (text: string) => screen.findByText(text, { selector: '[role="status"]' })
  const openBack = async () => {
    const api = spyApi()
    render(<Harness api={api} place={BACK} />)
    await expectCount('4 results · 23 cards')
    return api
  }

  test('right-clicking a card opens its actions, with the keys that do the same', async () => {
    await openBack()
    fireEvent.contextMenu(await rowButton(TRAPEZIUS), { clientX: 120, clientY: 140 })
    const menu = await menuFor(TRAPEZIUS)
    expect(itemNames(menu)).toEqual([
      'Turn off',
      'Tags…',
      'Move to a deck…',
      'Edit in Anki',
      'Copy text',
      'Go to its deck',
      'Select',
      'Delete…',
    ])
    expect(within(menu).getByText(TRAPEZIUS)).toHaveClass('ls-menu-title')
    expect(menu).toHaveStyle({ left: '120px', top: '140px' })
    // The first action has focus, so arrows and Enter work straight away.
    expect(within(menu).getByRole('menuitem', { name: /^Turn off/ })).toHaveFocus()
  })

  test('the More button opens the same menu, and Escape gives focus back', async () => {
    const user = userEvent.setup()
    await openBack()
    const more = screen.getByRole('button', { name: `Actions for ${TRAPEZIUS}` })
    await user.click(more)
    expect(await menuFor(TRAPEZIUS)).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(more).toHaveFocus()
  })

  test('with text selected, the right-click is left alone for copying', async () => {
    await openBack()
    const getSelection = vi
      .spyOn(window, 'getSelection')
      .mockReturnValue({ toString: () => 'trapezius' } as Selection)
    fireEvent.contextMenu(await rowButton(TRAPEZIUS), { clientX: 10, clientY: 10 })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    getSelection.mockRestore()
  })

  test('Turn off in the menu turns the card off and can be undone', async () => {
    const user = userEvent.setup()
    const api = await openBack()
    fireEvent.contextMenu(await rowButton(TRAPEZIUS), { clientX: 10, clientY: 10 })
    await choose(user, await menuFor(TRAPEZIUS), 'Turn off')
    expect(await status('2 cards turned off.')).toBeVisible()
    expect(api.setSuspended).toHaveBeenLastCalledWith([20000, 20001], true)
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await status('Undid: 2 cards turned on.')).toBeVisible()
  })

  test('Tags shows what the card has, removes one, adds one, and undoes the last change', async () => {
    const user = userEvent.setup()
    const api = await openBack()
    fireEvent.contextMenu(await rowButton(TRAPEZIUS), { clientX: 10, clientY: 10 })
    await choose(user, await menuFor(TRAPEZIUS), 'Tags')

    const dialog = await screen.findByRole('dialog', { name: `Tags: ${TRAPEZIUS}` })
    const tags = await within(dialog).findByRole('list', { name: 'Tags on these cards' })
    expect(
      within(tags)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Anatomy › BackRemove', 'High yieldRemove'])
    expect(within(dialog).getByRole('textbox', { name: 'Add a tag' })).toHaveFocus()

    await user.click(within(dialog).getByRole('button', { name: 'Remove tag High yield' }))
    expect(api.editTags).toHaveBeenLastCalledWith([2000], [], ['High_yield'])
    await waitFor(() => expect(within(dialog).queryByText('High yield')).not.toBeInTheDocument())

    await user.type(within(dialog).getByRole('textbox', { name: 'Add a tag' }), 'Exam 2{Enter}')
    expect(api.editTags).toHaveBeenLastCalledWith([2000], ['Exam 2'], [])
    expect(await within(dialog).findByText('Exam 2')).toBeVisible()
    expect(screen.getByTestId('recent-tags')).toHaveTextContent('["Exam 2"]')

    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await status('Tagged 1 note "Exam 2".')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(api.undoChange).toHaveBeenCalledWith('Change tags')
    expect(await status('Undid: Tagged 1 note "Exam 2".')).toBeVisible()
  })

  test('a tag used lately is one click in the menu', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={BACK} recentTags={['Exam 2', 'Weak spot']} />)
    await expectCount('4 results · 23 cards')
    fireEvent.contextMenu(await rowButton(TRAPEZIUS), { clientX: 10, clientY: 10 })
    const menu = await menuFor(TRAPEZIUS)
    expect(itemNames(menu)).toContain('Tag "Weak spot"')
    await choose(user, menu, 'Tag "Exam 2"')
    expect(api.editTags).toHaveBeenCalledWith([2000], ['Exam 2'], [])
    expect(await status('Tagged 1 note "Exam 2".')).toBeVisible()
  })

  test('Move sends the card to the chosen deck, and it leaves this folder', async () => {
    const user = userEvent.setup()
    const api = await openBack()
    fireEvent.contextMenu(await rowButton(TRAPEZIUS), { clientX: 10, clientY: 10 })
    await choose(user, await menuFor(TRAPEZIUS), 'Move to a deck')

    const dialog = await screen.findByRole('dialog', { name: `Move: ${TRAPEZIUS}` })
    const move = within(dialog).getByRole('button', { name: 'Move 2 cards' })
    expect(move).toBeDisabled()
    await user.type(await within(dialog).findByRole('combobox', { name: 'Move to' }), 'MSK Week')
    await user.click(within(dialog).getByRole('option', { name: 'MSK Week 1' }))
    await user.click(move)

    expect(api.moveCards).toHaveBeenCalledWith([20000, 20001], 30)
    expect(await status('Moved 2 cards to MSK Week 1.')).toBeVisible()
    await expectCount('3 results · 21 cards')
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(api.undoChange).toHaveBeenCalledWith('Move cards to MSK Week 1')
    await expectCount('4 results · 23 cards')
  })

  test('Delete says exactly what goes, waits for a second press, and can be undone', async () => {
    const user = userEvent.setup()
    const api = await openBack()
    fireEvent.contextMenu(await rowButton(TRAPEZIUS), { clientX: 10, clientY: 10 })
    await choose(user, await menuFor(TRAPEZIUS), 'Delete')

    const dialog = await screen.findByRole('dialog', { name: `Delete: ${TRAPEZIUS}` })
    expect(await within(dialog).findByText(/This deletes/)).toHaveTextContent(
      'This deletes 1 note and all 2 cards made from it, with their study history.',
    )
    // Cancel has focus, so Enter or a stray key can't delete anything.
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    expect(api.deleteNotes).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole('button', { name: 'Delete 1 note' }))
    expect(api.deleteNotes).toHaveBeenCalledWith([2000])
    expect(await status('Deleted 1 note (2 cards).')).toBeVisible()
    await expectCount('3 results · 21 cards')

    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(api.undoChange).toHaveBeenCalledWith('Delete 1 note')
    await expectCount('4 results · 23 cards')
  })

  test('cancelling a delete changes nothing', async () => {
    const user = userEvent.setup()
    const api = await openBack()
    fireEvent.contextMenu(await rowButton(TRAPEZIUS), { clientX: 10, clientY: 10 })
    await choose(user, await menuFor(TRAPEZIUS), 'Delete')
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(api.deleteNotes).not.toHaveBeenCalled()
    await expectCount('4 results · 23 cards')
  })

  test('on a selected card the menu acts on the whole selection', async () => {
    const user = userEvent.setup()
    const api = await openBack()
    await user.click(screen.getByRole('checkbox', { name: `Select: ${TRAPEZIUS}` }))
    await user.click(screen.getByRole('checkbox', { name: `Select: ${LATISSIMUS}` }))
    fireEvent.contextMenu(await rowButton(LATISSIMUS), { clientX: 10, clientY: 10 })

    const menu = await menuFor('2 selected')
    expect(within(menu).getByText('2 selected · 5 cards')).toBeVisible()
    expect(itemNames(menu)).toEqual([
      'Turn off',
      'Tags…',
      'Move to a deck…',
      'Edit in Anki',
      'Clear the selection',
      'Delete…',
    ])
    await choose(user, menu, 'Delete')
    const dialog = await screen.findByRole('dialog', { name: 'Delete: 2 selected' })
    await user.click(await within(dialog).findByRole('button', { name: 'Delete 2 notes' }))
    expect(api.deleteNotes).toHaveBeenCalledWith([2000, 3000])
    await expectCount('2 results · 18 cards')
  })

  test('on a card outside the selection the menu acts on that card alone', async () => {
    const user = userEvent.setup()
    await openBack()
    await user.click(screen.getByRole('checkbox', { name: `Select: ${LATISSIMUS}` }))
    fireEvent.contextMenu(await rowButton(TRAPEZIUS), { clientX: 10, clientY: 10 })
    expect(await menuFor(TRAPEZIUS)).toBeInTheDocument()
  })

  test('the selection bar’s More button opens the selection’s menu', async () => {
    const user = userEvent.setup()
    await openBack()
    await user.click(screen.getByRole('checkbox', { name: `Select: ${TRAPEZIUS}` }))
    await user.click(screen.getByRole('checkbox', { name: `Select: ${LATISSIMUS}` }))
    await user.click(screen.getByRole('button', { name: 'More' }))
    expect(await menuFor('2 selected')).toBeInTheDocument()
  })

  test('Shift-click selects every card between the last pick and this one', async () => {
    const user = userEvent.setup()
    await openBack()
    const boxes = screen.getAllByRole('checkbox', { name: /^Select: / })
    await user.click(boxes[0]!)
    await user.keyboard('{Shift>}')
    await user.click(boxes[3]!)
    await user.keyboard('{/Shift}')
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([true, true, true, true])
  })

  test('keys go through the list: move, select, switch, and open the menu', async () => {
    const user = userEvent.setup()
    const api = await openBack()
    const rows = screen
      .getAllByRole('button', { expanded: false })
      .filter((button) => button.classList.contains('ls-card-summary'))
    rows[0]!.focus()
    await user.keyboard('j')
    expect(rows[1]).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(rows[2]).toHaveFocus()
    await user.keyboard('k')
    expect(rows[1]).toHaveFocus()

    await user.keyboard('x')
    expect(screen.getByText('1', { selector: '.ls-bar .ls-num' })).toBeVisible()
    await user.keyboard('{Escape}')
    expect(document.querySelector('.ls-bar')).toBeNull()

    await user.keyboard('s')
    expect(await status('2 cards turned off.')).toBeVisible()
    expect(api.setSuspended).toHaveBeenLastCalledWith([20000, 20001], true)

    await user.keyboard('.')
    const menu = await menuFor(TRAPEZIUS)
    // A key pressed in the menu belongs to the menu: "s" must not switch the row again.
    await user.keyboard('s{Escape}')
    expect(menu).not.toBeInTheDocument()
    expect(api.setSuspended).toHaveBeenCalledTimes(1)
    expect(rows[1]).toHaveFocus()
  })

  test('T, M, E and Delete open the same things the menu does', async () => {
    const user = userEvent.setup()
    const api = await openBack()
    const row = await rowButton(TRAPEZIUS)
    row.focus()
    await user.keyboard('t')
    await user.click(
      within(await screen.findByRole('dialog', { name: `Tags: ${TRAPEZIUS}` })).getByRole(
        'button',
        {
          name: 'Close',
        },
      ),
    )
    // Focus is back on the row, so the next key still means this card.
    expect(row).toHaveFocus()
    await user.keyboard('m')
    expect(await screen.findByRole('dialog', { name: `Move: ${TRAPEZIUS}` })).toBeVisible()
    await user.keyboard('{Escape}')
    await user.keyboard('{Delete}')
    expect(await screen.findByRole('dialog', { name: `Delete: ${TRAPEZIUS}` })).toBeVisible()
    await user.keyboard('{Escape}')
    await user.keyboard('e')
    expect(api.openBrowser).toHaveBeenCalledWith([2000])
    expect(api.deleteNotes).not.toHaveBeenCalled()
  })

  test('Ctrl+A selects every listed card, / goes to search, ? shows the keys', async () => {
    const user = userEvent.setup()
    await openBack()
    const row = await rowButton(TRAPEZIUS)
    row.focus()
    await user.keyboard('{Control>}a{/Control}')
    expect(screen.getByText('4', { selector: '.ls-bar .ls-num' })).toBeVisible()

    await user.keyboard('?')
    const keys = screen.getByRole('dialog', { name: 'Keys on the Cards tab' })
    expect(within(keys).getByText('Move between cards')).toBeVisible()
    await user.keyboard('{Escape}')
    expect(row).toHaveFocus()

    await user.keyboard('/')
    expect(screen.getByRole('searchbox', { name: 'Search cards' })).toHaveFocus()
    // Typing in the search box is typing: no card is switched or deleted.
    await user.keyboard('s')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('letters typed inside an opened card are not shortcuts', async () => {
    const user = userEvent.setup()
    const api = await openBack()
    await user.click(await rowButton(TRAPEZIUS))
    const box = await screen.findByPlaceholderText('Add a tag, e.g. High yield')
    await user.type(box, 'stem')
    expect(box).toHaveValue('stem')
    expect(api.setSuspended).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('Copy text puts the question and answer on the clipboard', async () => {
    const user = userEvent.setup()
    await openBack()
    fireEvent.contextMenu(await rowButton(TRAPEZIUS), { clientX: 10, clientY: 10 })
    await choose(user, await menuFor(TRAPEZIUS), 'Copy text')
    expect(await status('Copied the card’s text.')).toBeVisible()
    expect(await navigator.clipboard.readText()).toBe(
      'Action of the trapezius\nElevates and rotates the scapula',
    )
  })

  test('Go to its deck opens the deck the card lives in', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} query={{ text: 'trapezius', state: 'all', kind: 'all' }} />)
    fireEvent.contextMenu(await rowButton(TRAPEZIUS), { clientX: 10, clientY: 10 })
    await choose(user, await menuFor(TRAPEZIUS), 'Go to its deck')
    const trail = within(await screen.findByRole('navigation', { name: 'Folders' }))
    expect(trail.getByText('Back')).toHaveAttribute('class', 'ls-crumb-current')
  })
})

describe('a folder’s menu', () => {
  const menuFor = (label: string) => screen.findByRole('menu', { name: `Actions for ${label}` })
  const labels = (menu: HTMLElement) =>
    within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.querySelector('.ls-menu-label')?.textContent)

  test('right-clicking a deck offers to open, tag or study it', async () => {
    render(<Harness api={spyApi()} />)
    fireEvent.contextMenu(await open('MSK Week 1'), { clientX: 30, clientY: 40 })
    expect(labels(await menuFor('MSK Week 1'))).toEqual([
      'Open',
      'Tag its cards…',
      'Study this deck',
    ])
  })

  test('a lesson can be switched from its menu', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={{ by: 'deck', deckId: 14 }} />)
    fireEvent.contextMenu(await open('Back'), { clientX: 30, clientY: 40 })
    const menu = await menuFor('Back')
    expect(labels(menu)).toEqual([
      'Open',
      'Turn on only this',
      'Turn off',
      'Tag its cards…',
      'Study this deck',
    ])
    await user.click(within(menu).getByRole('menuitem', { name: 'Turn off' }))
    expect(api.switchDeck).toHaveBeenCalledWith(15, false, true)
  })

  test('Tag its cards tags every card in the folder, whatever is being searched', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} query={{ text: 'trapezius', state: 'due', kind: 'all' }} />)
    fireEvent.contextMenu(await open('MSK Week 1'), { clientX: 30, clientY: 40 })
    await user.click(within(await menuFor('MSK Week 1')).getByRole('menuitem', { name: /^Tag/ }))

    const dialog = await screen.findByRole('dialog', { name: 'Tag every card in MSK Week 1' })
    await user.type(within(dialog).getByRole('textbox', { name: 'Tag' }), 'Exam 2')
    await user.click(within(dialog).getByRole('button', { name: 'Add tag' }))

    expect(api.actOnSearch).toHaveBeenCalledWith(
      { text: '', state: 'all', kind: 'all', deckId: 30, tag: null, scope: null },
      'addTag',
      'Exam 2',
    )
    expect(await screen.findByText('Tagged 3 notes in MSK Week 1 "Exam 2".')).toBeVisible()
    expect(screen.getByTestId('recent-tags')).toHaveTextContent('["Exam 2"]')
  })

  test('Study starts the deck', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    fireEvent.contextMenu(await open('MSK Week 1'), { clientX: 30, clientY: 40 })
    await user.click(
      within(await menuFor('MSK Week 1')).getByRole('menuitem', { name: 'Study this deck' }),
    )
    expect(api.study).toHaveBeenCalledWith(30)
  })

  test('folders in the tree have the same menu', async () => {
    const api = spyApi()
    render(
      <CardsTab
        api={api}
        query={DEFAULT_PREFS.search}
        place={TOP_PLACES.deck}
        usu={false}
        folderBy={{}}
        folderOpen="inPlace"
        onQueryChange={() => undefined}
        onPlaceChange={() => undefined}
        onFolderByChange={() => undefined}
      />,
    )
    const tree = within(await screen.findByRole('navigation', { name: 'Folder tree' }))
    fireEvent.contextMenu(await tree.findByRole('button', { name: 'Open MSK Week 1' }), {
      clientX: 30,
      clientY: 40,
    })
    expect(labels(await menuFor('MSK Week 1'))).toEqual([
      'Open',
      'Tag its cards…',
      'Study this deck',
    ])
  })
})

describe('changes on the Cards tab can be taken back', () => {
  test('a folder switch says what it did and offers Undo', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={{ by: 'deck', deckId: 14 }} />)
    const toggle = await screen.findByRole('switch', { name: 'Back' })
    await user.click(toggle)
    // The switch moves before Anki answers.
    expect(toggle).not.toBeChecked()
    expect(await screen.findByText('Back is off: 232 cards turned off.')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(api.undoChange).toHaveBeenCalledWith(expect.stringMatching(/^Turn off .*Back$/))
    expect(await screen.findByText('Undid: Back is off: 232 cards turned off.')).toBeVisible()
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Back' })).toBeChecked())
  })

  test('the clean-up offers Undo too', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    await user.click(await screen.findByRole('button', { name: 'Turn them off' }))
    expect(await screen.findByText('7 cards turned off.')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(api.undoChange).toHaveBeenCalledWith('Clean up cards')
  })

  test('Turn on only this turns the rest of its deck off, as one step', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={{ by: 'deck', deckId: 14 }} />)
    fireEvent.contextMenu(await open('Back'), { clientX: 30, clientY: 40 })
    const menu = await screen.findByRole('menu', { name: 'Actions for Back' })
    await user.click(within(menu).getByRole('menuitem', { name: 'Turn on only this' }))
    expect(api.onlyThis).toHaveBeenCalledWith({ kind: 'deck', deckId: 15 })
    expect(await screen.findByText(/^Only Back is on: /)).toBeVisible()
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Vertebral Canal' })).not.toBeChecked(),
    )
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(api.undoChange).toHaveBeenCalledWith(expect.stringMatching(/^Turn on only .*Back$/))
  })

  test('a folder of a deck filed by topic can be the only one on', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={{ by: 'deck', deckId: 50 }} />)
    fireEvent.contextMenu(await open('Beta blockers'), { clientX: 30, clientY: 40 })
    const menu = await screen.findByRole('menu', { name: 'Actions for Beta blockers' })
    await user.click(within(menu).getByRole('menuitem', { name: 'Turn on only this' }))
    expect(api.onlyThis).toHaveBeenCalledWith({
      kind: 'folder',
      deckId: 50,
      grouping: 'topic',
      path: ['Beta blockers'],
    })
  })
})

describe('what the numbers on Cards mean', () => {
  test('a deck says "to study", the figure Today and Start use', async () => {
    render(<Harness api={spyApi()} />)
    const row = (await open('MSK Week 1')).closest('li')
    expect(row).toHaveTextContent('21 to study')
    expect(row).not.toHaveTextContent('21 due')
  })

  test('Missed and Flagged narrow the list', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={ANATOMY} />)
    await expectCount('7 results · 192 cards')
    await user.click(screen.getByRole('radio', { name: 'Missed' }))
    await expectCount('1 result · 2 cards')
    expect(api.searchCards).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'missed' }))
    await user.click(screen.getByRole('radio', { name: 'Flagged' }))
    await expectCount('1 result · 2 cards')
  })
})

describe('the card menu can be switched off, and says once how to use it', () => {
  const BACK: Place = { by: 'deck', deckId: 15 }

  test('a one-time tip sits beside the list until it is closed', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} place={BACK} />)
    const tip = await screen.findByRole('note')
    expect(tip).toHaveTextContent('Right-click a card for its menu, or press ? for the keys.')
    await user.click(within(tip).getByRole('button', { name: 'Close tip' }))
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  test('with it off there is no menu, no keys and no tip', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} place={BACK} cardMenu={false} />)
    await expectCount('4 results · 23 cards')
    expect(screen.queryByRole('button', { name: /^Actions for/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
    const row = await screen.findByRole('button', {
      name: (name) => name.startsWith('Action of the trapezius'),
    })
    fireEvent.contextMenu(row, { clientX: 10, clientY: 10 })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    row.focus()
    await user.keyboard('s')
    expect(api.setSuspended).not.toHaveBeenCalled()
  })
})

describe('the layout follows the room it has', () => {
  test('on a wide screen an opened card shows beside the list', async () => {
    const original = globalThis.ResizeObserver
    // A results area 1,600 pixels wide, as on a 34-inch monitor.
    class Wide {
      constructor(private readonly report: ResizeObserverCallback) {}
      observe(target: Element) {
        const entry = { target, contentRect: { width: 1600 } } as unknown as ResizeObserverEntry
        this.report([entry], this)
      }
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = Wide
    try {
      const user = userEvent.setup()
      render(<Harness api={spyApi()} place={{ by: 'deck', deckId: 15 }} />)
      const pane = await screen.findByRole('complementary', { name: 'Opened card' })
      expect(pane).toHaveTextContent('Open a card to see its sides')
      await user.click(
        await screen.findByRole('button', {
          name: (name) => name.startsWith('Action of the trapezius'),
        }),
      )
      expect(within(pane).getByRole('heading', { name: 'Action of the trapezius' })).toBeVisible()
      expect(await within(pane).findByText('Elevates and rotates the scapula')).toBeVisible()
      // Nothing opens under the row itself.
      expect(document.querySelector('.ls-card-detail')).toBeNull()
      await user.click(within(pane).getByRole('button', { name: 'Close the card' }))
      expect(pane).toHaveTextContent('Open a card to see its sides')
    } finally {
      globalThis.ResizeObserver = original
    }
  })

  test('on a phone the folder tree folds to one line, and closes once a folder is picked', async () => {
    // A phone-width window: only the narrow query holds.
    const saved = Object.getOwnPropertyDescriptor(window, 'matchMedia')
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query.includes('max-width: 760px'),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    })
    try {
      const user = userEvent.setup()
      render(<Harness api={spyApi()} folderOpen="inPlace" />)
      const fold = (await screen.findByText(/^Folders/, { selector: 'summary' })).closest('details')
      expect(fold).not.toBeNull()
      expect(fold).toHaveAttribute('open')
      const tree = within(await screen.findByRole('navigation', { name: 'Folder tree' }))
      await user.click(await tree.findByRole('button', { name: 'Open MSK Week 1' }))
      await waitFor(() => expect(fold).not.toHaveAttribute('open'))
      expect(fold).toHaveTextContent('Folders · MSK Week 1')
    } finally {
      if (saved === undefined) Reflect.deleteProperty(window, 'matchMedia')
      else Object.defineProperty(window, 'matchMedia', saved)
    }
  })
})
