import { useCallback, useRef, useState, type CSSProperties } from 'react'
import type { Api } from '../api'
import { LoadError, Segmented, SkeletonRows, type Choice } from '../controls'
import { breakable, formatCount } from '../format'
import { Icon } from '../Icon'
import { Menu, type MenuItem, type MenuPoint } from '../Menu'
import type { DeckView } from '../storage'
import { buildTree, isFolder, pathTo, subtree, type DeckNode, type DeckTree } from '../tree'
import type { HomeData } from '../types'
import { track } from '../usage'
import { errorMessage, useLoad } from '../useLoad'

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

// Each level of the tree sits this much further in.
const INDENT = 24

// A message names up to this many lessons, then counts the rest.
const MAX_NAMES = 5
// A tree this long splits into two columns where the window is wide enough.
const MIN_ROWS_TO_SPLIT = 8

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

/** Where a menu opens for a right-click, or under the row when the keyboard asked for it. */
function menuPoint(event: { clientX: number; clientY: number }, row: HTMLElement): MenuPoint {
  if (event.clientX !== 0 || event.clientY !== 0) return { x: event.clientX, y: event.clientY }
  const box = row.getBoundingClientRect()
  return { x: box.left + 40, y: box.bottom - 6 }
}

/** One folder's part of the tiles view: its row as a heading, then its lessons as tiles. */
export interface TileSection<R> {
  /** The folder row, or null for lessons that come after a deeper folder's tiles. */
  head: R | null
  tiles: R[]
  /** How deep the tiles sit in the tree. */
  depth: number
}

/**
 * The tree's rows for the tiles view, in the same order as the list: each
 * folder row starts a section, and the rows after it at one depth are its tiles.
 */
export function tileSections<R extends { kind: string; depth: number }>(
  rows: readonly R[],
): TileSection<R>[] {
  const sections: TileSection<R>[] = []
  for (const row of rows) {
    const last = sections.at(-1)
    if (row.kind === 'folder') sections.push({ head: row, tiles: [], depth: row.depth + 1 })
    else if (last !== undefined && last.depth === row.depth) last.tiles.push(row)
    else sections.push({ head: null, tiles: [row], depth: row.depth })
  }
  return sections
}

const stateOf = (lessons: readonly DeckNode[]): State => {
  const on = lessons.filter(isOn).length
  return on === 0 ? 'off' : on === lessons.length ? 'on' : 'mixed'
}

