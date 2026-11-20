import { useState } from 'react'
import type { Api } from '../api'
import { LoadError, Segmented, SkeletonRows, type Choice } from '../controls'
import { breakable, formatCount } from '../format'
import { Icon } from '../Icon'
import { buildTree, isFolder, subtree, type DeckNode, type DeckTree } from '../tree'
import type { HomeData } from '../types'
import { errorMessage, useLoad } from '../useLoad'

type Show = 'all' | 'on' | 'due'

const SHOW_CHOICES: readonly Choice<Show>[] = [
  { value: 'all', label: 'All' },
  { value: 'on', label: 'On' },
  { value: 'due', label: 'Due or learning' },
]

// A message names up to this many lessons, then counts the rest.
const MAX_NAMES = 5

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)
const lessonsWord = (count: number) => `${count} ${plural(count, 'lesson', 'lessons')}`

/** What a deck is called in a row. */
const titleOf = (node: DeckNode): string => node.label.title

/** Lesson numbers read as a file index: 1 becomes "01". */
const orderOf = (node: DeckNode): string | null =>
  node.label.order === null ? null : String(node.label.order).padStart(2, '0')

/** A lesson is a deck that holds cards of its own; it is on while any can be studied. */
const lessonsIn = (node: DeckNode): DeckNode[] =>
  subtree(node).filter((each) => !each.filtered && each.ownCards > 0)
const isOn = (lesson: DeckNode): boolean => lesson.ownActive > 0

const namesOf = (lessons: readonly DeckNode[]): string =>
  lessons.slice(0, MAX_NAMES).map(titleOf).join(', ') +
  (lessons.length > MAX_NAMES ? ` and ${lessons.length - MAX_NAMES} more` : '')

interface Loaded {
  home: HomeData
  tree: DeckTree
}

type State = 'on' | 'off' | 'mixed'

interface Row {
  node: DeckNode
  depth: number
  /** A folder, a lesson, a folder's own cards, or a deck with no switch. */
  kind: 'folder' | 'lesson' | 'loose' | 'plain'
  open: boolean
  /** Every lesson the row stands for, and the ones the filters leave listed. */
  lessons: DeckNode[]
  listed: DeckNode[]
}

/** One earlier change: what it was, and how each lesson it touched stood before. */
interface Step {
  what: string
  before: { id: number; on: boolean }[]
}

const stateOf = (lessons: readonly DeckNode[]): State => {
  const on = lessons.filter(isOn).length
  return on === 0 ? 'off' : on === lessons.length ? 'on' : 'mixed'
}

