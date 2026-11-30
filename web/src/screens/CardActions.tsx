import { useId, useRef, useState, type FormEvent } from 'react'
import type { Api, CardFilter } from '../api'
import { LoadError, Message, SkeletonRows } from '../controls'
import { DeckPicker } from '../DeckPicker'
import { Dialog } from '../Dialog'
import { formatCount, tagPath } from '../format'
import { Icon } from '../Icon'
import { deckPath } from '../labels'
import type { CardGroup } from '../types'
import { errorMessage, useLoad } from '../useLoad'
import { groupTitle } from './GroupRow'

// What Python takes in one change (tags.py, actions.py).
export const MAX_TAG_NOTES = 5000
export const MAX_MOVE_CARDS = 5000
export const MAX_DELETE_NOTES = 1000
const MAX_TITLE_CHARS = 60

/** What a change did, in words, and the name to undo it by (null when it can't be undone). */
export interface Outcome {
  text: string
  undo: string | null
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)
const counted = (value: number, one: string, many: string) =>
  `${formatCount(value)} ${plural(value, one, many)}`

export const noteIdsOf = (rows: readonly CardGroup[]): number[] =>
  rows.flatMap((row) => row.noteIds)
export const cardIdsOf = (rows: readonly CardGroup[]): number[] =>
  rows.flatMap((row) => row.cardIds)

/** The rows a menu or dialog acts on, named: one row's title, or "3 selected". */
export function rowsLabel(rows: readonly CardGroup[]): string {
  const [only] = rows
  if (rows.length !== 1 || only === undefined) return `${rows.length} selected`
  const title = groupTitle(only)
  return title.length > MAX_TITLE_CHARS ? `${title.slice(0, MAX_TITLE_CHARS - 1)}…` : title
}

/** A row's words, for pasting somewhere else: the question, then the answer. */
export const rowText = (row: CardGroup): string =>
  [row.question, row.answer].filter((part) => part !== '').join('\n')

/** Put text on the clipboard. Anki's window may refuse the modern way, so the old way backs it. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    // Fall through: no clipboard permission in this window.
  }
  const holder = document.createElement('textarea')
  holder.value = text
  holder.setAttribute('readonly', '')
  holder.style.position = 'fixed'
  holder.style.opacity = '0'
  document.body.append(holder)
  holder.select()
  try {
    if (!document.execCommand('copy')) throw new Error('The text could not be copied.')
  } finally {
    holder.remove()
  }
}

/** The keys that work on a focused row, in the order the menu lists what they do. */
export const SHORTCUTS: readonly { keys: string; does: string }[] = [
  { keys: '↑ ↓ or K J', does: 'Move between cards' },
  { keys: 'Enter', does: 'Open or close a card' },
  { keys: 'X', does: 'Select; Shift-click selects a range' },
  { keys: 'S', does: 'Turn on or off' },
  { keys: 'T', does: 'Tags' },
  { keys: 'M', does: 'Move to a deck' },
  { keys: 'E', does: 'Edit in Anki' },
  { keys: 'Delete', does: 'Delete' },
  { keys: '.', does: 'Open the menu (or right-click)' },
  { keys: '/', does: 'Search' },
  { keys: '?', does: 'Show these keys' },
  { keys: 'Esc', does: 'Clear the selection' },
]

