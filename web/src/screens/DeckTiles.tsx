/**
 * The Decks tab as Finder's icon view: one folder at a time, its decks and
 * lessons as tiles. A click selects a tile and a double-click opens it (a
 * folder goes in, a lesson shows its cards); Back, Forward and the path above
 * the tiles get you around, and Finder's keys work. Each tile keeps its own
 * switch, so turning a lesson on or off is still one press.
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { breakable, formatCount } from '../format'
import { Icon } from '../Icon'
import { useMedia } from '../layout'
import type { MenuPoint } from '../Menu'
import { isFolder, pathTo, type DeckNode, type DeckTree } from '../tree'
import { track } from '../usage'
import {
  lessonsIn,
  lessonsWord,
  menuPoint,
  orderOf,
  stateOf,
  stateWord,
  titleOf,
  TreeRow,
  type Row,
} from './deckRows'

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent || '')
const MOD = MAC ? '⌘' : 'Ctrl+'
// Back and Forward remember this many folders.
const MAX_HISTORY = 50

/** The keys that work on a selected tile: Finder's, and Space for the switch. */
export const TILE_SHORTCUTS: readonly { keys: string; does: string }[] = [
  { keys: '← → ↑ ↓', does: 'Move between tiles' },
  { keys: `${MOD}↓ or Enter`, does: 'Open a folder; on a lesson, see its cards' },
  { keys: `${MOD}↑`, does: 'Go up to the folder above' },
  { keys: `${MOD}[ ${MOD}]`, does: 'Back, forward' },
  { keys: 'Space', does: 'Turn on or off' },
]

/** Where the tiles view is, and the folders Back and Forward return to. */
export interface FolderNav {
  /** The open folder's deck id, or null for every deck. */
  place: number | null
  canBack: boolean
  canForward: boolean
  go: (id: number | null) => void
  goBack: () => void
  goForward: () => void
}

export function useFolderNav(
  initial: number | null,
  onChange?: (id: number | null) => void,
): FolderNav {
  const [nav, setNav] = useState<{
    place: number | null
    back: (number | null)[]
    forward: (number | null)[]
  }>({ place: initial, back: [], forward: [] })
  const move = (next: typeof nav) => {
    setNav(next)
    if (next.place !== nav.place) onChange?.(next.place)
  }
  return {
    place: nav.place,
    canBack: nav.back.length > 0,
    canForward: nav.forward.length > 0,
    go: (id) => {
      if (id === nav.place) return
      move({ place: id, back: [...nav.back, nav.place].slice(-MAX_HISTORY), forward: [] })
    },
    goBack: () => {
      if (nav.back.length === 0) return
      move({
        place: nav.back.at(-1) ?? null,
        back: nav.back.slice(0, -1),
        forward: [nav.place, ...nav.forward].slice(0, MAX_HISTORY),
      })
    },
    goForward: () => {
      if (nav.forward.length === 0) return
      move({
        place: nav.forward[0] ?? null,
        back: [...nav.back, nav.place].slice(-MAX_HISTORY),
        forward: nav.forward.slice(1),
      })
    },
  }
}

const keyOf = (row: Row): string => `${row.kind}:${row.node.id}`

/**
 * What the tiles show: the open folder's decks in the tree's order, its own
 * cards first if it has any; or, while searching, every lesson whose name
 * matches, from every deck, the way Finder searches.
 */
export function tileRows(
  tree: DeckTree,
  place: DeckNode | undefined,
  matches: (lesson: DeckNode) => boolean,
  filtering: boolean,
  searching: boolean,
): Row[] {
  const row = (node: DeckNode, kind: Row['kind'], lessons: DeckNode[], listed: DeckNode[]) => ({
    node,
    depth: 0,
    kind,
    open: false,
    lessons,
    listed,
  })
  if (searching) {
    // A folder that holds cards of its own is found as those cards, so its switch leaves the rest alone.
    return tree.roots
      .flatMap(lessonsIn)
      .filter(matches)
      .map((lesson) => row(lesson, isFolder(lesson) ? 'loose' : 'lesson', [lesson], [lesson]))
  }
  const rows: Row[] = []
  if (place !== undefined && place.ownCards > 0 && matches(place)) {
    rows.push(row(place, 'loose', [place], [place]))
  }
  for (const node of place === undefined ? tree.roots : place.children) {
    const lessons = lessonsIn(node)
    const listed = lessons.filter(matches)
    if (lessons.length === 0) {
      if (!filtering) rows.push(row(node, 'plain', lessons, listed))
    } else if (listed.length > 0) {
      rows.push(row(node, isFolder(node) ? 'folder' : 'lesson', lessons, listed))
    }
  }
  return rows
}

