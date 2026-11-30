import { useCallback, useRef, useState } from 'react'
import type { Api } from '../api'
import { LoadError, Segmented, SkeletonRows, type Choice } from '../controls'
import { formatCount } from '../format'
import { Icon } from '../Icon'
import { Menu, type MenuItem, type MenuPoint } from '../Menu'
import type { DeckView } from '../storage'
import { buildTree, isFolder, pathTo, type DeckNode, type DeckTree } from '../tree'
import type { HomeData } from '../types'
import { track } from '../usage'
import { errorMessage, useLoad } from '../useLoad'
import {
  isOn,
  lessonsIn,
  lessonsWord,
  plural,
  stateOf,
  titleOf,
  TreeRow,
  type Row,
} from './deckRows'
import { DeckTiles, tileRows, useFolderNav, type RowActions } from './DeckTiles'

type Show = 'all' | 'on' | 'due'

const SHOW_CHOICES: readonly Choice<Show>[] = [
  { value: 'all', label: 'All' },
  { value: 'on', label: 'On' },
  { value: 'due', label: 'Due or learning' },
]

const VIEW_CHOICES: readonly Choice<DeckView>[] = [
  { value: 'list', label: 'List', icon: 'list' },
  { value: 'tiles', label: 'Tiles', icon: 'grid' },
]

// A message names up to this many lessons, then counts the rest.
const MAX_NAMES = 5
// A tree this long splits into two columns where the window is wide enough.
const MIN_ROWS_TO_SPLIT = 8

const namesOf = (lessons: readonly DeckNode[]): string =>
  lessons.slice(0, MAX_NAMES).map(titleOf).join(', ') +
  (lessons.length > MAX_NAMES ? ` and ${lessons.length - MAX_NAMES} more` : '')

interface Loaded {
  home: HomeData
  tree: DeckTree
}

/** One earlier change: what it was, and how each lesson it touched stood before. */
interface Step {
  what: string
  before: { id: number; on: boolean }[]
}

type Target = { id: number; on: boolean }

/**
 * The tree as it will be once the switches pressed so far are saved: each
 * lesson in `overlay` shows the state it was switched to, so a switch moves
 * the moment it is pressed and Anki catches up in the background.
 */
function withOverlay(tree: DeckTree, overlay: ReadonlyMap<number, boolean>): DeckTree {
  if (overlay.size === 0) return tree
  return buildTree(
    [...tree.byId.values()].map((node) => {
      const on = overlay.get(node.id)
      if (on === undefined) return node
      return { ...node, ownActive: on ? Math.max(node.ownActive, node.ownCards, 1) : 0 }
    }),
  )
}

/**
 * Where a long tree splits into a second column: at the row nearest the middle
 * that starts a deck or one of its top folders, so no folder is cut in two.
 */
export function columnBreak(rows: readonly { depth: number }[]): number | null {
  if (rows.length < MIN_ROWS_TO_SPLIT) return null
  let best: number | null = null
  rows.forEach((row, index) => {
    if (index === 0 || row.depth > 1) return
    const distance = Math.abs(index - rows.length / 2)
    if (best === null || distance < Math.abs(best - rows.length / 2)) best = index
  })
  return best
}

