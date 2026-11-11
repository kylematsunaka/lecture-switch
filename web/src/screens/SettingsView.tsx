import { useState, type FormEvent } from 'react'
import type { Api } from '../api'
import { deckLabel } from '../format'
import { LoadError, Message, SkeletonRows, Switch } from '../controls'
import type { DecksData, Pace } from '../types'
import { errorMessage, useLoad } from '../useLoad'

/** Everything a student rarely changes, out of the way of studying. */
export function SettingsView({
  api,
  preferredDeckId,
}: {
  api: Api
  preferredDeckId: number | null
}) {
  const decks = useLoad(() => api.decks(), 'decks')
  const [actionError, setActionError] = useState<string | null>(null)
  const run = (action: Promise<unknown>) => {
    setActionError(null)
    action.catch((error: unknown) => setActionError(errorMessage(error)))
  }

  return (
    <>
      <h1 className="ls-h1">Settings</h1>
      {actionError !== null && <Message tone="error">{actionError}</Message>}
      {decks.state.status === 'loading' && <SkeletonRows rows={3} label="Loading settings" />}
      {decks.state.status === 'error' && (
        <LoadError message={decks.state.message} onRetry={decks.reload} />
      )}
      {decks.state.status === 'ready' && decks.state.data.decks.length > 0 && (
        <PaceSection
          api={api}
          decks={decks.state.data}
          preferredDeckId={preferredDeckId}
          onAction={run}
        />
      )}
      <section className="ls-card ls-section" aria-labelledby="ls-home-title">
        <h2 className="ls-h2" id="ls-home-title">
          Home screen
        </h2>
        <Switch
          label="Use Anki's deck list instead"
          checked={false}
          onChange={(classic) => run(api.setClassicHome(classic))}
        />
        <p className="ls-hint">Tools › Lecture Switch home brings this screen back.</p>
      </section>
      <details className="ls-disclosure">
        <summary>Advanced</summary>
        <div className="ls-actions">
          <button
            type="button"
            className="ls-btn ls-btn-secondary"
            onClick={() => run(api.openPreferences())}
          >
            Open Anki preferences
          </button>
        </div>
      </details>
    </>
  )
}

function PaceSection({
  api,
  decks,
  preferredDeckId,
  onAction,
}: {
  api: Api
  decks: DecksData
  preferredDeckId: number | null
  onAction: (action: Promise<unknown>) => void
}) {
  const ids = new Set(decks.decks.map((deck) => deck.id))
  const initial =
    preferredDeckId !== null && ids.has(preferredDeckId)
      ? preferredDeckId
      : (decks.currentDeckId ?? decks.decks[0]?.id ?? 0)
  const [deckId, setDeckId] = useState(initial)
  const pace = useLoad(() => api.readPace(deckId), `pace:${deckId}`)

  return (
    <section className="ls-card ls-section" aria-labelledby="ls-pace-title">
      <h2 className="ls-h2" id="ls-pace-title">
        Daily pace
      </h2>
      <div className="ls-field">
        <label className="ls-label" htmlFor="ls-pace-deck">
          Deck
        </label>
        <select
          id="ls-pace-deck"
          className="ls-input"
          value={deckId}
          onChange={(event) => setDeckId(Number(event.target.value))}
        >
          {decks.decks.map((deck) => (
            <option key={deck.id} value={deck.id}>
              {deckLabel(deck.name)}
            </option>
          ))}
        </select>
      </div>
      {pace.state.status === 'loading' && <SkeletonRows rows={2} label="Loading pace" />}
      {pace.state.status === 'error' && (
        <LoadError message={pace.state.message} onRetry={pace.reload} />
      )}
      {pace.state.status === 'ready' && (
        <PaceForm key={deckId} api={api} pace={pace.state.data} onSaved={pace.set} />
      )}
      <button
        type="button"
        className="ls-btn ls-btn-ghost"
        onClick={() => onAction(api.openDeckOptions(deckId))}
      >
        All of this deck's options in Anki
      </button>
    </section>
  )
}

type SaveStatus =
  { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'error'; message: string }

