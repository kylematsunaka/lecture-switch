import { useCallback, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { Api, CardFilter } from '../api'
import { DeckSwitch, LoadError, Message, Segmented, SkeletonRows, type Choice } from '../controls'
import {
  CLEANUP_TITLE,
  crumbsFor,
  filterFor,
  foldersAt,
  type Crumb,
  type Folder,
  type FolderSection,
  type Sources,
  type SwitchTarget,
} from '../folders'
import { activeChoice, isPlain } from '../filing'
import { FolderBy } from '../FolderBy'
import { breakable, formatCount } from '../format'
import { Icon } from '../Icon'
import { deckPath } from '../labels'
import { Menu, type MenuItem, type MenuPoint } from '../Menu'
import {
  isTop,
  TOP_PLACES,
  type BrowseBy,
  type FolderOpen,
  type Place,
  type Prefs,
} from '../storage'
import { buildTree, pathTo } from '../tree'
import type {
  CardGroup,
  CardStateFilter,
  CheckUp,
  GroupFolder,
  GroupingsData,
  GroupKindFilter,
  GroupResults,
  SearchAction,
} from '../types'
import { errorMessage, useLoad } from '../useLoad'
import {
  cardIdsOf,
  copyText,
  DeleteDialog,
  FolderTagDialog,
  MAX_TAG_NOTES,
  MoveDialog,
  noteIdsOf,
  rowsLabel,
  rowText,
  SHORTCUTS,
  TagsDialog,
  type Outcome,
} from './CardActions'
import { FolderTree, placeKey } from './FolderTree'
import { GroupRow, groupKindLabel, groupStatus, groupTitle, switchGroup } from './GroupRow'

export { groupKindLabel, groupStatus, groupTitle }

const PAGE = 50
const MAX_SHOWN = 200
const MAX_NOTES_IN_BROWSER = 500
// Tags used lately that a card's menu offers as one click.
const MAX_QUICK_TAGS = 3

const STATE_CHOICES: readonly Choice<CardStateFilter>[] = [
  { value: 'all', label: 'All' },
  { value: 'due', label: 'Due' },
  { value: 'learning', label: 'Learning' },
  { value: 'new', label: 'New' },
  { value: 'review', label: 'Review' },
  { value: 'buried', label: 'Buried' },
  { value: 'suspended', label: 'Off' },
]

const KIND_CHOICES: readonly Choice<GroupKindFilter>[] = [
  { value: 'all', label: 'All' },
  { value: 'basic', label: 'Question and answer' },
  { value: 'cloze', label: 'Fill in the blank' },
  { value: 'picture', label: 'Picture' },
]

const OPEN_CHOICES: readonly Choice<FolderOpen>[] = [
  { value: 'inPlace', label: 'In place' },
  { value: 'pages', label: 'As pages' },
]

const BROWSE_CHOICES: Record<BrowseBy, Choice<BrowseBy>> = {
  week: { value: 'week', label: 'Week' },
  deck: { value: 'deck', label: 'Deck' },
  tag: { value: 'tag', label: 'Tag' },
}

type Query = Prefs['search']

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)
const counted = (value: number, one: string, many: string) =>
  `${formatCount(value)} ${plural(value, one, many)}`

/** Consecutive groups from the same deck, in the order Python sorted them. */
export function sectionsOf(groups: readonly CardGroup[]): { deck: string; groups: CardGroup[] }[] {
  const sections: { deck: string; groups: CardGroup[] }[] = []
  for (const group of groups) {
    const last = sections.at(-1)
    if (last !== undefined && last.deck === group.deck) last.groups.push(group)
    else sections.push({ deck: group.deck, groups: [group] })
  }
  return sections
}

