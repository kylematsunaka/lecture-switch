import { useState } from 'react'
import type { Api } from '../api'
import { DeckSwitch, LoadError, Message, Segmented, SkeletonRows, type Choice } from '../controls'
import { breakable, formatCount } from '../format'
import { Icon } from '../Icon'
import type { DeckView } from '../storage'
import {
  buildTree,
  isFolder,
  lessonCount,
  pathTo,
  switchState,
  type DeckNode,
  type DeckTree,
} from '../tree'
import type { HomeData } from '../types'
import { errorMessage, useLoad } from '../useLoad'

const VIEW_CHOICES: readonly Choice<DeckView>[] = [
  { value: 'grid', label: 'Grid', icon: 'grid' },
  { value: 'list', label: 'List', icon: 'list' },
]

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)

/** What a deck is called in a tile or a row. */
const titleOf = (node: DeckNode): string => node.label.title

/** Lesson numbers read as a file index: 1 becomes "01". */
const orderOf = (node: DeckNode): string | null =>
  node.label.order === null ? null : String(node.label.order).padStart(2, '0')

interface Loaded {
  home: HomeData
  tree: DeckTree
}

type Status = { kind: 'idle' } | { kind: 'done'; text: string } | { kind: 'error'; text: string }

interface Actions {
  open: (deckId: number) => void
  study: (deckId: number) => void
  seeCards: (deckId: number) => void
  toggle: (node: DeckNode, on: boolean, withSubdecks: boolean) => void
  busyId: number | null
}

/** The Decks tab's one job: find a deck, see what's due in it, and study it. */
export function DecksTab({
  api,
  view,
  folderId,
  onViewChange,
  onOpenFolder,
  onSeeCards,
  onAddCard,
}: {
  api: Api
  view: DeckView
  folderId: number | null
  onViewChange: (view: DeckView) => void
  onOpenFolder: (deckId: number | null) => void
  onSeeCards: (deckId: number) => void
  onAddCard: () => void
}) {
  const [version, setVersion] = useState(0)
  const loaded = useLoad<Loaded>(
    () =>
      Promise.all([api.home(), api.deckTree()]).then(([home, data]) => ({
        home,
        tree: buildTree(data.decks),
      })),
    `decks:${version}`,
  )
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [busyId, setBusyId] = useState<number | null>(null)

  const run = (action: Promise<unknown>) => {
    setStatus({ kind: 'idle' })
    action.catch((error: unknown) => setStatus({ kind: 'error', text: errorMessage(error) }))
  }

  const actions: Actions = {
    open: (deckId) => {
      setStatus({ kind: 'idle' })
      onOpenFolder(deckId)
    },
    study: (deckId) => run(api.study(deckId)),
    seeCards: onSeeCards,
    busyId,
    toggle: (node, on, withSubdecks) => {
      setBusyId(node.id)
      setStatus({ kind: 'idle' })
      api
        .switchDeck(node.id, on, withSubdecks)
        .then((result) => {
          const name = withSubdecks ? titleOf(node) : `Cards in ${titleOf(node)} itself`
          const cards = `${formatCount(result.changed)} ${plural(result.changed, 'card', 'cards')}`
          setStatus({
            kind: 'done',
            text: on
              ? `${name} is on: ${cards} unsuspended.`
              : `${name} is off: ${cards} suspended.`,
          })
          setVersion((count) => count + 1)
        })
        .catch((error: unknown) => setStatus({ kind: 'error', text: errorMessage(error) }))
        .finally(() => setBusyId(null))
    },
  }

  if (loaded.state.status === 'loading') {
    return (
      <>
        <h1 className="ls-h1">Decks</h1>
        <SkeletonRows rows={4} label="Loading your decks" />
      </>
    )
  }
  if (loaded.state.status === 'error') {
    return (
      <>
        <h1 className="ls-h1">Decks</h1>
        <LoadError message={loaded.state.message} onRetry={loaded.reload} />
      </>
    )
  }
  const { home, tree } = loaded.state.data
  // A folder that was deleted, or a remembered deck that is now a file, opens its folder.
  const path = folderId === null ? [] : pathTo(tree, folderId)
  const folderPath = path.at(-1) !== undefined && !isFolder(path.at(-1)!) ? path.slice(0, -1) : path
  const folder = folderPath.at(-1) ?? null

  const feedback =
    status.kind === 'error' ? (
      <Message tone="error">{status.text}</Message>
    ) : status.kind === 'done' ? (
      <Message tone="success">{status.text}</Message>
    ) : null

  const toolbar = (
    <div className="ls-toolbar">
      <Segmented
        legend="Show decks as"
        options={VIEW_CHOICES}
        value={view}
        onChange={onViewChange}
        hideLegend
      />
      {folder === null && (
        <button type="button" className="ls-btn ls-btn-ghost" onClick={() => run(api.importDeck())}>
          <Icon name="upload" />
          Import a deck
        </button>
      )}
    </div>
  )

  if (folder === null) {
    if (tree.roots.length === 0) {
      return (
        <>
          <h1 className="ls-h1">Decks</h1>
          {feedback}
          <FirstRun onAddCard={onAddCard} onImport={() => run(api.importDeck())} />
        </>
      )
    }
    return (
      <>
        <h1 className="ls-h1">Decks</h1>
        {feedback}
        <Today home={home} tree={tree} onStudy={actions.study} />
        {toolbar}
        <Contents nodes={tree.roots} view={view} actions={actions} switches={false} />
      </>
    )
  }

  return (
    <>
      <Breadcrumbs path={folderPath} onOpen={(deckId) => onOpenFolder(deckId)} />
      <h1 className="ls-h1 ls-folder-title">
        {titleOf(folder)}
        {folder.label.short !== null && <span className="ls-tag">{folder.label.short}</span>}
      </h1>
      {feedback}
      <FolderSummary folder={folder} actions={actions} />
      {toolbar}
      <Contents
        nodes={folder.children}
        loose={folder.ownCards > 0 ? folder : null}
        view={view}
        actions={actions}
        switches
      />
    </>
  )
}