export interface RowActions {
  onToggle: () => void
  onMenu: (at: MenuPoint, opener: HTMLElement) => void
  onStudy: () => void
  onSeeCards: () => void
}

export function DeckTiles({
  tree,
  nav,
  here,
  rows,
  search,
  filtering,
  actions,
}: {
  tree: DeckTree
  nav: FolderNav
  /** The open folder, or undefined at the top. */
  here: DeckNode | undefined
  rows: readonly Row[]
  /** The search text, or '' when not searching. */
  search: string
  filtering: boolean
  actions: (row: Row) => RowActions
}) {
  // On a touch screen one tap opens, as in the Files app; with a mouse a click selects.
  const touch = useMedia('(pointer: coarse)')
  const [selected, setSelected] = useState<string | null>(null)
  const grid = useRef<HTMLUListElement | null>(null)
  // Set when the keyboard (or a double-click) moved to another folder, so focus follows.
  const wantFocus = useRef(false)
  const previous = useRef(nav.place)

  // Going up or back, the folder just left is selected, as in Finder; opening a
  // folder from the keyboard selects its first tile, so the arrows carry on from there.
  useEffect(() => {
    const came = previous.current
    previous.current = nav.place
    if (came === nav.place) return
    const left = came === null ? undefined : tree.byId.get(came)
    const first = rows[0]
    setSelected(
      left !== undefined && left.parentId === nav.place
        ? `folder:${left.id}`
        : wantFocus.current && first !== undefined
          ? keyOf(first)
          : null,
    )
  }, [nav.place, tree, rows])

  useEffect(() => {
    if (!wantFocus.current || grid.current === null) return
    const target =
      grid.current.querySelector<HTMLElement>('.ls-tile[data-selected="true"] .ls-tile-open') ??
      grid.current.querySelector<HTMLElement>('.ls-tile-open')
    if (target === null) return
    wantFocus.current = false
    target.focus()
  })

  const open = (row: Row) => {
    if (row.kind === 'folder') {
      track('tiles-open')
      nav.go(row.node.id)
    } else {
      actions(row).onSeeCards()
    }
  }

  const columns = (): number => {
    if (grid.current === null) return 1
    const count = getComputedStyle(grid.current).gridTemplateColumns.split(' ').filter(Boolean)
    return Math.max(1, count.length)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const mod = event.metaKey || event.ctrlKey
    const travel = (action: () => void) => {
      event.preventDefault()
      wantFocus.current = true
      action()
    }
    if (mod && event.key === '[') return travel(nav.goBack)
    if (mod && event.key === ']') return travel(nav.goForward)
    if (mod && event.key === 'ArrowUp') {
      if (here !== undefined) travel(() => nav.go(here.parentId))
      return
    }
    // The rest act on the tile that has focus; a focused switch or button keeps its own keys.
    if (!(event.target instanceof HTMLElement) || !event.target.matches('.ls-tile-open')) return
    const index = rows.findIndex((row) => keyOf(row) === selected)
    const current = rows[index]
    if ((mod && event.key === 'ArrowDown') || (!mod && event.key === 'Enter')) {
      if (current !== undefined) travel(() => open(current))
      return
    }
    if (event.key === ' ') {
      event.preventDefault()
      if (current !== undefined && current.kind !== 'plain') actions(current).onToggle()
      return
    }
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns(),
      ArrowDown: columns(),
    }
    const step = mod ? undefined : steps[event.key]
    if (step === undefined) return
    event.preventDefault()
    const next = index === -1 ? 0 : Math.min(rows.length - 1, Math.max(0, index + step))
    const row = rows[next]
    if (row === undefined) return
    setSelected(keyOf(row))
    grid.current?.querySelectorAll<HTMLElement>('.ls-tile-open')[next]?.focus()
  }

  const path = here === undefined ? [] : pathTo(tree, here.id)
  const hereRow: Row | null =
    here === undefined || search !== ''
      ? null
      : {
          node: here,
          depth: 0,
          kind: 'folder',
          open: true,
          lessons: lessonsIn(here),
          listed: rows.flatMap((row) => row.listed),
        }
  const tabStop = rows.some((row) => keyOf(row) === selected) ? selected : rows[0] && keyOf(rows[0])

  return (
    <div
      className="ls-tiles-view"
      role="group"
      aria-label="Decks and lessons"
      onKeyDown={onKeyDown}
    >
      <nav className="ls-tiles-nav" aria-label="Folders">
        <button
          type="button"
          className="ls-btn ls-btn-ghost ls-tiles-step"
          aria-label="Go back"
          disabled={!nav.canBack}
          onClick={nav.goBack}
        >
          <Icon name="back" />
        </button>
        <button
          type="button"
          className="ls-btn ls-btn-ghost ls-tiles-step"
          aria-label="Go forward"
          disabled={!nav.canForward}
          onClick={nav.goForward}
        >
          <Icon name="forward" />
        </button>
        {search !== '' ? (
          <p className="ls-tiles-where">Lessons matching “{search}” in every deck</p>
        ) : (
          <ol className="ls-tiles-path">
            <li>
              <button
                type="button"
                className="ls-crumb"
                aria-current={here === undefined ? 'page' : undefined}
                onClick={() => nav.go(null)}
              >
                All decks
              </button>
            </li>
            {path.map((node, index) => (
              <li key={node.id}>
                <Icon name="chevron" />
                <button
                  type="button"
                  className="ls-crumb"
                  aria-current={index === path.length - 1 ? 'page' : undefined}
                  onClick={() => nav.go(node.id)}
                >
                  {titleOf(node)}
                </button>
              </li>
            ))}
          </ol>
        )}
      </nav>

      {hereRow !== null && (
        <ul className="ls-tree ls-tile-heading" aria-label="This folder">
          <TreeRow row={hereRow} columnStart={false} {...actions(hereRow)} />
        </ul>
      )}

      <p className="ls-visually-hidden" id="ls-tile-hint">
        Double-click or press Enter to open.
      </p>
      {rows.length === 0 ? (
        <p className="ls-tree-note">
          {filtering
            ? 'Nothing here matches. Clear the search or set Show to All.'
            : 'This folder is empty.'}
        </p>
      ) : (
        <ul
          ref={grid}
          className="ls-tiles"
          aria-label={
            search !== ''
              ? 'Lessons found'
              : `In ${here === undefined ? 'all decks' : titleOf(here)}`
          }
          onClick={(event) => {
            // A click on the space between tiles clears the selection, as in Finder.
            if (event.target === event.currentTarget) setSelected(null)
          }}
        >
          {rows.map((row) => {
            const key = keyOf(row)
            const parents = pathTo(tree, row.node.id).slice(
              0,
              row.kind === 'loose' ? undefined : -1,
            )
            return (
              <Tile
                key={key}
                row={row}
                where={search === '' ? null : parents.map(titleOf).join(' › ')}
                selected={key === selected}
                tabbable={key === tabStop}
                onSelect={() => setSelected(key)}
                onOpen={() => {
                  setSelected(key)
                  if (!touch) wantFocus.current = true
                  open(row)
                }}
                touch={touch}
                {...actions(row)}
              />
            )
          })}
        </ul>
      )}
    </div>
  )
}

