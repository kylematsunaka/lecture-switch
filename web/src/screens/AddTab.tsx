import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { Api } from '../api'
import { deckLabel } from '../format'
import { BridgeFailure } from '../bridge'
import { blankPreviews, hideSelection } from '../cloze'
import { LoadError, Message, Segmented, SkeletonRows, type Choice } from '../controls'
import { Icon } from '../Icon'
import type { CardKind, DecksData } from '../types'
import { errorMessage, useLoad } from '../useLoad'

const KIND_CHOICES: readonly Choice<CardKind>[] = [
  { value: 'basic', label: 'Question and answer' },
  { value: 'cloze', label: 'Fill in the blank' },
]

type Status =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'added'; deckName: string }
  | { kind: 'error'; code: string; message: string }

/** The Add tab's one job: get a card into a deck with nothing to configure. */
export function AddTab({
  api,
  kind,
  deckId,
  onKindChange,
  onDeckChange,
}: {
  api: Api
  kind: CardKind
  deckId: number | null
  onKindChange: (kind: CardKind) => void
  onDeckChange: (deckId: number) => void
}) {
  const decks = useLoad(() => api.decks(), 'decks')
  return (
    <>
      <h1 className="ls-h1">Add a card</h1>
      {decks.state.status === 'loading' && <SkeletonRows rows={3} label="Loading your decks" />}
      {decks.state.status === 'error' && (
        <LoadError message={decks.state.message} onRetry={decks.reload} />
      )}
      {decks.state.status === 'ready' &&
        (decks.state.data.decks.length === 0 ? (
          <p className="ls-empty">No decks to add to yet. Import a deck from the Study tab.</p>
        ) : (
          <AddForm
            api={api}
            decks={decks.state.data}
            kind={kind}
            deckId={chosenDeck(decks.state.data, deckId)}
            onKindChange={onKindChange}
            onDeckChange={onDeckChange}
          />
        ))}
    </>
  )
}

/** The remembered deck if it still exists, else the deck Anki has selected. */
function chosenDeck(data: DecksData, remembered: number | null): number {
  const ids = new Set(data.decks.map((deck) => deck.id))
  if (remembered !== null && ids.has(remembered)) return remembered
  return data.currentDeckId ?? data.decks[0]?.id ?? 0
}

