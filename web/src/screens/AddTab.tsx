import {
  useReducer,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react'
import { EMPTY_MARKS, marksReducer } from '../annotate'
import type { Api } from '../api'
import { BridgeFailure } from '../bridge'
import { blankPreviews, hideSelection } from '../cloze'
import { LoadError, Message, Segmented, SkeletonRows, type Choice } from '../controls'
import { DeckPicker } from '../DeckPicker'
import { Icon } from '../Icon'
import { exportPicture, firstImageFile, loadPicture, type LoadedPicture } from '../picture'
import { PictureEditor } from '../PictureEditor'
import type { CardKind, DecksData, PictureInput, PictureSide } from '../types'
import { errorMessage, useLoad } from '../useLoad'

const KIND_CHOICES: readonly Choice<CardKind>[] = [
  { value: 'basic', label: 'Question and answer' },
  { value: 'cloze', label: 'Fill in the blank' },
]

const SIDE_CHOICES: readonly Choice<PictureSide>[] = [
  { value: 'front', label: 'With the question' },
  { value: 'back', label: 'With the answer' },
]

type Status =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'added'; deckName: string }
  | { kind: 'error'; code: string; message: string }

interface AddSettings {
  kind: CardKind
  deckId: number | null
  recentDecks: number[]
  pictureSide: PictureSide
  onKindChange: (kind: CardKind) => void
  onDeckChange: (deckId: number) => void
  onPictureSideChange: (side: PictureSide) => void
  /** A card went into this deck: it becomes the most recent. */
  onAdded: (deckId: number) => void
}

/** The Add tab's one job: get a card into a deck with nothing to configure. */
export function AddTab({ api, ...settings }: { api: Api } & AddSettings) {
  const decks = useLoad(() => api.decks(), 'decks')
  return (
    <>
      <h1 className="ls-visually-hidden">Add a card</h1>
      {decks.state.status === 'loading' && <SkeletonRows rows={3} label="Loading your decks" />}
      {decks.state.status === 'error' && (
        <LoadError message={decks.state.message} onRetry={decks.reload} />
      )}
      {decks.state.status === 'ready' &&
        (decks.state.data.decks.length === 0 ? (
          <p className="ls-empty">No decks to add to yet. Import a deck from the Decks tab.</p>
        ) : (
          <AddForm
            api={api}
            decks={decks.state.data}
            settings={settings}
            deckId={chosenDeck(decks.state.data, settings.deckId)}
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
  settings,
  deckId,
}: {
  api: Api
  decks: DecksData
  settings: AddSettings
  deckId: number
}) {
  const { kind, onKindChange, onDeckChange } = settings
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [tags, setTags] = useState('')
  const [picture, setPicture] = useState<LoadedPicture | null>(null)
  const [caption, setCaption] = useState('')
  const [marks, dispatchMarks] = useReducer(marksReducer, EMPTY_MARKS)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const frontRef = useRef<HTMLTextAreaElement>(null)
  const previews = kind === 'cloze' ? blankPreviews(front) : []

  const takePicture = (file: File | null) => {
    if (file === null) return
    loadPicture(file)
      .then((loaded) => {
        setPicture(loaded)
        dispatchMarks({ type: 'clear' })
        setStatus({ kind: 'idle' })
      })
      .catch((error: unknown) =>
        setStatus({ kind: 'error', code: 'picture', message: errorMessage(error) }),
      )
  }

  const removePicture = () => {
    setPicture(null)
    setCaption('')
    dispatchMarks({ type: 'clear' })
  }

  // A screenshot pasted anywhere in the form becomes the picture.
  const onPaste = (event: ClipboardEvent<HTMLFormElement>) => {
    const file = firstImageFile(event.clipboardData.files)
    if (file === null) return
    event.preventDefault()
    takePicture(file)
  }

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
    let pictureInput: PictureInput | null = null
    if (picture !== null) {
      try {
        const saved = exportPicture(picture, marks.marks)
        pictureInput = { ...saved, side: settings.pictureSide, caption: caption.trim() }
      } catch (error) {
        setStatus({ kind: 'error', code: 'picture', message: errorMessage(error) })
        return
      }
    }
    setStatus({ kind: 'saving' })
    api
      .addCard({ kind, deckId, front, back, tags, allowDuplicate, picture: pictureInput })
      .then((added) => {
        setFront('')
        setBack('')
        removePicture()
        settings.onAdded(deckId)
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
    <div className="ls-add-room">
      <form
        className="ls-form ls-add-form"
        onSubmit={onSubmit}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        noValidate
      >
        <div className="ls-add-where">
          <DeckPicker
            label="Deck"
            decks={decks.decks}
            value={deckId}
            recent={settings.recentDecks}
            onChange={(id) => {
              if (id !== null) onDeckChange(id)
            }}
          />
          <Segmented legend="Type" options={KIND_CHOICES} value={kind} onChange={onKindChange} />
        </div>
        <div className="ls-field ls-add-front">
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
        <div className="ls-field ls-add-picture">
          <span className="ls-label" id="ls-add-picture-label">
            Picture (optional)
          </span>
          {picture === null ? (
            <DropZone onFile={takePicture} />
          ) : (
            <>
              <PictureEditor
                picture={picture}
                state={marks}
                dispatch={dispatchMarks}
                onRemove={removePicture}
              />
              <div className="ls-picture-options">
                <div className="ls-field">
                  <label className="ls-label" htmlFor="ls-add-caption">
                    Caption (optional)
                  </label>
                  <input
                    id="ls-add-caption"
                    className="ls-input"
                    maxLength={300}
                    value={caption}
                    onChange={(event) => setCaption(event.target.value)}
                  />
                </div>
                <Segmented
                  legend="Show the picture"
                  options={SIDE_CHOICES}
                  value={settings.pictureSide}
                  onChange={settings.onPictureSideChange}
                />
              </div>
            </>
          )}
        </div>
        <div className="ls-field ls-add-back">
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
          <button
            type="submit"
            className="ls-btn ls-btn-primary"
            disabled={status.kind === 'saving'}
          >
            <Icon name="add" />
            Add card
          </button>
        </div>
      </form>
    </div>
  )
}

/** Choose, drop or paste a picture. */
function DropZone({ onFile }: { onFile: (file: File | null) => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setOver(false)
    onFile(firstImageFile(event.dataTransfer.files))
  }

  return (
    <div
      className={`ls-dropzone${over ? ' ls-over' : ''}`}
      aria-labelledby="ls-add-picture-label"
      onDragOver={(event) => {
        // Without this the webview would open a dropped file in place of the page.
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
    >
      <button
        type="button"
        className="ls-btn ls-btn-secondary"
        onClick={() => inputRef.current?.click()}
      >
        <Icon name="addPhoto" />
        Choose a picture
      </button>
      <span className="ls-hint">or drop or paste one here</span>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        className="ls-visually-hidden"
        tabIndex={-1}
        aria-label="Picture file"
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          onFile(firstImageFile(event.target.files))
          event.target.value = ''
        }}
      />
    </div>
  )
}