function FirstRun({ onAddCard, onImport }: { onAddCard: () => void; onImport: () => void }) {
  return (
    <section className="ls-card">
      <p className="ls-lead">No decks yet.</p>
      <p>Import a deck you downloaded, or add your first card.</p>
      <div className="ls-actions">
        <button type="button" className="ls-btn ls-btn-primary" onClick={onImport}>
          <Icon name="upload" />
          Import a deck
        </button>
        <button type="button" className="ls-btn ls-btn-secondary" onClick={onAddCard}>
          <Icon name="add" />
          Add a card
        </button>
      </div>
    </section>
  )
}

/** The add-on picks what to study, so the top of the page is one button. */
function Today({
  home,
  tree,
  onStudy,
}: {
  home: HomeData
  tree: DeckTree
  onStudy: (deckId: number) => void
}) {
  const suggested = home.suggestedDeckId === null ? undefined : tree.byId.get(home.suggestedDeckId)
  const studied =
    home.studiedCards > 0 ? (
      <p className="ls-studied">
        Studied today: <span className="ls-num">{formatCount(home.studiedCards)}</span>{' '}
        {plural(home.studiedCards, 'card', 'cards')} in{' '}
        <span className="ls-num">{home.studiedMinutes}</span> min
      </p>
    ) : null
  if (suggested === undefined || home.dueTotal === 0) {
    return (
      <section className="ls-card ls-today" aria-labelledby="ls-today-title">
        <p className="ls-overline" id="ls-today-title">
          Today
        </p>
        <p className="ls-lead">Nothing is due right now.</p>
        {studied}
      </section>
    )
  }
  return (
    <section className="ls-card ls-today ls-today-row" aria-labelledby="ls-today-title">
      <div>
        <p className="ls-overline" id="ls-today-title">
          Due today
        </p>
        <p className="ls-due">
          <span className="ls-num ls-num-xl">{formatCount(home.dueTotal)}</span>{' '}
          {plural(home.dueTotal, 'card', 'cards')}
        </p>
        {studied}
      </div>
      <button type="button" className="ls-btn ls-btn-primary" onClick={() => onStudy(suggested.id)}>
        <Icon name="play" />
        Study {titleOf(suggested)}
      </button>
    </section>
  )
}

function Breadcrumbs({ path, onOpen }: { path: DeckNode[]; onOpen: (id: number | null) => void }) {
  return (
    <nav className="ls-breadcrumbs" aria-label="Folders">
      <ol>
        <li>
          <button type="button" className="ls-crumb" onClick={() => onOpen(null)}>
            <Icon name="back" />
            Decks
          </button>
        </li>
        {path.slice(0, -1).map((node) => (
          <li key={node.id}>
            <Icon name="chevron" />
            <button type="button" className="ls-crumb" onClick={() => onOpen(node.id)}>
              {node.label.short ?? titleOf(node)}
            </button>
          </li>
        ))}
        {path.at(-1) !== undefined && (
          <li aria-current="page">
            <Icon name="chevron" />
            <span className="ls-crumb-current">
              {path.at(-1)!.label.short ?? titleOf(path.at(-1)!)}
            </span>
          </li>
        )}
      </ol>
    </nav>
  )
}