function AddForm({
  api,
  decks,
  kind,
  deckId,
  onKindChange,
  onDeckChange,
}: {
  api: Api
  decks: DecksData
  kind: CardKind
  deckId: number
  onKindChange: (kind: CardKind) => void
  onDeckChange: (deckId: number) => void
}) {
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [tags, setTags] = useState('')
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const frontRef = useRef<HTMLTextAreaElement>(null)
  const previews = kind === 'cloze' ? blankPreviews(front) : []

  const submit = (allowDuplicate: boolean) => {
    if (front.trim() === '') {
      const message = kind === 'cloze' ? 'Write the text first.' : 'Write the question first.'
      setStatus({ kind: 'error', code: 'front', message })
      frontRef.current?.focus()
      return
    }
    if (kind === 'cloze' && previews.length === 0) {
      const message = 'Select the words to hide, then choose Hide selected words.'
      setStatus({ kind: 'error', code: 'blank', message })
      frontRef.current?.focus()
      return
    }
    setStatus({ kind: 'saving' })
    api
      .addCard({ kind, deckId, front, back, tags, allowDuplicate })
      .then((added) => {
        setFront('')
        setBack('')
        setStatus({ kind: 'added', deckName: added.deckName })
        frontRef.current?.focus()
      })
      .catch((error: unknown) => {
        const code = error instanceof BridgeFailure ? error.code : 'unknown'
        setStatus({ kind: 'error', code, message: errorMessage(error) })
      })
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    submit(false)
  }

  // Cmd/Ctrl+Enter adds from inside a text box, as in Anki's own editor.
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      submit(false)
    }
  }

  const hide = () => {
    const box = frontRef.current
    if (box === null) return
    const hidden = hideSelection(front, box.selectionStart, box.selectionEnd)
    if (hidden === null) {
      setStatus({ kind: 'error', code: 'blank', message: 'Select the words to hide first.' })
      box.focus()
      return
    }
    setFront(hidden.text)
    setStatus({ kind: 'idle' })
    // After React writes the new text, put the caret just past the blank.
    requestAnimationFrame(() => {
      box.focus()
      box.setSelectionRange(hidden.caret, hidden.caret)
    })
  }

  return (
    <form className="ls-form" onSubmit={onSubmit} onKeyDown={onKeyDown} noValidate>
      <Segmented legend="Type" options={KIND_CHOICES} value={kind} onChange={onKindChange} />
      <div className="ls-field">
        <label className="ls-label" htmlFor="ls-add-deck">
          Deck
        </label>
        <select
          id="ls-add-deck"
          className="ls-input"
          value={deckId}
          onChange={(event) => onDeckChange(Number(event.target.value))}
        >
          {decks.decks.map((deck) => (
            <option key={deck.id} value={deck.id}>
              {deckLabel(deck.name)}
            </option>
          ))}
        </select>
      </div>
      <div className="ls-field">
        <label className="ls-label" htmlFor="ls-add-front">
          {kind === 'cloze' ? 'Text' : 'Question'}
        </label>
        <textarea
          id="ls-add-front"
          ref={frontRef}
          className="ls-input ls-textarea"
          rows={kind === 'cloze' ? 4 : 3}
          value={front}
          onChange={(event) => setFront(event.target.value)}
        />
        {kind === 'cloze' && (
          <div className="ls-cloze-tools">
            <button type="button" className="ls-btn ls-btn-secondary ls-btn-small" onClick={hide}>
              <Icon name="hide" />
              Hide selected words
            </button>
            <span className="ls-hint">Each hidden part becomes its own card.</span>
          </div>
        )}
      </div>
      {previews.length > 0 && (
        <div className="ls-previews">
          <p className="ls-overline">
            {previews.length} {previews.length === 1 ? 'card' : 'cards'}
          </p>
          <ol>
            {previews.map((preview, index) => (
              <li key={index}>{preview}</li>
            ))}
          </ol>
        </div>
      )}
      <div className="ls-field">
        <label className="ls-label" htmlFor="ls-add-back">
          {kind === 'cloze' ? 'Extra (optional)' : 'Answer'}
        </label>
        <textarea
          id="ls-add-back"
          className="ls-input ls-textarea"
          rows={3}
          value={back}
          onChange={(event) => setBack(event.target.value)}
        />
      </div>
      <details className="ls-disclosure">
        <summary>More options</summary>
        <div className="ls-field">
          <label className="ls-label" htmlFor="ls-add-tags">
            Tags (optional)
          </label>
          <input
            id="ls-add-tags"
            className="ls-input"
            value={tags}
            placeholder="msk week1"
            onChange={(event) => setTags(event.target.value)}
          />
          <span className="ls-hint">Separate tags with spaces.</span>
        </div>
        <button
          type="button"
          className="ls-btn ls-btn-ghost"
          onClick={() => {
            api
              .openAnkiAdd()
              .catch((error: unknown) =>
                setStatus({ kind: 'error', code: 'action', message: errorMessage(error) }),
              )
          }}
        >
          Open Anki's full editor
        </button>
      </details>
      {status.kind === 'error' && (
        <Message tone="error">
          <p>{status.message}</p>
          {status.code === 'duplicate' && (
            <button type="button" className="ls-btn ls-btn-ghost" onClick={() => submit(true)}>
              Add anyway
            </button>
          )}
        </Message>
      )}
      {status.kind === 'added' && <Message tone="success">Added to {status.deckName}.</Message>}
      <div className="ls-form-actions">
        <button type="submit" className="ls-btn ls-btn-primary" disabled={status.kind === 'saving'}>
          <Icon name="add" />
          Add card
        </button>
      </div>
    </form>
  )
}
