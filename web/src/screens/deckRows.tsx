/**
 * What a row of the Decks tab is, and how one is drawn: shared by the list
 * (DecksTab) and the tiles (DeckTiles), so both say the same thing the same way.
 */

import { breakable, formatCount } from '../format'
import { Icon } from '../Icon'
import type { MenuPoint } from '../Menu'
import { subtree, type DeckNode } from '../tree'

// Each level of the tree sits this much further in.
export const INDENT = 24

export const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)
export const lessonsWord = (count: number) => `${count} ${plural(count, 'lesson', 'lessons')}`

/** What a deck is called in a row. */
export const titleOf = (node: DeckNode): string => node.label.title

/** Lesson numbers read as a file index: 1 becomes "01". */
export const orderOf = (node: DeckNode): string | null =>
  node.label.order === null ? null : String(node.label.order).padStart(2, '0')

/** A lesson is a deck that holds cards of its own; it is on while any can be studied. */
export const lessonsIn = (node: DeckNode): DeckNode[] =>
  subtree(node).filter((each) => !each.filtered && each.ownCards > 0)
export const isOn = (lesson: DeckNode): boolean => lesson.ownActive > 0

export type State = 'on' | 'off' | 'mixed'

export interface Row {
  node: DeckNode
  depth: number
  /** A folder, a lesson, a folder's own cards, or a deck with no switch. */
  kind: 'folder' | 'lesson' | 'loose' | 'plain'
  open: boolean
  /** Every lesson the row stands for, and the ones the filters leave listed. */
  lessons: DeckNode[]
  listed: DeckNode[]
}

export const stateOf = (lessons: readonly DeckNode[]): State => {
  const on = lessons.filter(isOn).length
  return on === 0 ? 'off' : on === lessons.length ? 'on' : 'mixed'
}

/** Where a menu opens for a right-click, or under the row when the keyboard asked for it. */
export function menuPoint(
  event: { clientX: number; clientY: number },
  row: HTMLElement,
): MenuPoint {
  if (event.clientX !== 0 || event.clientY !== 0) return { x: event.clientX, y: event.clientY }
  const box = row.getBoundingClientRect()
  return { x: box.left + 40, y: box.bottom - 6 }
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

export function TreeRow({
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
  /** Folds the folder away; a folder shown as the heading of its own tiles has no fold. */
  onFold?: (() => void) | undefined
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
      {kind === 'folder' && onFold !== undefined ? (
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
export function stateWord(row: Row): string {
  const state = stateOf(row.lessons)
  const on = row.lessons.filter(isOn).length
  return state === 'on' ? 'On' : state === 'off' ? 'Off' : `${on} of ${row.lessons.length} on`
}