function FolderSummary({ folder, actions }: { folder: DeckNode; actions: Actions }) {
  const lessons = lessonCount(folder)
  const state = switchState(folder)
  return (
    <section className="ls-card ls-folder-summary" aria-label="This folder">
      <div className="ls-folder-numbers">
        <p className="ls-due">
          <span className="ls-num ls-num-xl">{formatCount(folder.due)}</span> due today
        </p>
        <Counts node={folder} />
      </div>
      <div className="ls-folder-controls">
        {state !== 'empty' && (
          <DeckSwitch
            name={`All of ${titleOf(folder)}`}
            state={state}
            detail={`${lessons.on} of ${lessons.total} ${plural(lessons.total, 'lesson', 'lessons')} on`}
            busy={actions.busyId === folder.id}
            onChange={(on) => actions.toggle(folder, on, true)}
          />
        )}
        <div className="ls-actions">
          {folder.due > 0 && (
            <button
              type="button"
              className="ls-btn ls-btn-primary"
              onClick={() => actions.study(folder.id)}
            >
              <Icon name="play" />
              Study this folder
            </button>
          )}
          <button
            type="button"
            className="ls-btn ls-btn-secondary"
            onClick={() => actions.seeCards(folder.id)}
          >
            <Icon name="search" />
            See cards
          </button>
        </div>
      </div>
    </section>
  )
}

function Counts({ node }: { node: Pick<DeckNode, 'new' | 'learning' | 'review'> }) {
  return (
    <p className="ls-counts">
      <span>
        <span className="ls-num">{formatCount(node.new)}</span> new
      </span>
      <span>
        <span className="ls-num">{formatCount(node.learning)}</span> learning
      </span>
      <span>
        <span className="ls-num">{formatCount(node.review)}</span> review
      </span>
    </p>
  )
}

function Contents({
  nodes,
  loose = null,
  view,
  actions,
  switches,
}: {
  nodes: DeckNode[]
  /** A folder that holds cards of its own, outside any subdeck. */
  loose?: DeckNode | null
  view: DeckView
  actions: Actions
  switches: boolean
}) {
  const Item = view === 'grid' ? Tile : Row
  return (
    <ul
      className={view === 'grid' ? 'ls-grid' : 'ls-list ls-deck-list'}
      aria-label="Decks in this folder"
    >
      {loose !== null && <Item node={loose} actions={actions} switches={switches} loose />}
      {nodes.map((node) => (
        <Item key={node.id} node={node} actions={actions} switches={switches} />
      ))}
    </ul>
  )
}

interface ItemProps {
  node: DeckNode
  actions: Actions
  switches: boolean
  loose?: boolean
}

/** The switch for one deck, or nothing for a deck that can't be switched. */
function ItemSwitch({ node, actions, loose = false }: Omit<ItemProps, 'switches'>) {
  if (node.filtered) return <span className="ls-chip">Filtered</span>
  const name = loose ? `Cards in ${titleOf(node)} itself` : titleOf(node)
  if (loose || !isFolder(node)) {
    const own = loose ? node.ownCards : node.cards
    const active = loose ? node.ownActive : node.active
    if (own === 0) return null
    return (
      <DeckSwitch
        name={name}
        state={active > 0 ? 'on' : 'off'}
        detail={active > 0 ? 'On' : 'Off'}
        busy={actions.busyId === node.id}
        onChange={(on) => actions.toggle(node, on, !loose)}
      />
    )
  }
  const state = switchState(node)
  if (state === 'empty') return null
  const lessons = lessonCount(node)
  return (
    <DeckSwitch
      name={name}
      state={state}
      detail={`${lessons.on} of ${lessons.total} on`}
      busy={actions.busyId === node.id}
      onChange={(on) => actions.toggle(node, on, true)}
    />
  )
}

function Meta({ node, loose = false }: { node: DeckNode; loose?: boolean }) {
  if (loose) {
    return (
      <span className="ls-row-meta">
        <span className="ls-num">{formatCount(node.ownCards)}</span>{' '}
        {plural(node.ownCards, 'card', 'cards')}
      </span>
    )
  }
  if (isFolder(node)) {
    const { total } = lessonCount(node)
    return (
      <span className="ls-row-meta">
        <span className="ls-num">{formatCount(total)}</span> {plural(total, 'lesson', 'lessons')} ·{' '}
        <span className="ls-num">{formatCount(node.cards)}</span>{' '}
        {plural(node.cards, 'card', 'cards')}
      </span>
    )
  }
  return (
    <span className="ls-row-meta">
      <span className="ls-num">{formatCount(node.cards)}</span>{' '}
      {plural(node.cards, 'card', 'cards')}
      {node.cards > 0 && node.active === 0 && ' · all suspended'}
    </span>
  )
}