/** The Cards tab's one job: open a folder or search, and act on what's there, each thing once. */
export function CardsTab({
  api,
  query,
  place,
  usu,
  folderBy,
  folderOpen = 'pages',
  recentTags = [],
  onTagUsed = () => undefined,
  onFolderOpenChange,
  onQueryChange,
  onPlaceChange,
  onFolderByChange,
}: {
  api: Api
  query: Query
  place: Place
  /** The student is at USU: offer weeks and labs from curriculum packs. */
  usu: boolean
  /** The way of filing the student chose for a deck, by deck id. */
  folderBy: Prefs['folderBy']
  /** Folders open as pages, or in place in a tree with the cards beside it. */
  folderOpen?: FolderOpen
  /** Tags added lately, newest first: offered as one click in a card's menu. */
  recentTags?: readonly string[]
  onTagUsed?: (tag: string) => void
  onFolderOpenChange?: (folderOpen: FolderOpen) => void
  onQueryChange: (query: Query) => void
  onPlaceChange: (place: Place) => void
  /** Remember a deck's way of filing; null goes back to the one that fits best. */
  onFolderByChange: (deckId: number, grouping: string | null) => void
}) {
  const [draft, setDraft] = useState(query.text)
  const [limit, setLimit] = useState(PAGE)
  // Bumped after any change to cards or tags, so counts and results are read again.
  const [version, setVersion] = useState(0)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  // The filters start open only when one is already narrowing the list.
  const [filtersOpen, setFiltersOpen] = useState(query.state !== 'all' || query.kind !== 'all')
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; text: string } | null>(null)

  const decks = useLoad(() => api.deckTree(), `decks:${version}`)
  const wantsTags = place.by === 'tag'
  const tags = useLoad(
    () => (wantsTags ? api.tagTree() : Promise.resolve(null)),
    `tags:${wantsTags}:${version}`,
  )
  const packs = useLoad(
    () => (usu ? api.curriculum() : Promise.resolve({ packs: [] })),
    `packs:${usu}:${version}`,
  )
  const checkUp = useLoad(() => api.checkUp(), `checkUp:${version}`)

  const tree = decks.state.status === 'ready' ? buildTree(decks.state.data.decks) : null
  const packList = packs.state.status === 'ready' ? packs.state.data.packs : null
  const hasPacks = (packList?.length ?? 0) > 0
  // A saved week view with no pack left falls back to decks.
  const asked: Place =
    place.by === 'week' && packList !== null && !hasPacks ? TOP_PLACES.deck : place

  // Inside a deck, its folders follow how that deck is organized. The choice
  // belongs to the top-level deck, so the view doesn't change on the way down.
  const topDeckId =
    asked.by === 'group'
      ? asked.deckId
      : asked.by === 'deck' && asked.deckId !== null && tree !== null
        ? (pathTo(tree, asked.deckId)[0]?.id ?? null)
        : null
  const filing = useLoad<GroupingsData | null>(
    () => (topDeckId === null ? Promise.resolve(null) : api.groupings(topDeckId, usu)),
    `filing:${topDeckId}:${usu}:${version}`,
  )
  // An answer for another deck can still be on screen while this deck's loads.
  const choices =
    filing.state.status === 'ready' && filing.state.data?.deckId === topDeckId
      ? filing.state.data
      : null
  const active =
    choices === null || topDeckId === null
      ? null
      : activeChoice(choices, folderBy[String(topDeckId)])
  // A saved folder of a grouping the deck no longer offers opens the deck instead.
  const settled: Place =
    asked.by === 'group' &&
    choices !== null &&
    !choices.choices.some((choice) => choice.id === asked.grouping)
      ? { by: 'deck', deckId: asked.deckId }
      : asked
  const atDeckTop = settled.by === 'deck' && settled.deckId !== null && settled.deckId === topDeckId
  const here: Place =
    atDeckTop && topDeckId !== null && active !== null && !isPlain(active)
      ? { by: 'group', deckId: topDeckId, grouping: active, path: [] }
      : settled
  // Until the deck's way of filing is known, its folders can't be shown.
  // (A load keeps its last answer while the next one runs, so "not failed" is the test.)
  const choosing = atDeckTop && choices === null && filing.state.status !== 'error'

  const groupKey =
    here.by === 'group' ? JSON.stringify([here.deckId, here.grouping, here.path]) : ''
  const groupFolders = useLoad<{ key: string; folders: GroupFolder[] } | null>(
    () =>
      here.by === 'group'
        ? api
            .groupFolders(here.deckId, here.grouping, here.path)
            .then((data) => ({ key: groupKey, folders: data.folders }))
        : Promise.resolve(null),
    `group:${groupKey}:${version}`,
  )
  const groupData =
    groupFolders.state.status === 'ready' && groupFolders.state.data?.key === groupKey
      ? groupFolders.state.data
      : null

  const sources: Sources = {
    decks: tree,
    tags: tags.state.status === 'ready' ? (tags.state.data?.tags ?? null) : null,
    packs: packList,
    checkUp: checkUp.state.status === 'ready' ? checkUp.state.data : null,
    group:
      here.by === 'group' && groupData !== null
        ? { place: here, folders: groupData.folders }
        : null,
  }
  const searching = query.text !== '' || query.state !== 'all' || query.kind !== 'all'
  // In place, the cards are always listed beside the tree: every card until a folder is picked.
  const showResults = searching || !isTop(here) || folderOpen === 'inPlace'
  const filter = filterFor(here, sources)
  const cardFilter: CardFilter | null = filter === null ? null : { ...query, ...filter }
  const searchKey = JSON.stringify([showResults, cardFilter, limit, version])
  const results = useLoad<GroupResults | null>(
    () =>
      showResults && cardFilter !== null
        ? api.searchCards({ ...cardFilter, limit })
        : Promise.resolve(null),
    searchKey,
  )

  const refresh = () => setVersion((current) => current + 1)
  const go = (next: Place) => {
    setLimit(PAGE)
    setNotice(null)
    onPlaceChange(next)
  }
  const change = (next: Query) => {
    setLimit(PAGE)
    onQueryChange(next)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    change({ ...query, text: draft.trim() })
  }
  /** Run a change, say what happened, and read the counts again. */
  const run = (key: string, work: () => Promise<string>) => {
    setBusyKey(key)
    setNotice(null)
    work()
      .then((text) => {
        setNotice({ tone: 'success', text })
        refresh()
      })
      .catch((failure: unknown) => setNotice({ tone: 'error', text: errorMessage(failure) }))
      .finally(() => setBusyKey(null))
  }
  const toggleFolder = (folder: Folder, on: boolean) => {
    const target = folder.target
    if (target === null) return
    run(folder.key, async () => {
      const { changed } = await switchTarget(api, target, on)
      return `${folder.title} is ${on ? 'on' : 'off'}: ${counted(changed, 'card', 'cards')} turned ${on ? 'on' : 'off'}.`
    })
  }

  // A folder's right-click menu, and the dialog that tags everything in a folder.
  const [folderMenu, setFolderMenu] = useState<{ at: MenuPoint; folder: Folder } | null>(null)
  const [tagFolder, setTagFolder] = useState<Folder | null>(null)
  const folderOpener = useRef<HTMLElement | null>(null)
  const openFolderMenu = (folder: Folder, at: MenuPoint, opener: HTMLElement) => {
    folderOpener.current = opener
    setFolderMenu({ at, folder })
  }
  const closeFolderMenu = useCallback(() => {
    setFolderMenu(null)
    if (folderOpener.current?.isConnected) folderOpener.current.focus()
  }, [])
  const folderItems = (folder: Folder): MenuItem[] => {
    const items: MenuItem[] = [
      { key: 'open', label: 'Open', icon: 'folder', onSelect: () => go(folder.place) },
    ]
    if (folder.target !== null && folder.state !== null) {
      const on = folder.state !== 'on'
      items.push({
        key: 'switch',
        label: on ? 'Turn on' : 'Turn off',
        icon: on ? 'play' : 'pause',
        disabled: busyKey !== null,
        onSelect: () => toggleFolder(folder, on),
      })
    }
    if (folder.cards > 0 && filterFor(folder.place, sources) !== null) {
      items.push({
        key: 'tag',
        label: 'Tag its cards…',
        icon: 'label',
        separated: true,
        onSelect: () => setTagFolder(folder),
      })
    }
    const { place } = folder
    // A filtered deck says so in its note; it borrows cards, so it has no study session of its own here.
    if (place.by === 'deck' && place.deckId !== null && folder.note === null) {
      const deckId = place.deckId
      items.push({
        key: 'study',
        label: 'Study this deck',
        icon: 'play',
        separated: true,
        onSelect: () => {
          api
            .study(deckId)
            .catch((failure: unknown) => setNotice({ tone: 'error', text: errorMessage(failure) }))
        },
      })
    }
    return items
  }
  const tagFilter = tagFolder === null ? null : filterFor(tagFolder.place, sources)

  const chooseFiling = (grouping: string) => {
    if (topDeckId === null || choices === null) return
    // Choosing the best fit clears the choice, so the deck follows it from then on.
    onFolderByChange(topDeckId, grouping === choices.auto ? null : grouping)
    go({ by: 'deck', deckId: topDeckId })
  }

  const sections = choosing ? [] : withCleanup(foldersAt(here, sources), here, sources.checkUp)
  const browseChoices = (['week', 'deck', 'tag'] as const)
    .filter((by) => by !== 'week' || (usu && hasPacks))
    .map((by) => BROWSE_CHOICES[by])
  const crumbs = crumbsFor(here, sources)
  const foldersLoading =
    choosing ||
    (here.by === 'deck' && decks.state.status === 'loading') ||
    (here.by === 'tag' && tags.state.status === 'loading') ||
    (here.by === 'week' && packs.state.status === 'loading') ||
    (here.by === 'cleanup' && checkUp.state.status === 'loading') ||
    (here.by === 'group' && groupData === null && groupFolders.state.status !== 'error')
  // Inside a deck the picker is that deck's; anywhere else it's the whole collection's.
  const browseBy = here.by === 'group' ? 'deck' : here.by
  const inPlace = folderOpen === 'inPlace'
  // The tree starts at the top of whichever way the collection is filed.
  const treeTop = TOP_PLACES[browseBy === 'cleanup' ? 'deck' : browseBy]

  const openTitle = isTop(here)
    ? here.by === 'tag'
      ? 'All tagged cards'
      : 'All cards'
    : (crumbs.at(-1)?.label ?? 'Cards')
  const searchLabel = !inPlace
    ? 'Search cards'
    : isTop(here)
      ? 'Search all cards'
      : `Search in ${openTitle}`
  const labelOf = <T extends string>(choices: readonly Choice<T>[], value: T) =>
    choices.find((choice) => choice.value === value)?.label ?? value
  const filterSummary =
    query.state === 'all' && query.kind === 'all'
      ? 'none'
      : [
          query.state === 'all' ? null : labelOf(STATE_CHOICES, query.state),
          query.kind === 'all' ? null : labelOf(KIND_CHOICES, query.kind),
        ]
          .filter((part) => part !== null)
          .join(' · ')
  const searchForm = (
    <form role="search" className="ls-search" onSubmit={submit}>
      <label className="ls-label" htmlFor="ls-card-search">
        {searchLabel}
      </label>
      <div className="ls-search-row">
        <input
          id="ls-card-search"
          className="ls-input"
          type="search"
          placeholder="e.g. brachial plexus"
          value={draft}
          maxLength={200}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="ls-btn ls-btn-primary">
          <Icon name="search" />
          Search
        </button>
      </div>
    </form>
  )
  const browsePicker =
    browseBy !== 'cleanup' && (topDeckId === null || inPlace) ? (
      <Segmented
        legend="Folders by"
        options={browseChoices}
        value={browseBy}
        onChange={(by) => go(TOP_PLACES[by])}
      />
    ) : null
  const filingPicker =
    topDeckId !== null && choices !== null && choices.choices.length > 1 ? (
      <FolderBy
        id="ls-folder-by"
        label="Folders by"
        data={choices}
        value={
          here.by === 'group'
            ? here.grouping
            : active !== null && isPlain(active)
              ? active
              : 'subdeck'
        }
        onChange={chooseFiling}
      />
    ) : null
  const openSwitch =
    onFolderOpenChange !== undefined ? (
      <Segmented
        legend="Folders open"
        options={OPEN_CHOICES}
        value={folderOpen}
        onChange={onFolderOpenChange}
      />
    ) : null
  const crumbsEl = <Crumbs crumbs={crumbs} backToCards={here.by === 'cleanup'} onOpen={go} />
  const filters = (
    <div className="ls-filters">
      <Segmented
        legend="Show"
        options={STATE_CHOICES}
        value={query.state}
        onChange={(state) => change({ ...query, state })}
      />
      <Segmented
        legend="Type"
        options={KIND_CHOICES}
        value={query.kind}
        onChange={(kind) => change({ ...query, kind })}
      />
    </div>
  )

  return (
    <>
      <h1 className="ls-h1">Cards</h1>
      {!inPlace && (
        <>
          {searchForm}
          {browsePicker}
          {filingPicker}
          {openSwitch}
          {crumbsEl}
        </>
      )}
      {notice !== null && <Message tone={notice.tone}>{notice.text}</Message>}
      {sources.checkUp !== null && (
        <CleanUp
          checkUp={sources.checkUp}
          inFolder={here.by === 'cleanup'}
          busy={busyKey === 'cleanup'}
          onClean={() =>
            run('cleanup', async () => {
              const { suspended } = await api.cleanUp()
              return `${counted(suspended, 'card', 'cards')} turned off. Edit › Undo in Anki puts them back.`
            })
          }
          onSee={() => go({ by: 'cleanup', reason: null })}
        />
      )}
      {foldersLoading && !inPlace && <SkeletonRows rows={4} label="Loading folders" />}
      {decks.state.status === 'error' && here.by === 'deck' && (
        <LoadError message={decks.state.message} onRetry={decks.reload} />
      )}
      {tags.state.status === 'error' && here.by === 'tag' && (
        <LoadError message={tags.state.message} onRetry={tags.reload} />
      )}
      {packs.state.status === 'error' && here.by === 'week' && (
        <LoadError message={packs.state.message} onRetry={packs.reload} />
      )}
      {filing.state.status === 'error' && topDeckId !== null && (
        <LoadError message={filing.state.message} onRetry={filing.reload} />
      )}
      {groupFolders.state.status === 'error' && here.by === 'group' && (
        <LoadError message={groupFolders.state.message} onRetry={groupFolders.reload} />
      )}
      <div className={inPlace ? 'ls-split' : undefined}>
        {inPlace && (
          <div className="ls-split-side">
            {browsePicker}
            <FolderTree
              api={api}
              base={sources}
              top={treeTop}
              extra={withCleanup([], treeTop, sources.checkUp)}
              usu={usu}
              folderBy={folderBy}
              version={version}
              selected={[placeKey(place), placeKey(here)]}
              at={here}
              busyKey={busyKey}
              onSelect={(folder) => go(folder.place)}
              onToggle={toggleFolder}
              onMenu={openFolderMenu}
            />
            {openSwitch !== null && (
              <details className="ls-disclosure">
                <summary>View options</summary>
                {openSwitch}
              </details>
            )}
          </div>
        )}
        <div className={inPlace ? 'ls-split-main' : undefined}>
          {inPlace && (
            <header className="ls-open-head">
              {crumbsEl}
              <h2 className="ls-open-title">
                <Icon name={isTop(here) ? 'list' : 'folder'} />
                {openTitle}
              </h2>
              {searchForm}
              <details
                className="ls-disclosure"
                open={filtersOpen}
                onToggle={(event) => setFiltersOpen(event.currentTarget.open)}
              >
                <summary>Filters: {filterSummary}</summary>
                {filters}
              </details>
              {filingPicker !== null && (
                <details className="ls-disclosure">
                  <summary>How this deck is filed</summary>
                  {filingPicker}
                </details>
              )}
            </header>
          )}
          {!inPlace &&
            sections.map((section, index) => (
              <FolderList
                key={section.heading ?? `section-${index}`}
                section={section}
                busyKey={busyKey}
                onOpen={go}
                onToggle={toggleFolder}
                onMenu={openFolderMenu}
              />
            ))}
          {!inPlace && !foldersLoading && !showResults && sections.length === 0 && (
            <p className="ls-empty" role="status">
              {here.by === 'tag'
                ? 'No tags yet. Open a card and use Add tag, or tag a whole search at once.'
                : 'No decks yet. Use Import on the Decks tab to add one.'}
            </p>
          )}
          {showResults && (
            <>
              {!inPlace && filters}
              {(results.state.status === 'loading' ||
                (results.state.status === 'ready' && results.state.data === null)) && (
                <SkeletonRows rows={5} label="Searching" />
              )}
              {results.state.status === 'error' && (
                <LoadError message={results.state.message} onRetry={results.reload} />
              )}
              {results.state.status === 'ready' && results.state.data !== null && (
                <Results
                  api={api}
                  results={results.state.data}
                  limit={limit}
                  restores={here.by === 'cleanup'}
                  busy={busyKey === 'bulk'}
                  scope={query.text !== '' && !isTop(here) ? (crumbs.at(-1)?.label ?? null) : null}
                  recentTags={recentTags}
                  onTagUsed={onTagUsed}
                  onChanged={refresh}
                  onOpenDeck={(name) => {
                    const node = [...(tree?.byId.values() ?? [])].find((each) => each.name === name)
                    if (node !== undefined) go({ by: 'deck', deckId: node.id })
                  }}
                  onWiden={() => go(TOP_PLACES.deck)}
                  onShowMore={() => setLimit(Math.min(limit + PAGE, MAX_SHOWN))}
                  onGroupsChange={(changed) => {
                    if (results.state.status !== 'ready' || results.state.data === null) return
                    const data = results.state.data
                    const byKey = new Map(changed.map((group) => [group.key, group]))
                    results.set({
                      ...data,
                      groups: data.groups.map((each) => byKey.get(each.key) ?? each),
                    })
                  }}
                  onTagsChange={() => {
                    if (wantsTags) tags.reload()
                  }}
                  onBulk={(action, tagName) => {
                    if (cardFilter === null) return
                    run('bulk', async () => {
                      const done = await api.actOnSearch(cardFilter, action, tagName)
                      return bulkMessage(action, done.changed, tagName)
                    })
                  }}
                />
              )}
            </>
          )}
        </div>
      </div>
      {folderMenu !== null && (
        <Menu
          label={`Actions for ${folderMenu.folder.title}`}
          title={folderMenu.folder.title}
          items={folderItems(folderMenu.folder)}
          at={folderMenu.at}
          onClose={closeFolderMenu}
        />
      )}
      {tagFolder !== null && tagFilter !== null && (
        <FolderTagDialog
          api={api}
          title={tagFolder.title}
          filter={{ text: '', state: 'all', kind: 'all', ...tagFilter }}
          recent={recentTags}
          onTagUsed={onTagUsed}
          onDone={(text) => {
            setTagFolder(null)
            if (text === null) return
            setNotice({ tone: 'success', text })
            refresh()
          }}
        />
      )}
    </>
  )
}