/** The Decks tab's one job: turn on the lessons to study today, then start. */
export function DecksTab({
  api,
  view: initialView = 'list',
  onViewChange,
  onSeeCards,
  onAddCard,
}: {
  api: Api
  /** List or tiles, as the student last left it. */
  view?: DeckView
  onViewChange?: (view: DeckView) => void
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
  const { home } = loaded.state.data
  const saved = loaded.state.data.tree
  const tree = withOverlay(saved, overlay)

  if (tree.roots.length === 0) {
    return (
      <>
        <h1 className="ls-h1">Decks</h1>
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
  const rowProps = (row: Row) => ({
    row,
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
                  onClick={() => run(() => api.study(target.id))}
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
                    {...rowProps(row)}
                    columnStart={index === split}
                    onFold={() => fold(row)}
                  />
                ))}
              </ul>
            </>
          ) : (
            <div className="ls-tiles-view" role="group" aria-label="Decks and lessons">
              {tileSections(rows).map((section) => {
                const first = section.head ?? section.tiles[0]
                if (first === undefined) return null
                const parent =
                  section.head === null ? pathTo(tree, first.node.id).at(-2) : undefined
                return (
                  <div
                    key={`${first.kind}:${first.node.id}`}
                    className="ls-tile-section"
                    style={{ '--depth': section.depth } as CSSProperties}
                  >
                    {section.head !== null && (
                      <ul className="ls-tree ls-tile-heading">
                        <TreeRow
                          {...rowProps(section.head)}
                          columnStart={false}
                          onFold={() => section.head !== null && fold(section.head)}
                        />
                      </ul>
                    )}
                    {parent !== undefined && section.depth > 0 && (
                      <p className="ls-tile-more">More in {titleOf(parent)}</p>
                    )}
                    {section.tiles.length > 0 && (
                      <ul
                        className="ls-tiles"
                        aria-label={`Lessons in ${titleOf((section.head ?? first).node)}`}
                      >
                        {section.tiles.map((row) => (
                          <Tile key={`${row.kind}:${row.node.id}`} {...rowProps(row)} />
                        ))}
                      </ul>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {rows.length === 0 && (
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
  const cell = (label: string, value: number) => (
    // A zero is drawn quieter, so the counts that need doing stand out down the column.
    <span className={`ls-tree-num ls-num${value === 0 ? ' ls-zero' : ''}`}>
      <span className="ls-tree-lab">{label} </span>
      {formatCount(value)}
    </span>
  )
  return (
    <span className="ls-tree-nums">
      {cell('New', node.new)}
      {cell('Learning', node.learning)}
      {cell('Due', node.review)}
    </span>
  )
}

function TreeRow({
  row,
  columnStart,
  onToggle,
  onMenu,
  onFold,
  onStudy,
  onSeeCards,
}: {
  row: Row
  /** The first row of the second column, on a screen wide enough for two. */
  columnStart: boolean
  onToggle: () => void
  onMenu: (at: MenuPoint, opener: HTMLElement) => void
  onFold: () => void
  onStudy: () => void
  onSeeCards: () => void
}) {
  const { node, kind } = row
  const loose = kind === 'loose'
  // The word describes every lesson in the row, listed or not; a click changes the listed ones.
  const state = stateOf(row.lessons)
  const word = stateWord(row)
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
      className={`ls-tree-row${kind === 'folder' ? ' ls-tree-folder' : ''}${state === 'off' && kind !== 'plain' ? ' ls-off' : ''}${columnStart ? ' ls-tree-colbreak' : ''}`}
      style={{ paddingLeft: 4 + row.depth * INDENT }}
      data-depth={Math.min(row.depth, 3)}
      onContextMenu={(event) => {
        if (kind === 'plain') return
        event.preventDefault()
        const element = event.currentTarget
        onMenu(
          menuPoint(event, element),
          element.querySelector<HTMLElement>('.ls-tree-switch') ?? element,
        )
      }}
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

/** "64 of 67 on" for a folder partly on; On or Off otherwise. */
function stateWord(row: Row): string {
  const state = stateOf(row.lessons)
  const on = row.lessons.filter(isOn).length
  return state === 'on' ? 'On' : state === 'off' ? 'Off' : `${on} of ${row.lessons.length} on`
}

/**
 * One lesson as a tile: its number and name, what it holds today, and its
 * switch. The whole tile is the switch, as a row is in the list; Study and
 * Cards sit in its bottom corner.
 */
function Tile({
  row,
  onToggle,
  onMenu,
  onStudy,
  onSeeCards,
}: {
  row: Row
  onToggle: () => void
  onMenu: (at: MenuPoint, opener: HTMLElement) => void
  onStudy: () => void
  onSeeCards: () => void
}) {
  const { node, kind } = row
  const loose = kind === 'loose'
  const state = stateOf(row.lessons)
  const order = orderOf(node)
  const name = loose ? `Cards in ${titleOf(node)} itself` : titleOf(node)
  // The words come first, as they do beside a folder's counts in the heading above.
  const count = (word: string, value: number) => (
    <span className={`ls-tile-num${value === 0 ? ' ls-zero' : ''}`}>
      {word} <span className="ls-num">{formatCount(value)}</span>
    </span>
  )
  const body = (
    <>
      <span className="ls-tile-top">
        <Icon name="list" />
        {order !== null && <span className="ls-num ls-order">{order}</span>}
        {node.label.code !== null && <span className="ls-tag">{node.label.code}</span>}
      </span>
      <span className="ls-tile-name">
        {loose ? 'Not in a subdeck' : breakable(node.label.short ?? titleOf(node))}
      </span>
      {!loose && node.label.short !== null && (
        <span className="ls-tile-sub">{breakable(titleOf(node))}</span>
      )}
      {!loose && (
        <span className="ls-tile-nums">
          {count('New', node.new)}
          {count('Learning', node.learning)}
          {count('Due', node.review)}
        </span>
      )}
    </>
  )
  return (
    <li
      className={`ls-tile${state === 'off' && kind !== 'plain' ? ' ls-off' : ''}`}
      onContextMenu={(event) => {
        if (kind === 'plain') return
        event.preventDefault()
        const element = event.currentTarget
        onMenu(
          menuPoint(event, element),
          element.querySelector<HTMLElement>('.ls-tile-switch') ?? element,
        )
      }}
    >
      {kind === 'plain' ? (
        <span className="ls-tile-switch ls-tile-plain">
          {body}
          <span className="ls-tile-state">
            {node.filtered ? <span className="ls-chip">Filtered</span> : 'No cards'}
          </span>
        </span>
      ) : (
        <button
          type="button"
          className="ls-tile-switch"
          role="switch"
          aria-checked={state === 'on'}
          aria-label={name}
          aria-describedby={`ls-tree-word-${kind}-${node.id}`}
          onClick={onToggle}
        >
          {body}
          <span className="ls-tile-state" data-state={state}>
            <span id={`ls-tree-word-${kind}-${node.id}`}>{stateWord(row)}</span>
            <span className="ls-switch-track" aria-hidden="true">
              <span className="ls-switch-thumb" />
            </span>
          </span>
        </button>
      )}
      {!loose && (
        <span className="ls-tile-actions">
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