function PaceForm({ api, pace, onSaved }: { api: Api; pace: Pace; onSaved: (pace: Pace) => void }) {
  const [newPerDay, setNewPerDay] = useState(pace.newPerDay)
  const [reviewsPerDay, setReviewsPerDay] = useState(pace.reviewsPerDay)
  const [retention, setRetention] = useState(pace.retention)
  const [status, setStatus] = useState<SaveStatus>({ kind: 'idle' })
  const max = pace.limits.maxPerDay
  const presetName = `“${pace.presetName}”`

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setStatus({ kind: 'saving' })
    api
      .savePace({ deckId: pace.deckId, newPerDay, reviewsPerDay, retention })
      .then((saved) => {
        onSaved(saved)
        setStatus({ kind: 'saved' })
      })
      .catch((error: unknown) => setStatus({ kind: 'error', message: errorMessage(error) }))
  }

  return (
    <form className="ls-form" onSubmit={submit} noValidate>
      <NumberSlider
        id="ls-pace-new"
        label="New cards a day"
        value={newPerDay}
        max={max}
        sliderMax={100}
        onChange={setNewPerDay}
      />
      <NumberSlider
        id="ls-pace-reviews"
        label="Reviews a day"
        value={reviewsPerDay}
        max={max}
        sliderMax={1000}
        onChange={setReviewsPerDay}
      />
      {retention !== null && (
        <div className="ls-field">
          <label className="ls-label" htmlFor="ls-pace-retention">
            Remember this much <span className="ls-num">{Math.round(retention * 100)}%</span>
          </label>
          <input
            id="ls-pace-retention"
            type="range"
            min={Math.round(pace.limits.minRetention * 100)}
            max={Math.round(pace.limits.maxRetention * 100)}
            step={1}
            value={Math.round(retention * 100)}
            aria-valuetext={`${Math.round(retention * 100)}%`}
            onChange={(event) => setRetention(Number(event.target.value) / 100)}
          />
          <span className="ls-hint">Higher means more reviews each day.</span>
        </div>
      )}
      {pace.otherDecksSharing > 0 && (
        <p className="ls-hint">
          Also changes <span className="ls-num">{pace.otherDecksSharing}</span> other{' '}
          {pace.otherDecksSharing === 1 ? 'deck' : 'decks'} using the {presetName} options.
        </p>
      )}
      {status.kind === 'saved' && <Message tone="success">Pace saved.</Message>}
      {status.kind === 'error' && <Message tone="error">{status.message}</Message>}
      <div className="ls-form-actions">
        <button type="submit" className="ls-btn ls-btn-primary" disabled={status.kind === 'saving'}>
          Save pace
        </button>
      </div>
    </form>
  )
}

/** A number the student may know exactly, with a slider for the common range. */
function NumberSlider({
  id,
  label,
  value,
  max,
  sliderMax,
  onChange,
}: {
  id: string
  label: string
  value: number
  max: number
  sliderMax: number
  onChange: (value: number) => void
}) {
  const [text, setText] = useState(String(value))
  const [invalid, setInvalid] = useState(false)

  const commit = (raw: string) => {
    const parsed = Number(raw)
    const valid = raw.trim() !== '' && Number.isInteger(parsed) && parsed >= 0 && parsed <= max
    setInvalid(!valid)
    if (valid) onChange(parsed)
  }

  return (
    <div className={`ls-field${invalid ? ' ls-field-error' : ''}`}>
      <label className="ls-label" htmlFor={id}>
        {label}
      </label>
      <div className="ls-number-slider">
        <input
          id={id}
          className="ls-input ls-input-number"
          inputMode="numeric"
          value={text}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onChange={(event) => {
            setText(event.target.value)
            if (invalid) commit(event.target.value)
          }}
          onBlur={(event) => commit(event.target.value)}
        />
        <input
          type="range"
          aria-label={`${label}, slider`}
          min={0}
          max={sliderMax}
          step={sliderMax > 200 ? 10 : 1}
          value={Math.min(value, sliderMax)}
          onChange={(event) => {
            setText(event.target.value)
            setInvalid(false)
            onChange(Number(event.target.value))
          }}
        />
      </div>
      {invalid && (
        <span id={`${id}-error`} className="ls-field-message">
          Enter a whole number from 0 to {max}.
        </span>
      )}
    </div>
  )
}