/** Where a menu opens for a right-click, or under the row when the keyboard asked for it. */
function menuPoint(event: { clientX: number; clientY: number }, row: HTMLElement): MenuPoint {
  if (event.clientX !== 0 || event.clientY !== 0) return { x: event.clientX, y: event.clientY }
  const box = row.getBoundingClientRect()
  return { x: box.left + 40, y: box.bottom - 6 }
}

function bulkMessage(action: SearchAction, changed: number, tagName: string | undefined): string {
  if (action === 'suspend') return `${counted(changed, 'card', 'cards')} turned off.`
  if (action === 'unsuspend') return `${counted(changed, 'card', 'cards')} turned on.`
  const notes = counted(changed, 'note', 'notes')
  return action === 'addTag'
    ? `Tagged ${notes} "${tagName ?? ''}".`
    : `Removed "${tagName ?? ''}" from ${notes}.`
}

async function switchTarget(api: Api, target: SwitchTarget, on: boolean) {
  if (target.type === 'deck') return api.switchDeck(target.deckId, on, true)
  if (target.type === 'tag') return api.switchTag(target.tag, on)
  if (target.type === 'outside') return api.switchOutside(target.pack, on)
  if (target.type === 'folder') {
    return api.switchFolder(target.deckId, target.grouping, target.path, on)
  }
  return api.switchSessions(target.pack, target.sessionIds, on)
}