/**
 * One deck as a tile: a folder or a lesson, its name, what it holds today,
 * Study and Cards, and its switch. The tile itself selects and opens; the
 * switch is its own control, as Finder keeps a file's tag apart from the file.
 */
function Tile({
  row,
  where,
  selected,
  tabbable,
  touch,
  onSelect,
  onOpen,
  onToggle,
  onMenu,
  onStudy,
  onSeeCards,
}: {
  row: Row
  /** The folders a search result sits in, or null outside a search. */
  where: string | null
  selected: boolean
  tabbable: boolean
  touch: boolean
  onSelect: () => void
  onOpen: () => void
} & RowActions) {
  const { node, kind } = row
  const folder = kind === 'folder'
  const loose = kind === 'loose'
  const state = stateOf(row.lessons)
  const order = loose ? null : orderOf(node)
  const name = loose ? `Cards in ${titleOf(node)} itself` : titleOf(node)
  const shown = loose
    ? where === null
      ? 'Not in a subdeck'
      : name
    : breakable(node.label.short ?? titleOf(node))
  const partly = row.listed.length < row.lessons.length
  const meta = folder
    ? partly
      ? `${row.listed.length} of ${row.lessons.length} lessons listed`
      : lessonsWord(row.lessons.length)
    : null
  const wordId = `ls-tile-word-${kind}-${node.id}`
  const count = (word: string, value: number) => (
    <span className={`ls-tile-num${value === 0 ? ' ls-zero' : ''}`}>
      {word} <span className="ls-num">{formatCount(value)}</span>
    </span>
  )
  return (
    <li
      className={`ls-tile${folder ? ' ls-tile-folder' : ''}${state === 'off' && kind !== 'plain' ? ' ls-off' : ''}`}
      data-selected={selected}
      onContextMenu={(event) => {
        if (kind === 'plain') return
        event.preventDefault()
        onSelect()
        const element = event.currentTarget
        onMenu(
          menuPoint(event, element),
          element.querySelector<HTMLElement>('.ls-tile-open') ?? element,
        )
      }}
    >
      <button
        type="button"
        className="ls-tile-open"
        tabIndex={tabbable ? 0 : -1}
        aria-label={name}
        aria-describedby={kind === 'plain' ? 'ls-tile-hint' : `${wordId} ls-tile-hint`}
        onFocus={onSelect}
        onClick={touch ? onOpen : onSelect}
        onDoubleClick={touch ? undefined : onOpen}
      >
        <span className="ls-tile-top">
          <Icon name={folder ? 'folder' : 'list'} />
          {order !== null && <span className="ls-num ls-order">{order}</span>}
          {!loose && node.label.code !== null && <span className="ls-tag">{node.label.code}</span>}
        </span>
        <span className="ls-tile-name">{shown}</span>
        {where !== null && where !== '' ? (
          <span className="ls-tile-sub">{where}</span>
        ) : (
          !loose &&
          node.label.short !== null && (
            <span className="ls-tile-sub">{breakable(titleOf(node))}</span>
          )
        )}
        {meta !== null && <span className="ls-tile-meta">{meta}</span>}
        {!loose && kind !== 'plain' && (
          <span className="ls-tile-nums">
            {count('New', node.new)}
            {count('Learning', node.learning)}
            {count('Due', node.review)}
          </span>
        )}
      </button>
      <span className="ls-tile-foot">
        {!loose && (
          <span className="ls-tile-actions">
            {node.due > 0 && (
              <button
                type="button"
                className="ls-btn ls-btn-ghost ls-btn-small"
                tabIndex={selected ? 0 : -1}
                aria-label={`Study ${titleOf(node)}`}
                onClick={onStudy}
              >
                Study
              </button>
            )}
            <button
              type="button"
              className="ls-btn ls-btn-ghost ls-btn-small"
              tabIndex={selected ? 0 : -1}
              aria-label={`See cards in ${titleOf(node)}`}
              onClick={onSeeCards}
            >
              Cards
            </button>
          </span>
        )}
        {kind === 'plain' ? (
          <span className="ls-tile-state">
            {node.filtered ? <span className="ls-chip">Filtered</span> : 'No cards'}
          </span>
        ) : (
          <button
            type="button"
            className="ls-tile-toggle"
            role={folder ? 'checkbox' : 'switch'}
            aria-checked={state === 'mixed' ? 'mixed' : state === 'on'}
            aria-label={name}
            data-state={state}
            tabIndex={selected ? 0 : -1}
            onClick={onToggle}
          >
            <span id={wordId}>{stateWord(row)}</span>
            <span className="ls-switch-track" aria-hidden="true">
              <span className="ls-switch-thumb" />
            </span>
          </button>
        )}
      </span>
    </li>
  )
}