/** The Decks tab's one job: turn on the lessons to study today, then start. */
export function DecksTab({
  api,
  onSeeCards,
  onAddCard,
}: {
  api: Api
  onSeeCards: (deckId: number) => void
  onAddCard: () => void
}) {
  const loaded = useLoad<Loaded>(
    () =>
      Promise.all([api.home(), api.deckTree()]).then(([home, data]) => ({
        home,
        tree: buildTree(data.decks),
      })),
    'decks',
  )
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState<Step[]>([])
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set())
  const [show, setShow] = useState<Show>('all')
  const [query, setQuery] = useState('')

  const fail = (error: unknown) => setMessage({ text: errorMessage(error), error: true })
  const run = (action: Promise<unknown>) => {
    action.catch(fail)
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

  if (tree.roots.length === 0) {
    return (
      <>
        <h1 className="ls-h1">Decks</h1>
        {message !== null && <p role="alert">{message.text}</p>}
        <FirstRun onAddCard={onAddCard} onImport={() => run(api.importDeck())} />
      </>
    )
  }

  const everyLesson = tree.roots.flatMap(lessonsIn)
  const onCount = everyLesson.filter(isOn).length
  const text = query.trim().toLowerCase()
  const filtering = text !== '' || show !== 'all'
  const matches = (lesson: DeckNode): boolean =>
    (text === '' || titleOf(lesson).toLowerCase().includes(text)) &&
    (show === 'all' ||
      (show === 'on' && isOn(lesson)) ||
      (show === 'due' && lesson.learning + lesson.review > 0))

  const rows: Row[] = []
  const walk = (node: DeckNode, depth: number) => {
    const lessons = lessonsIn(node)
    const listed = lessons.filter(matches)
    if (lessons.length === 0) {
      if (!filtering) rows.push({ node, depth, kind: 'plain', open: false, lessons, listed })
      return
    }
    if (listed.length === 0) return
    if (!isFolder(node)) {
      rows.push({ node, depth, kind: 'lesson', open: false, lessons, listed })
      return
    }
    // A search opens every folder it finds something in.
    const open = text !== '' || !closed.has(node.id)
    rows.push({ node, depth, kind: 'folder', open, lessons, listed })
    if (!open) return
    if (node.ownCards > 0 && matches(node)) {
      rows.push({
        node,
        depth: depth + 1,
        kind: 'loose',
        open: false,
        lessons: [node],
        listed: [node],
      })
    }
    for (const child of node.children) walk(child, depth + 1)
  }
  for (const root of tree.roots) walk(root, 0)

  const hidden = everyLesson.filter((lesson) => !matches(lesson))
  const hiddenOn = hidden.filter(isOn)

  /** Switch lessons, read the counts again, and say what changed. */
  const change = (
    calls: () => Promise<unknown>,
    what: string,
    touched: readonly DeckNode[],
    undoing: boolean,
  ) => {
    const before = touched.map((lesson) => ({ id: lesson.id, on: isOn(lesson) }))
    setBusy(true)
    calls()
      .then(() => Promise.all([api.home(), api.deckTree()]))
      .then(([nextHome, data]) => {
        loaded.set({ home: nextHome, tree: buildTree(data.decks) })
        const was = home.dueTotal
        const now = nextHome.dueTotal
        const tail =
          was === now
            ? `Still ${formatCount(now)} ${plural(now, 'card', 'cards')} today.`
            : `Today went from ${formatCount(was)} to ${formatCount(now)} ${plural(now, 'card', 'cards')}.`
        setMessage({ text: `${undoing ? 'Undid: ' : ''}${what}. ${tail}`, error: false })
        setHistory((steps) => (undoing ? steps.slice(0, -1) : [...steps, { what, before }]))
      })
      .catch(fail)
      .finally(() => setBusy(false))
  }

  /** One call per lesson, in order, so a failure stops before the rest. */
  const each = (targets: readonly { id: number; on: boolean }[]) => async () => {
    for (const target of targets) await api.switchDeck(target.id, target.on, false)
  }

  const toggle = (row: Row) => {
    const turnOn = stateOf(row.listed) !== 'on'
    const touched = row.listed.filter((lesson) => isOn(lesson) !== turnOn)
    const whole = row.listed.length === row.lessons.length
    const name = row.kind === 'loose' ? `cards in ${titleOf(row.node)} itself` : titleOf(row.node)
    const what =
      row.kind !== 'folder'
        ? `Turned ${turnOn ? 'on' : 'off'} ${name}`
        : turnOn
          ? `Turned on ${namesOf(touched)} in ${name}`
          : `Turned off ${row.listed.length}${whole ? '' : ' listed'} ${plural(row.listed.length, 'lesson', 'lessons')} in ${name}`
    const calls =
      row.kind === 'loose'
        ? () => api.switchDeck(row.node.id, turnOn, false)
        : whole
          ? () => api.switchDeck(row.node.id, turnOn, true)
          : each(row.listed.map((lesson) => ({ id: lesson.id, on: turnOn })))
    change(calls, what, touched, false)
  }

  const setAll = (on: boolean) => {
    const touched = everyLesson.filter((lesson) => isOn(lesson) !== on)
    change(
      async () => {
        for (const root of tree.roots) await api.switchDeck(root.id, on, true)
      },
      `Turned all ${everyLesson.length} lessons ${on ? 'on' : 'off'}`,
      touched,
      false,
    )
  }

  const last = history.at(-1)
  const undo = () => {
    if (last === undefined) return
    const lessons = last.before.flatMap((entry) => tree.byId.get(entry.id) ?? [])
    change(each(last.before), last.what, lessons, true)
  }

  const target =
    tree.roots.length === 1
      ? tree.roots[0]
      : home.suggestedDeckId === null
        ? undefined
        : tree.byId.get(home.suggestedDeckId)
  const sum = (key: 'new' | 'learning' | 'review') =>
    tree.roots.reduce((total, root) => total + root[key], 0)

  return (
    <>
      <h1 className="ls-h1">Decks</h1>

      <div className="ls-decks">
        <div className="ls-decks-side">
          <section className="ls-now" aria-labelledby="ls-today-title">
            <div className="ls-now-do">
              <h2 className="ls-today-word" id="ls-today-title">
                Today
              </h2>
              <p className="ls-now-lead">
                <span className="ls-num ls-num-xl">{formatCount(home.dueTotal)}</span>
                <span>{plural(home.dueTotal, 'card', 'cards')} to study now</span>
              </p>
              <p className="ls-row-meta">
                From {onCount} of {everyLesson.length}{' '}
                {plural(everyLesson.length, 'lesson', 'lessons')} that{' '}
                {onCount === 1 ? 'is' : 'are'} on.
              </p>
              {target !== undefined && target.due > 0 ? (
                <button
                  type="button"
                  className="ls-btn ls-btn-start"
                  disabled={busy}
                  onClick={() => run(api.study(target.id))}
                >
                  <Icon name="play" />
                  Start {formatCount(target.due)} {plural(target.due, 'card', 'cards')}
                  {tree.roots.length > 1 && ` in ${titleOf(target)}`}
                </button>
              ) : (
                <span className="ls-bar-idle">
                  {onCount === 0 ? 'Turn on a lesson to start' : 'Nothing is due right now'}
                </span>
              )}
            </div>
            <div className="ls-now-next">
              <p className="ls-overline">Coming up when you start</p>
              <dl className="ls-now-parts">
                <div>
                  <dd className="ls-num">{formatCount(sum('learning'))}</dd>
                  <dt>Learning</dt>
                  <dd className="ls-now-what">Cards you are part-way through</dd>
                </div>
                <div>
                  <dd className="ls-num">{formatCount(sum('review'))}</dd>
                  <dt>Due</dt>
                  <dd className="ls-now-what">Reviews scheduled for today</dd>
                </div>
                <div>
                  <dd className="ls-num">{formatCount(sum('new'))}</dd>
                  <dt>New</dt>
                  <dd className="ls-now-what">Cards you have not seen yet</dd>
                </div>
              </dl>
              {home.studiedCards > 0 && (
                <p className="ls-studied">
                  Done so far today:{' '}
                  <span className="ls-num">{formatCount(home.studiedCards)}</span>{' '}
                  {plural(home.studiedCards, 'card', 'cards')} in{' '}
                  <span className="ls-num">{home.studiedMinutes}</span> min
                </p>
              )}
            </div>
          </section>
        </div>

        <div className="ls-decks-main">
          <div className="ls-toolbar ls-tree-toolbar">
            <Segmented legend="Show" options={SHOW_CHOICES} value={show} onChange={setShow} />
            <label className="ls-tree-search">
              <Icon name="search" />
              <span className="ls-visually-hidden">Find a lesson</span>
              <input
                type="text"
                placeholder="Find a lesson"
                value={query}
                maxLength={100}
                onChange={(event) => setQuery(event.target.value)}
              />
              {query !== '' && (
                <button type="button" aria-label="Clear search" onClick={() => setQuery('')}>
                  <Icon name="close" />
                </button>
              )}
            </label>
            <button
              type="button"
              className="ls-btn ls-btn-ghost"
              onClick={() => run(api.importDeck())}
            >
              <Icon name="upload" />
              Import a deck
            </button>
          </div>

          {filtering && hidden.length > 0 && (
            <p className="ls-tree-note">
              {lessonsWord(hidden.length)} hidden by the {text !== '' ? 'search' : 'Show filter'}.
              {hiddenOn.length > 0 && ` Still on: ${namesOf(hiddenOn)}.`}
            </p>
          )}

          <div className="ls-tree-head" aria-hidden="true">
            <span className="ls-tree-head-name">Name</span>
            <span className="ls-tree-num">New</span>
            <span className="ls-tree-num">Learning</span>
            <span className="ls-tree-num">Due</span>
            <span className="ls-tree-state">Study</span>
          </div>

          <ul className="ls-tree" aria-label="Decks and lessons">
            {rows.map((row) => (
              <TreeRow
                key={`${row.kind}:${row.node.id}`}
                row={row}
                busy={busy}
                onToggle={() => toggle(row)}
                onFold={() =>
                  setClosed((previous) => {
                    const next = new Set(previous)
                    if (next.has(row.node.id)) next.delete(row.node.id)
                    else next.add(row.node.id)
                    return next
                  })
                }
                onStudy={() => run(api.study(row.node.id))}
                onSeeCards={() => onSeeCards(row.node.id)}
              />
            ))}
          </ul>
          {rows.length === 0 && (
            <p className="ls-tree-note">
              No lessons to list. {text !== '' ? 'Clear the search.' : 'Set Show to All.'}
            </p>
          )}

          <details className="ls-tree-about">
            <summary>What Off does to your cards</summary>
            <p>
              Off suspends that lesson&apos;s cards in Anki. On brings them back. Nothing is
              deleted.
            </p>
          </details>
        </div>
      </div>

      <div className="ls-bar">
        <p className="ls-bar-text" role={message?.error === true ? 'alert' : 'status'}>
          <strong>
            <span className="ls-num">{onCount}</span> of{' '}
            <span className="ls-num">{everyLesson.length}</span> lessons on.
          </strong>{' '}
          {message?.text}
        </p>
        <button
          type="button"
          className="ls-btn ls-btn-secondary ls-btn-small"
          disabled={busy || last === undefined}
          onClick={undo}
        >
          <Icon name="undo" />
          Undo
        </button>
        <button
          type="button"
          className="ls-btn ls-btn-secondary ls-btn-small"
          disabled={busy || onCount === 0}
          onClick={() => setAll(false)}
        >
          Turn all off
        </button>
        <button
          type="button"
          className="ls-btn ls-btn-secondary ls-btn-small"
          disabled={busy || onCount === everyLesson.length}
          onClick={() => setAll(true)}
        >
          Turn all on
        </button>
      </div>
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

/** A module leads with its tag ("MSK/I"), its full name underneath; a lesson with its number. */
function Title({ node, loose }: { node: DeckNode; loose: boolean }) {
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

function Numbers({ node }: { node: DeckNode }) {
  return (
    <span className="ls-tree-nums">
      <span className="ls-tree-num ls-num">
        <span className="ls-tree-lab">New </span>
        {formatCount(node.new)}
      </span>
      <span className="ls-tree-num ls-num">
        <span className="ls-tree-lab">Learning </span>
        {formatCount(node.learning)}
      </span>
      <span className="ls-tree-num ls-num">
        <span className="ls-tree-lab">Due </span>
        {formatCount(node.review)}
      </span>
    </span>
  )
}

function TreeRow({
  row,
  busy,
  onToggle,
  onFold,
  onStudy,
  onSeeCards,
}: {
  row: Row
  busy: boolean
  onToggle: () => void
  onFold: () => void
  onStudy: () => void
  onSeeCards: () => void
}) {
  const { node, kind } = row
  const loose = kind === 'loose'
  // The word describes every lesson in the row, listed or not; a click changes the listed ones.
  const state = stateOf(row.lessons)
  const on = row.lessons.filter(isOn).length
  const word = state === 'on' ? 'On' : state === 'off' ? 'Off' : `${on} of ${row.lessons.length} on`
  const partly = row.listed.length < row.lessons.length
  const meta =
    kind === 'folder'
      ? partly
        ? `${row.listed.length} of ${row.lessons.length} lessons listed`
        : lessonsWord(row.lessons.length)
      : null
  const name = loose ? `Cards in ${titleOf(node)} itself` : titleOf(node)
  const body = (
    <>
      <span className="ls-tree-name">
        <Icon name={kind === 'folder' ? 'folder' : 'list'} />
        <span className="ls-row-text">
          <Title node={node} loose={loose} />
          {meta !== null && <span className="ls-row-meta">{meta}</span>}
        </span>
      </span>
      {!loose && <Numbers node={node} />}
      <span className="ls-tree-gap" aria-hidden="true" />
    </>
  )
  return (
    <li
      className={`ls-tree-row${kind === 'folder' ? ' ls-tree-folder' : ''}${state === 'off' && kind !== 'plain' ? ' ls-off' : ''}`}
      style={{ paddingLeft: 8 + row.depth * 28 }}
      data-depth={Math.min(row.depth, 3)}
    >
      {kind === 'folder' ? (
        <button
          type="button"
          className="ls-tree-fold"
          aria-expanded={row.open}
          aria-label={`${row.open ? 'Collapse' : 'Expand'} ${titleOf(node)}`}
          onClick={onFold}
        >
          <Icon name="chevron" />
        </button>
      ) : (
        <span className="ls-tree-fold" aria-hidden="true" />
      )}
      {kind === 'plain' ? (
        <span className="ls-tree-switch ls-tree-plain">
          {body}
          <span className="ls-tree-state">
            {node.filtered && <span className="ls-chip">Filtered</span>}
          </span>
        </span>
      ) : (
        <button
          type="button"
          className="ls-tree-switch"
          role={kind === 'folder' ? 'checkbox' : 'switch'}
          aria-checked={state === 'mixed' ? 'mixed' : state === 'on'}
          aria-label={name}
          aria-describedby={`ls-tree-word-${kind}-${node.id}`}
          disabled={busy}
          onClick={onToggle}
        >
          {body}
          <span className="ls-tree-state" data-state={state}>
            <span className="ls-switch-track" aria-hidden="true">
              <span className="ls-switch-thumb" />
            </span>
            <span id={`ls-tree-word-${kind}-${node.id}`}>{word}</span>
          </span>
        </button>
      )}
      {!loose && (
        <span className="ls-tree-actions">
          {node.due > 0 && (
            <button
              type="button"
              className="ls-btn ls-btn-ghost ls-btn-small"
              aria-label={`Study ${titleOf(node)}`}
              onClick={onStudy}
            >
              Study
            </button>
          )}
          <button
            type="button"
            className="ls-btn ls-btn-ghost ls-btn-small"
            aria-label={`See cards in ${titleOf(node)}`}
            onClick={onSeeCards}
          >
            Cards
          </button>
        </span>
      )}
    </li>
  )
}