/** At the top of any view, the clean-up's folder comes last, once it has something in it. */
function withCleanup(
  sections: FolderSection[],
  place: Place,
  checkUp: CheckUp | null,
): FolderSection[] {
  if (!isTop(place) || checkUp === null || checkUp.cards === 0) return sections
  const folder: Folder = {
    key: 'cleanup',
    place: { by: 'cleanup', reason: null },
    order: null,
    title: CLEANUP_TITLE,
    sub: null,
    note: null,
    cards: checkUp.cards,
    active: checkUp.on,
    due: null,
    inside: null,
    target: null,
    state: null,
    detail: '',
  }
  return [...sections, { heading: 'Set aside', folders: [folder] }]
}

function Crumbs({
  crumbs,
  backToCards,
  onOpen,
}: {
  crumbs: Crumb[]
  backToCards: boolean
  onOpen: (place: Place) => void
}) {
  const trail = backToCards ? [{ label: 'All decks', place: TOP_PLACES.deck }, ...crumbs] : crumbs
  if (trail.length < 2) return null
  return (
    <nav className="ls-breadcrumbs" aria-label="Folders">
      <ol>
        {trail.map((crumb, index) => {
          const last = index === trail.length - 1
          return (
            <li key={`${crumb.label}:${index}`} aria-current={last ? 'page' : undefined}>
              {index > 0 && <Icon name="chevron" />}
              {last ? (
                <span className="ls-crumb-current">{crumb.label}</span>
              ) : (
                <button type="button" className="ls-crumb" onClick={() => onOpen(crumb.place)}>
                  {index === 0 && <Icon name="back" />}
                  {crumb.label}
                </button>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** Broken cards and extra copies that are still on, with the one button that fixes it. */
function CleanUp({
  checkUp,
  inFolder,
  busy,
  onClean,
  onSee,
}: {
  checkUp: CheckUp
  inFolder: boolean
  busy: boolean
  onClean: () => void
  onSee: () => void
}) {
  if (checkUp.on === 0 && !(inFolder && checkUp.mediaIncomplete)) return null
  return (
    <section className="ls-card ls-cleanup" aria-label="Clean-up">
      {checkUp.on > 0 && (
        <>
          <p>
            <span className="ls-num">{formatCount(checkUp.on)}</span>{' '}
            {plural(
              checkUp.on,
              'card that is broken or an extra copy is',
              'cards that are broken or extra copies are',
            )}{' '}
            still on.
          </p>
          <div className="ls-actions">
            <button
              type="button"
              className="ls-btn ls-btn-primary"
              disabled={busy}
              onClick={onClean}
            >
              <Icon name="pause" />
              Turn them off
            </button>
            {!inFolder && (
              <button type="button" className="ls-btn ls-btn-ghost" onClick={onSee}>
                See them
              </button>
            )}
          </div>
        </>
      )}
      {checkUp.mediaIncomplete && (
        <p className="ls-hint">
          Most pictures aren&apos;t on this computer yet, so cards with a missing picture are left
          on. Sync in Anki, then come back.
        </p>
      )}
    </section>
  )
}

function FolderList({
  section,
  busyKey,
  onOpen,
  onToggle,
  onMenu,
}: {
  section: FolderSection
  busyKey: string | null
  onOpen: (place: Place) => void
  onToggle: (folder: Folder, on: boolean) => void
  onMenu: (folder: Folder, at: MenuPoint, opener: HTMLElement) => void
}) {
  return (
    <section className="ls-folder-section">
      {section.heading !== null && <h2 className="ls-h3">{section.heading}</h2>}
      <ul className="ls-list ls-deck-list" aria-label={section.heading ?? 'Folders'}>
        {section.folders.map((folder) => (
          <FolderRow
            key={folder.key}
            folder={folder}
            busy={busyKey === folder.key}
            onOpen={onOpen}
            onToggle={onToggle}
            onMenu={onMenu}
          />
        ))}
      </ul>
    </section>
  )
}

function folderMeta(folder: Folder): string {
  const parts: string[] = []
  if (folder.inside !== null) {
    parts.push(counted(folder.inside.count, folder.inside.one, folder.inside.many))
  }
  parts.push(counted(folder.cards, 'card', 'cards'))
  if (folder.target === null && folder.cards > 0 && folder.active < folder.cards) {
    // Without a switch to say it, the row says how much is on. Set-aside cards should all be off.
    const some = folder.place.by === 'cleanup' ? 'still on' : 'on'
    parts.push(folder.active === 0 ? 'all off' : `${formatCount(folder.active)} ${some}`)
  }
  if (folder.note !== null) parts.push(folder.note)
  return parts.join(' · ')
}

function FolderRow({
  folder,
  busy,
  onOpen,
  onToggle,
  onMenu,
}: {
  folder: Folder
  busy: boolean
  onOpen: (place: Place) => void
  onToggle: (folder: Folder, on: boolean) => void
  onMenu: (folder: Folder, at: MenuPoint, opener: HTMLElement) => void
}) {
  const off = folder.cards > 0 && folder.active === 0
  return (
    <li
      className={`ls-row ls-deck-row${off ? ' ls-off' : ''}`}
      onContextMenu={(event) => {
        event.preventDefault()
        const row = event.currentTarget
        onMenu(folder, menuPoint(event, row), row.querySelector<HTMLElement>('.ls-row-open') ?? row)
      }}
    >
      {folder.target !== null && folder.state !== null && (
        <span className="ls-row-switch">
          <DeckSwitch
            name={folder.title}
            state={folder.state}
            detail={folder.detail}
            busy={busy}
            onChange={(on) => onToggle(folder, on)}
          />
        </span>
      )}
      <button
        type="button"
        className="ls-row-open"
        aria-label={`Open ${folder.title}`}
        onClick={() => onOpen(folder.place)}
      >
        <Icon name={folder.inside !== null ? 'folder' : 'list'} />
        <span className="ls-row-text">
          <span className="ls-item-names">
            <span className="ls-item-title">
              {folder.order !== null && (
                <span className="ls-num ls-order">{String(folder.order).padStart(2, '0')}</span>
              )}
              <span className="ls-item-name">{breakable(folder.title)}</span>
            </span>
            {folder.sub !== null && <span className="ls-item-sub">{breakable(folder.sub)}</span>}
          </span>
          <span className="ls-row-meta">{folderMeta(folder)}</span>
        </span>
        {folder.due !== null && folder.due > 0 && (
          <span className="ls-due-count">
            <span className="ls-num">{formatCount(folder.due)}</span> due
          </span>
        )}
        <Icon name="chevron" />
      </button>
    </li>
  )
}

type RowDialog = { kind: 'tags' | 'move' | 'delete'; rows: CardGroup[] }

function Results({
  api,
  results,
  limit,
  restores,
  busy,
  scope,
  recentTags,
  onTagUsed,
  onChanged,
  onOpenDeck,
  onWiden,
  onShowMore,
  onGroupsChange,
  onTagsChange,
  onBulk,
}: {
  api: Api
  results: GroupResults
  limit: number
  restores: boolean
  busy: boolean
  /** The folder a typed search was limited to, or null when it covered everything. */
  scope: string | null
  recentTags: readonly string[]
  onTagUsed: (tag: string) => void
  /** Cards were deleted, moved or put back: the list and the counts are out of date. */
  onChanged: () => void
  /** Open the deck with this full name. */
  onOpenDeck: (deckName: string) => void
  onWiden: () => void
  onShowMore: () => void
  onGroupsChange: (groups: CardGroup[]) => void
  onTagsChange: () => void
  onBulk: (action: SearchAction, tagName?: string) => void
}) {
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [working, setWorking] = useState(false)
  const [done, setDone] = useState<{ text: string; undo: (() => void) | null } | null>(null)
  const [menu, setMenu] = useState<{ at: MenuPoint; rows: CardGroup[] } | null>(null)
  const [dialog, setDialog] = useState<RowDialog | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  // Bumped when tags change outside an opened row, so the row reads its tags again.
  const [tagsVersion, setTagsVersion] = useState(0)
  const lastPicked = useRef<string | null>(null)
  const menuOpener = useRef<HTMLElement | null>(null)
  const list = useRef<HTMLElement>(null)
  const shown = results.groups.length
  const chosen = results.groups.filter((group) => picked.has(group.key))
  const chosenCards = chosen.reduce((sum, group) => sum + group.cardIds.length, 0)
  const offIn = (group: CardGroup) => group.states.suspended ?? 0
  const allOff = (group: CardGroup) => offIn(group) === group.cardIds.length
  const turnOn = chosen.length > 0 && chosen.every(allOff)

  /** Switch rows one after another, then say what happened. */
  const switchRows = (rows: readonly CardGroup[], on: boolean, text: string, undo: boolean) => {
    setWorking(true)
    const changed: CardGroup[] = []
    const cards = rows.reduce((sum, group) => sum + group.cardIds.length, 0)
    ;(async () => {
      for (const group of rows) changed.push(await switchGroup(api, group, on, restores && !undo))
    })()
      .then(() => {
        setDone({
          text: `${text}${counted(cards, 'card', 'cards')} turned ${on ? 'on' : 'off'}.`,
          // A row that was partly off can't be put back exactly, so it gets no Undo.
          undo:
            undo || rows.some((group) => offIn(group) > 0 && !allOff(group))
              ? null
              : () => switchRows(changed, !on, 'Undid: ', true),
        })
        setPicked(new Set())
      })
      .catch((failure: unknown) => setDone({ text: errorMessage(failure), undo: null }))
      .finally(() => {
        if (changed.length > 0) onGroupsChange(changed)
        setWorking(false)
      })
  }

  /** The rows an action on one row covers: the whole selection when that row is in it. */
  const rowsFor = (key: string): CardGroup[] => {
    if (picked.has(key) && chosen.length > 0) return chosen
    return results.groups.filter((group) => group.key === key)
  }
  const pick = (key: string, range: boolean) => {
    const keys = results.groups.map((group) => group.key)
    const from = lastPicked.current === null ? -1 : keys.indexOf(lastPicked.current)
    const to = keys.indexOf(key)
    lastPicked.current = key
    setPicked((previous) => {
      const next = new Set(previous)
      if (range && from >= 0 && to >= 0) {
        for (const each of keys.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(each)
      } else if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  /** Take back a change Anki has in its undo list, then read everything again. */
  const undoNamed = (label: string, what: string) => {
    setWorking(true)
    api
      .undoChange(label)
      .then(() => {
        setDone({ text: `Undid: ${what}`, undo: null })
        setTagsVersion((current) => current + 1)
        onTagsChange()
        onChanged()
      })
      .catch((failure: unknown) => setDone({ text: errorMessage(failure), undo: null }))
      .finally(() => setWorking(false))
  }
  const report = ({ text, undo }: Outcome) =>
    setDone({ text, undo: undo === null ? null : () => undoNamed(undo, text) })
  const fail = (failure: unknown) => setDone({ text: errorMessage(failure), undo: null })

  const toggleRows = (rows: readonly CardGroup[]) => {
    if (rows.length === 0 || working) return
    const on = rows.every(allOff)
    switchRows(on ? rows : rows.filter((group) => !allOff(group)), on, '', false)
  }
  const quickTag = (rows: readonly CardGroup[], tag: string) => {
    const noteIds = noteIdsOf(rows)
    if (noteIds.length > MAX_TAG_NOTES) {
      setDone({ text: `Tag up to ${formatCount(MAX_TAG_NOTES)} notes at a time.`, undo: null })
      return
    }
    setWorking(true)
    api
      .editTags(noteIds, [tag], [])
      .then((reply) => {
        onTagUsed(tag)
        setTagsVersion((current) => current + 1)
        onTagsChange()
        report({
          text: `Tagged ${counted(noteIds.length, 'note', 'notes')} "${tag}".`,
          undo: reply.undo,
        })
      })
      .catch(fail)
      .finally(() => setWorking(false))
  }
  const editInAnki = (rows: readonly CardGroup[]) => {
    api.openBrowser(noteIdsOf(rows).slice(0, MAX_NOTES_IN_BROWSER)).catch(fail)
  }
  const ask = (kind: RowDialog['kind'], rows: CardGroup[]) => {
    if (rows.length > 0) setDialog({ kind, rows })
  }

  const openMenu = (rows: CardGroup[], at: MenuPoint, opener: HTMLElement) => {
    if (rows.length === 0) return
    menuOpener.current = opener
    setMenu({ at, rows })
  }
  const closeMenu = useCallback(() => {
    setMenu(null)
    if (menuOpener.current?.isConnected) menuOpener.current.focus()
  }, [])
  const itemsFor = (rows: CardGroup[]): MenuItem[] => {
    const [first] = rows
    const single = rows.length === 1 && first !== undefined ? first : null
    const on = rows.every(allOff)
    const items: MenuItem[] = [
      {
        key: 'switch',
        label: on ? 'Turn on' : 'Turn off',
        icon: on ? 'play' : 'pause',
        hint: 'S',
        disabled: working,
        onSelect: () => toggleRows(rows),
      },
      {
        key: 'tags',
        label: 'Tags…',
        icon: 'label',
        hint: 'T',
        separated: true,
        onSelect: () => ask('tags', rows),
      },
      ...recentTags.slice(0, MAX_QUICK_TAGS).map((tag): MenuItem => ({
        key: `tag:${tag}`,
        label: `Tag "${tag}"`,
        icon: 'add',
        disabled: working,
        onSelect: () => quickTag(rows, tag),
      })),
      {
        key: 'move',
        label: 'Move to a deck…',
        icon: 'folder',
        hint: 'M',
        onSelect: () => ask('move', rows),
      },
      {
        key: 'edit',
        label: 'Edit in Anki',
        icon: 'edit',
        hint: 'E',
        separated: true,
        onSelect: () => editInAnki(rows),
      },
    ]
    if (single !== null) {
      items.push(
        {
          key: 'copy',
          label: 'Copy text',
          icon: 'text',
          disabled: rowText(single) === '',
          onSelect: () => {
            copyText(rowText(single))
              .then(() => setDone({ text: 'Copied the card’s text.', undo: null }))
              .catch(fail)
          },
        },
        {
          key: 'deck',
          label: 'Go to its deck',
          icon: 'arrow',
          onSelect: () => onOpenDeck(single.deck),
        },
        {
          key: 'pick',
          label: picked.has(single.key) ? 'Deselect' : 'Select',
          icon: 'check',
          hint: 'X',
          onSelect: () => pick(single.key, false),
        },
      )
    } else {
      items.push({
        key: 'clear',
        label: 'Clear the selection',
        icon: 'close',
        hint: 'Esc',
        onSelect: () => setPicked(new Set()),
      })
    }
    items.push({
      key: 'delete',
      label: 'Delete…',
      icon: 'delete',
      hint: 'Del',
      danger: true,
      separated: true,
      onSelect: () => ask('delete', rows),
    })
    return items
  }

  /** Keys for going through the list. They only act while a card's own line has focus. */
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    const head = (event.target as HTMLElement).closest<HTMLElement>('.ls-card-head')
    const key = head?.dataset.key
    if (head === null || key === undefined || event.altKey) return
    const rows = rowsFor(key)
    const handled = () => event.preventDefault()
    if (event.metaKey || event.ctrlKey) {
      if (event.key.toLowerCase() !== 'a') return
      handled()
      setPicked(new Set(results.groups.map((group) => group.key)))
      return
    }
    const step = (by: number) => {
      const heads = [...(list.current?.querySelectorAll<HTMLElement>('.ls-card-summary') ?? [])]
      const at = heads.findIndex((each) => head.contains(each))
      heads[at + by]?.focus()
      handled()
    }
    switch (event.key.length === 1 ? event.key.toLowerCase() : event.key) {
      case 'ArrowDown':
      case 'j':
        return step(1)
      case 'ArrowUp':
      case 'k':
        return step(-1)
      case 'x':
        handled()
        return pick(key, event.shiftKey)
      case 's':
        handled()
        return toggleRows(rows)
      case 't':
        handled()
        return ask('tags', rows)
      case 'm':
        handled()
        return ask('move', rows)
      case 'e':
        handled()
        return editInAnki(rows)
      case 'Delete':
      case 'Backspace':
        handled()
        return ask('delete', rows)
      case '.': {
        handled()
        const opener = head.querySelector<HTMLElement>('.ls-card-summary') ?? head
        return openMenu(rows, menuPoint({ clientX: 0, clientY: 0 }, head), opener)
      }
      case '/':
        handled()
        return document.getElementById('ls-card-search')?.focus()
      case '?':
        handled()
        return setHelpOpen(true)
      case 'Escape':
        if (picked.size > 0) setPicked(new Set())
        return undefined
      default:
        return undefined
    }
  }

  const scopeLine =
    scope === null ? null : (
      <p className="ls-tree-note ls-scope-note">
        Searched in {scope}.{' '}
        <button type="button" className="ls-btn ls-btn-ghost ls-btn-small" onClick={onWiden}>
          Search every card
        </button>
      </p>
    )

  if (results.totalGroups === 0) {
    return (
      <>
        {scopeLine}
        {done !== null && (
          <p className="ls-tree-note ls-done-note">
            <span role="status">{done.text}</span>
            {done.undo !== null && (
              <button
                type="button"
                className="ls-btn ls-btn-ghost ls-btn-small"
                disabled={working}
                onClick={done.undo}
              >
                Undo
              </button>
            )}
          </p>
        )}
        <p className="ls-empty" role="status">
          No cards here match. Clear the search, or choose All for each filter.
        </p>
      </>
    )
  }
  const everyPicked = chosen.length === shown
  const finish = (outcome: Outcome | null, changed: 'cards' | 'tags') => {
    setDialog(null)
    if (outcome === null) return
    report(outcome)
    if (changed === 'tags') {
      setTagsVersion((current) => current + 1)
      onTagsChange()
    } else {
      setPicked(new Set())
      onChanged()
    }
  }
  return (
    <section ref={list} aria-label="Results" onKeyDown={keys}>
      {scopeLine}
      <p className="ls-result-count" role="status">
        {shown === results.totalGroups ? (
          <>
            <span className="ls-num">{formatCount(results.totalGroups)}</span>{' '}
            {plural(results.totalGroups, 'result', 'results')}
          </>
        ) : (
          <>
            Showing <span className="ls-num">{shown}</span> of{' '}
            <span className="ls-num">{formatCount(results.totalGroups)}</span> results
          </>
        )}{' '}
        · <span className="ls-num">{formatCount(results.totalCards)}</span>{' '}
        {plural(results.totalCards, 'card', 'cards')}
      </p>
      {results.complete ? (
        <BulkActions total={results.totalGroups} busy={busy} onBulk={onBulk} />
      ) : (
        <p className="ls-hint">
          Only the first 5,000 matching notes were searched. Add words to narrow it down.
        </p>
      )}
      <details
        className="ls-disclosure ls-shortcuts"
        open={helpOpen}
        onToggle={(event) => setHelpOpen(event.currentTarget.open)}
      >
        <summary>Right-click and shortcuts</summary>
        <p className="ls-hint">
          Right-click a card for its menu. With a card in focus, these keys do the same. On a
          selected card they act on the whole selection.
        </p>
        <dl className="ls-shortcut-list">
          {SHORTCUTS.map((each) => (
            <div key={each.keys}>
              <dt>
                <kbd>{each.keys}</kbd>
              </dt>
              <dd>{each.does}</dd>
            </div>
          ))}
        </dl>
      </details>
      <label className="ls-select-all">
        <input
          type="checkbox"
          checked={everyPicked}
          onChange={() =>
            setPicked(everyPicked ? new Set() : new Set(results.groups.map((group) => group.key)))
          }
        />
        Select all {shown} listed
      </label>
      {done !== null && (
        <p className="ls-tree-note ls-done-note">
          <span role="status">{done.text}</span>
          {done.undo !== null && (
            <button
              type="button"
              className="ls-btn ls-btn-ghost ls-btn-small"
              disabled={working}
              onClick={done.undo}
            >
              Undo
            </button>
          )}
        </p>
      )}
      {sectionsOf(results.groups).map((section, index) => (
        <section key={`${section.deck}:${index}`} className="ls-result-section">
          <SectionHeading deck={section.deck} />
          <ul className="ls-list">
            {section.groups.map((group) => (
              <GroupRow
                key={group.key}
                api={api}
                group={group}
                open={openKey === group.key}
                restores={restores}
                picked={picked.has(group.key)}
                tagsVersion={tagsVersion}
                onPick={(range) => pick(group.key, range)}
                onMenu={(at, opener) => openMenu(rowsFor(group.key), at, opener)}
                onToggle={() => setOpenKey(openKey === group.key ? null : group.key)}
                onChange={(changed) => onGroupsChange([changed])}
                onTagsChange={onTagsChange}
              />
            ))}
          </ul>
        </section>
      ))}
      {shown < results.totalGroups &&
        (limit < MAX_SHOWN ? (
          <button type="button" className="ls-btn ls-btn-secondary" onClick={onShowMore}>
            Show {Math.min(PAGE, results.totalGroups - shown)} more
          </button>
        ) : (
          <p className="ls-hint">
            Showing the first {MAX_SHOWN}. Narrow the search to see the rest.
          </p>
        ))}
      {chosen.length > 0 && (
        <div className="ls-bar">
          <p className="ls-bar-text">
            <strong>
              <span className="ls-num">{chosen.length}</span> selected
            </strong>
            {' · '}
            {counted(chosenCards, 'card', 'cards')}
          </p>
          <button
            type="button"
            className="ls-btn ls-btn-secondary ls-btn-small"
            onClick={() => setPicked(new Set())}
          >
            Clear
          </button>
          <button
            type="button"
            className="ls-btn ls-btn-secondary ls-btn-small"
            aria-haspopup="menu"
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect()
              openMenu(chosen, { x: box.left, y: box.top - 8 }, event.currentTarget)
            }}
          >
            <Icon name="more" />
            More
          </button>
          <button
            type="button"
            className="ls-btn ls-btn-primary ls-btn-small"
            disabled={working}
            onClick={() =>
              switchRows(
                turnOn ? chosen : chosen.filter((group) => !allOff(group)),
                turnOn,
                '',
                false,
              )
            }
          >
            Turn {counted(chosenCards, 'card', 'cards')} {turnOn ? 'on' : 'off'}
          </button>
        </div>
      )}
      {menu !== null && (
        <Menu
          label={`Actions for ${rowsLabel(menu.rows)}`}
          title={
            menu.rows.length === 1
              ? rowsLabel(menu.rows)
              : `${rowsLabel(menu.rows)} · ${counted(cardIdsOf(menu.rows).length, 'card', 'cards')}`
          }
          items={itemsFor(menu.rows)}
          at={menu.at}
          onClose={closeMenu}
        />
      )}
      {dialog?.kind === 'tags' && (
        <TagsDialog
          api={api}
          rows={dialog.rows}
          recent={recentTags}
          onTagUsed={onTagUsed}
          onDone={(outcome) => finish(outcome, 'tags')}
        />
      )}
      {dialog?.kind === 'move' && (
        <MoveDialog api={api} rows={dialog.rows} onDone={(outcome) => finish(outcome, 'cards')} />
      )}
      {dialog?.kind === 'delete' && (
        <DeleteDialog api={api} rows={dialog.rows} onDone={(outcome) => finish(outcome, 'cards')} />
      )}
    </section>
  )
}

/** One action on every result, including the ones not shown yet. Closed until wanted. */
function BulkActions({
  total,
  busy,
  onBulk,
}: {
  total: number
  busy: boolean
  onBulk: (action: SearchAction, tagName?: string) => void
}) {
  const [tag, setTag] = useState('')
  const name = tag.trim()
  return (
    <details className="ls-disclosure ls-bulk">
      <summary>
        Change all {formatCount(total)} {plural(total, 'result', 'results')}
      </summary>
      <div className="ls-actions">
        <button
          type="button"
          className="ls-btn ls-btn-secondary ls-btn-small"
          disabled={busy}
          onClick={() => onBulk('suspend')}
        >
          <Icon name="pause" />
          Turn all off
        </button>
        <button
          type="button"
          className="ls-btn ls-btn-secondary ls-btn-small"
          disabled={busy}
          onClick={() => onBulk('unsuspend')}
        >
          <Icon name="play" />
          Turn all on
        </button>
      </div>
      <div className="ls-tag-form">
        <label className="ls-label" htmlFor="ls-bulk-tag">
          Tag for all of them
        </label>
        <input
          id="ls-bulk-tag"
          className="ls-input"
          placeholder="e.g. High yield"
          value={tag}
          maxLength={100}
          onChange={(event) => setTag(event.target.value)}
        />
        <button
          type="button"
          className="ls-btn ls-btn-secondary ls-btn-small"
          disabled={busy || name === ''}
          onClick={() => onBulk('addTag', name)}
        >
          Add tag
        </button>
        <button
          type="button"
          className="ls-btn ls-btn-ghost ls-btn-small"
          disabled={busy || name === ''}
          onClick={() => onBulk('removeTag', name)}
        >
          Remove tag
        </button>
      </div>
    </details>
  )
}

/** The lesson's name first, the folders it sits in muted before it. */
function SectionHeading({ deck }: { deck: string }) {
  const path = deckPath(deck)
  const cut = path.lastIndexOf(' › ')
  return (
    <h2 className="ls-h3 ls-section-heading">
      {cut >= 0 && <span className="ls-section-path">{path.slice(0, cut + 3)}</span>}
      <span className="ls-section-leaf">{cut >= 0 ? path.slice(cut + 3) : path}</span>
    </h2>
  )
}