function Due({ node, loose = false }: { node: DeckNode; loose?: boolean }) {
  if (loose) return null
  return node.due > 0 ? (
    <span className="ls-due-count">
      <span className="ls-num">{formatCount(node.due)}</span> due
    </span>
  ) : (
    <span className="ls-due-count ls-due-none">Nothing due</span>
  )
}

/** A module leads with its tag ("MSK/I"), its full name underneath; a lesson with its number. */
function Title({ node, loose = false }: { node: DeckNode; loose?: boolean }) {
  if (loose) {
    return (
      <span className="ls-item-names">
        <span className="ls-item-title">Not in a subdeck</span>
      </span>
    )
  }
  const order = orderOf(node)
  return (
    <span className="ls-item-names">
      <span className="ls-item-title">
        {order !== null && <span className="ls-num ls-order">{order}</span>}
        <span className="ls-item-name">{breakable(node.label.short ?? titleOf(node))}</span>
        {node.label.code !== null && <span className="ls-tag">{node.label.code}</span>}
      </span>
      {node.label.short !== null && <span className="ls-item-sub">{breakable(titleOf(node))}</span>}
    </span>
  )
}

function FileActions({ node, actions, loose = false }: Omit<ItemProps, 'switches'>) {
  if (loose) return null
  return (
    <span className="ls-item-actions">
      {node.due > 0 && (
        <button
          type="button"
          className="ls-btn ls-btn-secondary ls-btn-small"
          aria-label={`Study ${titleOf(node)}`}
          onClick={() => actions.study(node.id)}
        >
          Study
        </button>
      )}
      <button
        type="button"
        className="ls-btn ls-btn-ghost ls-btn-small"
        aria-label={`See cards in ${titleOf(node)}`}
        onClick={() => actions.seeCards(node.id)}
      >
        Cards
      </button>
    </span>
  )
}

function Tile({ node, actions, switches, loose = false }: ItemProps) {
  const folder = !loose && isFolder(node)
  const off = !loose && !folder && node.cards > 0 && node.active === 0
  return (
    <li className={`ls-tile${folder ? ' ls-tile-folder' : ''}${off ? ' ls-off' : ''}`}>
      <div className="ls-tile-head">
        <Icon name={folder ? 'folder' : 'list'} />
        {folder ? (
          <button
            type="button"
            className="ls-tile-open"
            aria-label={`Open ${titleOf(node)}`}
            onClick={() => actions.open(node.id)}
          >
            <Title node={node} />
          </button>
        ) : (
          <Title node={node} loose={loose} />
        )}
        {folder && <Icon name="chevron" />}
      </div>
      <Due node={node} loose={loose} />
      <Meta node={node} loose={loose} />
      <div className="ls-tile-foot">
        {switches && <ItemSwitch node={node} actions={actions} loose={loose} />}
        {!folder && <FileActions node={node} actions={actions} loose={loose} />}
      </div>
    </li>
  )
}

function Row({ node, actions, switches, loose = false }: ItemProps) {
  const folder = !loose && isFolder(node)
  const off = !loose && !folder && node.cards > 0 && node.active === 0
  const body = (
    <>
      <Icon name={folder ? 'folder' : 'list'} />
      <span className="ls-row-text">
        <Title node={node} loose={loose} />
        <Meta node={node} loose={loose} />
      </span>
      <Due node={node} loose={loose} />
    </>
  )
  return (
    <li className={`ls-row ls-deck-row${off ? ' ls-off' : ''}`}>
      {switches && (
        <span className="ls-row-switch">
          <ItemSwitch node={node} actions={actions} loose={loose} />
        </span>
      )}
      {folder ? (
        <button
          type="button"
          className="ls-row-open"
          aria-label={`Open ${titleOf(node)}`}
          onClick={() => actions.open(node.id)}
        >
          {body}
          <Icon name="chevron" />
        </button>
      ) : (
        <span className="ls-row-open ls-row-file">
          {body}
          <FileActions node={node} actions={actions} loose={loose} />
        </span>
      )}
    </li>
  )
}