/** Keys and what they do, as a two-column list; the Cards tab's unless told otherwise. */
export function ShortcutList({
  keys = SHORTCUTS,
}: {
  keys?: readonly { keys: string; does: string }[]
}) {
  return (
    <dl className="ls-shortcut-list">
      {keys.map((each) => (
        <div key={each.keys}>
          <dt>
            <kbd>{each.keys}</kbd>
          </dt>
          <dd>{each.does}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Add tags to the rows, or take off the ones they have. Stays open for several changes. */
export function TagsDialog({
  api,
  rows,
  recent,
  onTagUsed,
  onDone,
}: {
  api: Api
  rows: readonly CardGroup[]
  /** Tags added lately, offered as one click. */
  recent: readonly string[]
  onTagUsed: (tag: string) => void
  /** Called on close with the last change made, or null when nothing changed. */
  onDone: (outcome: Outcome | null) => void
}) {
  const noteIds = noteIdsOf(rows)
  const tooMany = noteIds.length > MAX_TAG_NOTES
  const [version, setVersion] = useState(0)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const last = useRef<Outcome | null>(null)
  const inputId = useId()
  const found = useLoad(
    () => (tooMany ? Promise.resolve(null) : api.noteTags(noteIds)),
    `noteTags:${version}`,
  )

  const edit = (add: string[], remove: string[]) => {
    setBusy(true)
    setError(null)
    api
      .editTags(noteIds, add, remove)
      .then((reply) => {
        const [name] = add.length > 0 ? add : remove
        const notes = counted(noteIds.length, 'note', 'notes')
        last.current = {
          text:
            add.length > 0
              ? `Tagged ${notes} "${tagPath(name ?? '')}".`
              : `Removed "${tagPath(name ?? '')}" from ${notes}.`,
          undo: reply.undo,
        }
        add.forEach(onTagUsed)
        setVersion((current) => current + 1)
      })
      .catch((failure: unknown) => setError(errorMessage(failure)))
      .finally(() => setBusy(false))
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const name = draft.trim()
    if (name === '') return
    edit([name], [])
    setDraft('')
  }

  const data = found.state.status === 'ready' ? found.state.data : null
  const onNotes = data?.notes ?? noteIds.length
  const have = new Set((data?.tags ?? []).map((tag) => tag.name.toLowerCase()))
  const offered = recent.filter((tag) => !have.has(tag.toLowerCase().replace(/\s+/g, '_')))
  return (
    <Dialog title={`Tags: ${rowsLabel(rows)}`} onClose={() => onDone(last.current)}>
      {tooMany && (
        <Message tone="error">
          Tag up to {formatCount(MAX_TAG_NOTES)} notes at a time. Select fewer cards.
        </Message>
      )}
      {found.state.status === 'loading' && <SkeletonRows rows={2} label="Reading tags" />}
      {found.state.status === 'error' && (
        <LoadError message={found.state.message} onRetry={found.reload} />
      )}
      {data !== null &&
        (data.tags.length === 0 ? (
          <p className="ls-hint">No tags on {onNotes === 1 ? 'this note' : 'these notes'} yet.</p>
        ) : (
          <ul className="ls-dialog-tags" aria-label="Tags on these cards">
            {data.tags.map((tag) => {
              const name = tagPath(tag.name)
              const onAll = tag.notes >= onNotes
              return (
                <li key={tag.name}>
                  <span className="ls-dialog-tag-name">{name}</span>
                  {onNotes > 1 && (
                    <span className="ls-row-meta">
                      {onAll ? 'on all' : `on ${formatCount(tag.notes)} of ${formatCount(onNotes)}`}
                    </span>
                  )}
                  {!onAll && (
                    <button
                      type="button"
                      className="ls-btn ls-btn-ghost ls-btn-small"
                      disabled={busy}
                      aria-label={`Add ${name} to all`}
                      onClick={() => edit([tag.name], [])}
                    >
                      Add to all
                    </button>
                  )}
                  <button
                    type="button"
                    className="ls-btn ls-btn-ghost ls-btn-small"
                    disabled={busy}
                    aria-label={`Remove tag ${name}`}
                    onClick={() => edit([], [tag.name])}
                  >
                    Remove
                  </button>
                </li>
              )
            })}
          </ul>
        ))}
      {!tooMany && (
        <>
          <form className="ls-tag-form" onSubmit={submit}>
            <label className="ls-label" htmlFor={inputId}>
              Add a tag
            </label>
            <input
              id={inputId}
              className="ls-input"
              placeholder="e.g. High yield"
              value={draft}
              maxLength={100}
              data-autofocus
              onChange={(event) => setDraft(event.target.value)}
            />
            <button
              type="submit"
              className="ls-btn ls-btn-secondary ls-btn-small"
              disabled={busy || draft.trim() === ''}
            >
              Add tag
            </button>
          </form>
          {offered.length > 0 && (
            <div className="ls-actions" role="group" aria-label="Tags used lately">
              {offered.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="ls-btn ls-btn-ghost ls-btn-small"
                  disabled={busy}
                  onClick={() => edit([tag], [])}
                >
                  <Icon name="add" />
                  {tag}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {error !== null && <Message tone="error">{error}</Message>}
      <div className="ls-dialog-actions">
        <button
          type="button"
          className="ls-btn ls-btn-primary"
          onClick={() => onDone(last.current)}
        >
          Done
        </button>
      </div>
    </Dialog>
  )
}

/** Choose a deck and move the rows' cards to it. */
export function MoveDialog({
  api,
  rows,
  onDone,
}: {
  api: Api
  rows: readonly CardGroup[]
  onDone: (outcome: Outcome | null) => void
}) {
  const cardIds = cardIdsOf(rows)
  const tooMany = cardIds.length > MAX_MOVE_CARDS
  const decks = useLoad(() => api.decks(), 'move-decks')
  const [deckId, setDeckId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cards = counted(cardIds.length, 'card', 'cards')

  const move = () => {
    if (deckId === null) return
    setBusy(true)
    setError(null)
    api
      .moveCards(cardIds, deckId)
      .then((reply) =>
        onDone({
          text: `Moved ${counted(reply.moved, 'card', 'cards')} to ${deckPath(reply.deckName)}.`,
          undo: reply.moved > 0 ? reply.undo : null,
        }),
      )
      .catch((failure: unknown) => {
        setError(errorMessage(failure))
        setBusy(false)
      })
  }

  return (
    <Dialog title={`Move: ${rowsLabel(rows)}`} onClose={() => onDone(null)}>
      {tooMany && (
        <Message tone="error">
          Move up to {formatCount(MAX_MOVE_CARDS)} cards at a time. Select fewer cards.
        </Message>
      )}
      {decks.state.status === 'loading' && <SkeletonRows rows={1} label="Loading decks" />}
      {decks.state.status === 'error' && (
        <LoadError message={decks.state.message} onRetry={decks.reload} />
      )}
      {decks.state.status === 'ready' && !tooMany && (
        <DeckPicker
          label="Move to"
          decks={decks.state.data.decks}
          value={deckId}
          onChange={setDeckId}
        />
      )}
      {error !== null && <Message tone="error">{error}</Message>}
      <div className="ls-dialog-actions">
        <button type="button" className="ls-btn ls-btn-ghost" onClick={() => onDone(null)}>
          Cancel
        </button>
        <button
          type="button"
          className="ls-btn ls-btn-primary"
          disabled={busy || deckId === null || tooMany}
          onClick={move}
        >
          Move {cards}
        </button>
      </div>
    </Dialog>
  )
}

/** Say exactly what would go, and delete only on a second, deliberate press. */
export function DeleteDialog({
  api,
  rows,
  onDone,
}: {
  api: Api
  rows: readonly CardGroup[]
  onDone: (outcome: Outcome | null) => void
}) {
  const noteIds = noteIdsOf(rows)
  const listed = cardIdsOf(rows).length
  const tooMany = noteIds.length > MAX_DELETE_NOTES
  const counts = useLoad(
    () => (tooMany ? Promise.resolve(null) : api.noteCounts(noteIds)),
    'delete-counts',
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const data = counts.state.status === 'ready' ? counts.state.data : null

  const remove = () => {
    setBusy(true)
    setError(null)
    api
      .deleteNotes(noteIds)
      .then((reply) =>
        onDone({
          text: `Deleted ${counted(reply.notes, 'note', 'notes')} (${counted(reply.cards, 'card', 'cards')}).`,
          undo: reply.undo,
        }),
      )
      .catch((failure: unknown) => {
        setError(errorMessage(failure))
        setBusy(false)
      })
  }

  return (
    <Dialog title={`Delete: ${rowsLabel(rows)}`} onClose={() => onDone(null)}>
      {tooMany && (
        <Message tone="error">
          Delete up to {formatCount(MAX_DELETE_NOTES)} notes at a time. Select fewer cards.
        </Message>
      )}
      {counts.state.status === 'loading' && <SkeletonRows rows={1} label="Counting" />}
      {counts.state.status === 'error' && (
        <LoadError message={counts.state.message} onRetry={counts.reload} />
      )}
      {data !== null && (
        <>
          <p>
            This deletes <strong>{counted(data.notes, 'note', 'notes')}</strong> and all{' '}
            <strong>{counted(data.cards, 'card', 'cards')}</strong> made from{' '}
            {data.notes === 1 ? 'it' : 'them'}, with their study history.
          </p>
          {data.cards > listed && (
            <p className="ls-hint">
              That is more than the {counted(listed, 'card', 'cards')} listed here: a note is
              deleted whole, with its cards in other folders.
            </p>
          )}
          <p className="ls-hint">
            To keep them out of the way instead, turn them off. Undo works right after deleting.
          </p>
        </>
      )}
      {error !== null && <Message tone="error">{error}</Message>}
      <div className="ls-dialog-actions">
        <button
          type="button"
          className="ls-btn ls-btn-secondary"
          data-autofocus
          onClick={() => onDone(null)}
        >
          Cancel
        </button>
        <button
          type="button"
          className="ls-btn ls-btn-danger"
          disabled={busy || data === null || data.notes === 0}
          onClick={remove}
        >
          <Icon name="delete" />
          Delete {data === null ? '' : counted(data.notes, 'note', 'notes')}
        </button>
      </div>
    </Dialog>
  )
}

/** Tag, or untag, every card in a folder: the ones listed and the ones not shown. */
export function FolderTagDialog({
  api,
  title,
  filter,
  recent,
  onTagUsed,
  onDone,
}: {
  api: Api
  title: string
  /** The search that lists the folder's cards. */
  filter: CardFilter
  recent: readonly string[]
  onTagUsed: (tag: string) => void
  onDone: (text: string | null) => void
}) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputId = useId()
  const name = draft.trim()

  const act = (action: 'addTag' | 'removeTag', tag: string) => {
    setBusy(true)
    setError(null)
    api
      .actOnSearch(filter, action, tag)
      .then((reply) => {
        if (action === 'addTag') onTagUsed(tag)
        const notes = counted(reply.changed, 'note', 'notes')
        onDone(
          action === 'addTag'
            ? `Tagged ${notes} in ${title} "${tag}".`
            : `Removed "${tag}" from ${notes} in ${title}.`,
        )
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure))
        setBusy(false)
      })
  }

  return (
    <Dialog title={`Tag every card in ${title}`} onClose={() => onDone(null)}>
      <form
        className="ls-tag-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (name !== '') act('addTag', name)
        }}
      >
        <label className="ls-label" htmlFor={inputId}>
          Tag
        </label>
        <input
          id={inputId}
          className="ls-input"
          placeholder="e.g. Exam 2"
          value={draft}
          maxLength={100}
          data-autofocus
          onChange={(event) => setDraft(event.target.value)}
        />
        <button
          type="submit"
          className="ls-btn ls-btn-primary ls-btn-small"
          disabled={busy || name === ''}
        >
          Add tag
        </button>
        <button
          type="button"
          className="ls-btn ls-btn-ghost ls-btn-small"
          disabled={busy || name === ''}
          onClick={() => act('removeTag', name)}
        >
          Remove tag
        </button>
      </form>
      {recent.length > 0 && (
        <div className="ls-actions" role="group" aria-label="Tags used lately">
          {recent.map((tag) => (
            <button
              key={tag}
              type="button"
              className="ls-btn ls-btn-ghost ls-btn-small"
              disabled={busy}
              onClick={() => setDraft(tag)}
            >
              {tag}
            </button>
          ))}
        </div>
      )}
      {error !== null && <Message tone="error">{error}</Message>}
    </Dialog>
  )
}