/** The Decks tab's one job: turn on the lessons to study today, then start. */
export function DecksTab({
  api,
  view: initialView = 'list',
  onViewChange,
  folderId = null,
  onFolderChange,
  onSeeCards,
  onAddCard,
}: {
  api: Api
  /** List or tiles, as the student last left it. */
  view?: DeckView
  onViewChange?: (view: DeckView) => void
  /** The folder open in the tiles view, as the student last left it; null for every deck. */
  folderId?: number | null
  onFolderChange?: (id: number | null) => void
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
  const [history, setHistory] = useState<Step[]>([])
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set())
  const [show, setShow] = useState<Show>('all')
  const [query, setQuery] = useState('')
  const [view, setView] = useState<DeckView>(initialView)
  const nav = useFolderNav(folderId, onFolderChange)
  const changeView = (next: DeckView) => {
    setView(next)
    if (next === 'tiles') track('deck-tiles')
    onViewChange?.(next)
  }
  // Switches pressed and not yet read back from Anki: lesson id -> on.
  const [overlay, setOverlay] = useState<ReadonlyMap<number, boolean>>(new Map())
  const [menu, setMenu] = useState<{ at: MenuPoint; row: Row } | null>(null)
  // Changes run one after another, in the order they were pressed.
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const pending = useRef(0)
  // Today's total before the first of the changes now being saved, for the message.
  const totalBefore = useRef<number | null>(null)
  const lastWhat = useRef('')
  const menuOpener = useRef<HTMLElement | null>(null)
  const closeMenu = useCallback(() => {
    setMenu(null)
    if (menuOpener.current?.isConnected) menuOpener.current.focus()
  }, [])

  const fail = (error: unknown) => setMessage({ text: errorMessage(error), error: true })
  /** Run something after every change already pressed, so studying never starts early. */
  const run = (action: () => Promise<unknown>) => {
    const work = chain.current.then(action)
    chain.current = work.catch(() => undefined)
    work.catch(fail)
  }

  if (loaded.state.status === 'loading') {
    return (
      <>
        <h1 className="ls-visually-hidden">Decks</h1>
        <SkeletonRows rows={4} label="Loading your decks" />
      </>
    )
  }
  if (loaded.state.status === 'error') {
    return (
      <>
        <h1 className="ls-visually-hidden">Decks</h1>
        <LoadError message={loaded.state.message} onRetry={loaded.reload} />
      </>
    )
  }
  const { home } = loaded.state.data
  const saved = loaded.state.data.tree
  const tree = withOverlay(saved, overlay)

  if (tree.roots.length === 0) {
    return (
      <>
        <h1 className="ls-visually-hidden">Decks</h1>
        {message !== null && <p role="alert">{message.text}</p>}
        <FirstRun onAddCard={onAddCard} onImport={() => run(() => api.importDeck())} />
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

  /** Read Anki's counts again once every pressed switch is saved, and say what changed. */
  const readBack = () => {
    Promise.all([api.home(), api.deckTree()])
      .then(([nextHome, data]) => {
        // A switch pressed while this was being read will read again when it is saved.
        if (pending.current > 0) return
        loaded.set({ home: nextHome, tree: buildTree(data.decks) })
        setOverlay(new Map())
        const was = totalBefore.current ?? nextHome.dueTotal
        const now = nextHome.dueTotal
        totalBefore.current = null
        const tail =
          was === now
            ? `Still ${formatCount(now)} ${plural(now, 'card', 'cards')} today.`
            : `Today went from ${formatCount(was)} to ${formatCount(now)} ${plural(now, 'card', 'cards')}.`
        setMessage({ text: `${lastWhat.current}. ${tail}`, error: false })
      })
      .catch(fail)
  }

  /**
   * Show the switches at once, save in the background, and read the counts
   * again when everything pressed is saved. A change that fails is put back.
   */
  const change = (
    calls: () => Promise<unknown>,
    what: string,
    targets: readonly Target[],
    undoing: boolean,
  ) => {
    const before = targets.flatMap((target) => {
      const lesson = tree.byId.get(target.id)
      return lesson === undefined ? [] : [{ id: lesson.id, on: isOn(lesson) }]
    })
    const step: Step = { what, before }
    setOverlay((previous) => {
      const next = new Map(previous)
      for (const target of targets) next.set(target.id, target.on)
      return next
    })
    setHistory((steps) => (undoing ? steps.slice(0, -1) : [...steps, step]))
    lastWhat.current = `${undoing ? 'Undid: ' : ''}${what}`
    setMessage({ text: `${lastWhat.current}.`, error: false })
    if (pending.current === 0) totalBefore.current = home.dueTotal
    pending.current += 1
    const work = chain.current.then(calls)
    chain.current = work.catch(() => undefined)
    work
      .catch((error: unknown) => {
        setOverlay((previous) => {
          const next = new Map(previous)
          for (const target of targets) next.delete(target.id)
          return next
        })
        if (!undoing) setHistory((steps) => steps.filter((each) => each !== step))
        fail(error)
      })
      .finally(() => {
        pending.current -= 1
        if (pending.current === 0) readBack()
      })
  }

  /** One call per lesson, in order, so a failure stops before the rest. */
  const each = (targets: readonly { id: number; on: boolean }[]) => async () => {
    for (const target of targets) await api.switchDeck(target.id, target.on, false)
  }

  const toggle = (row: Row) => {
    const turnOn = stateOf(row.listed) !== 'on'
    const touched = row.listed.filter((lesson) => isOn(lesson) !== turnOn)
    const targets = row.listed.map((lesson) => ({ id: lesson.id, on: turnOn }))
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
    change(calls, what, targets, false)
  }

  /** The one lesson or folder on, the rest of its deck off: the usual way to study one thing. */
  const onlyThis = (row: Row) => {
    const root = pathTo(tree, row.node.id)[0]
    if (root === undefined || root.id === row.node.id) return
    const inside = new Set(lessonsIn(row.node).map((lesson) => lesson.id))
    const targets = lessonsIn(root).map((lesson) => ({ id: lesson.id, on: inside.has(lesson.id) }))
    track('only-this')
    change(
      () => api.onlyThis({ kind: 'deck', deckId: row.node.id }),
      `Turned on only ${titleOf(row.node)}`,
      targets,
      false,
    )
  }

  const menuItems = (row: Row): MenuItem[] => {
    const state = stateOf(row.lessons)
    const items: MenuItem[] = []
    // In the tiles, a folder's menu starts with Open, as Finder's does.
    if (view === 'tiles' && row.kind === 'folder' && row.node.id !== nav.place) {
      items.push({
        key: 'open',
        label: 'Open',
        icon: 'folder',
        onSelect: () => {
          track('tiles-open')
          nav.go(row.node.id)
        },
      })
    }
    const root = pathTo(tree, row.node.id)[0]
    if (row.kind !== 'loose' && root !== undefined && root.id !== row.node.id) {
      items.push({
        key: 'only',
        label: 'Turn on only this',
        icon: 'play',
        onSelect: () => onlyThis(row),
      })
    }
    items.push({
      key: 'switch',
      label: state === 'on' ? 'Turn off' : 'Turn on',
      icon: state === 'on' ? 'pause' : 'play',
      onSelect: () => toggle(row),
    })
    if (row.kind !== 'loose') {
      if (row.node.due > 0) {
        items.push({
          key: 'study',
          label: 'Study',
          icon: 'play',
          separated: true,
          onSelect: () => run(() => api.study(row.node.id)),
        })
      }
      items.push({
        key: 'cards',
        label: 'See its cards',
        icon: 'list',
        separated: row.node.due === 0,
        onSelect: () => onSeeCards(row.node.id),
      })
    }
    return items
  }

  const setAll = (on: boolean) => {
    change(
      async () => {
        for (const root of tree.roots) await api.switchDeck(root.id, on, true)
      },
      `Turned all ${everyLesson.length} lessons ${on ? 'on' : 'off'}`,
      everyLesson.map((lesson) => ({ id: lesson.id, on })),
      false,
    )
  }

  const last = history.at(-1)
  const undo = () => {
    if (last === undefined) return
    change(each(last.before), last.what, last.before, true)
  }
  const split = text === '' && view === 'list' ? columnBreak(rows) : null
  // The folder open in the tiles; one that is gone, or is now a lesson, opens the top.
  const opened = nav.place === null ? undefined : tree.byId.get(nav.place)
  const here = opened !== undefined && isFolder(opened) ? opened : undefined
  const fold = (row: Row) =>
    setClosed((previous) => {
      const next = new Set(previous)
      if (next.has(row.node.id)) next.delete(row.node.id)
      else next.add(row.node.id)
      return next
    })
  const openMenu = (row: Row) => (at: MenuPoint, opener: HTMLElement) => {
    menuOpener.current = opener
    track('deck-menu')
    setMenu({ at, row })
  }
  const actions = (row: Row): RowActions => ({
    onToggle: () => toggle(row),
    onMenu: openMenu(row),
    onStudy: () => run(() => api.study(row.node.id)),
    onSeeCards: () => onSeeCards(row.node.id),
  })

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
      <h1 className="ls-visually-hidden">Decks</h1>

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
                  title={
                    tree.roots.length > 1
                      ? `Start ${formatCount(target.due)} ${plural(target.due, 'card', 'cards')} in ${titleOf(target)}`
                      : undefined
                  }
                  onClick={() => run(() => api.study(target.id))}
                >
                  <span className="ls-now-start-main">
                    <Icon name="play" />
                    Start {formatCount(target.due)} {plural(target.due, 'card', 'cards')}
                  </span>{' '}
                  {tree.roots.length > 1 && (
                    <span className="ls-now-start-deck">in {titleOf(target)}</span>
                  )}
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
            <Segmented legend="View" options={VIEW_CHOICES} value={view} onChange={changeView} />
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
              onClick={() => run(() => api.importDeck())}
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

          {view === 'list' ? (
            <>
              <div className="ls-tree-head" aria-hidden="true">
                <span className="ls-tree-head-name">Name</span>
                <span className="ls-tree-num">New</span>
                <span className="ls-tree-num">Learning</span>
                <span className="ls-tree-num">Due</span>
                <span className="ls-tree-gap" />
                <span className="ls-tree-state">On</span>
              </div>

              <ul
                className={`ls-tree${split !== null ? ' ls-tree-splits' : ''}`}
                aria-label="Decks and lessons"
              >
                {rows.map((row, index) => (
                  <TreeRow
                    key={`${row.kind}:${row.node.id}`}
                    row={row}
                    {...actions(row)}
                    columnStart={index === split}
                    onFold={() => fold(row)}
                  />
                ))}
              </ul>
            </>
          ) : (
            <DeckTiles
              tree={tree}
              nav={nav}
              here={here}
              rows={tileRows(tree, here, matches, filtering, text !== '')}
              search={query.trim()}
              filtering={filtering}
              actions={actions}
            />
          )}
          {view === 'list' && rows.length === 0 && (
            <p className="ls-tree-note">
              No lessons to list. {text !== '' ? 'Clear the search.' : 'Set Show to All.'}
            </p>
          )}

          <details className="ls-tree-about">
            <summary>What Off does to your cards</summary>
            <p>
              Off suspends that lesson&apos;s cards in Anki. On brings them back. Nothing is
              deleted. Right-click a lesson to turn on only that one.
            </p>
          </details>
        </div>
      </div>
      {menu !== null && (
        <Menu
          label={`Actions for ${titleOf(menu.row.node)}`}
          title={titleOf(menu.row.node)}
          items={menuItems(menu.row)}
          at={menu.at}
          onClose={closeMenu}
        />
      )}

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
          disabled={last === undefined}
          onClick={undo}
        >
          <Icon name="undo" />
          Undo
        </button>
        <button
          type="button"
          className="ls-btn ls-btn-secondary ls-btn-small"
          disabled={onCount === 0}
          onClick={() => setAll(false)}
        >
          Turn all off
        </button>
        <button
          type="button"
          className="ls-btn ls-btn-secondary ls-btn-small"
          disabled={onCount === everyLesson.length}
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
