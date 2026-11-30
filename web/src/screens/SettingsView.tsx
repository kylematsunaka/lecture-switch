import { useState, type FormEvent } from 'react'
import type { Api } from '../api'
import { BridgeFailure } from '../bridge'
import { activeChoice, choiceLabel, choiceReason } from '../filing'
import { FolderBy } from '../FolderBy'
import { deckLabel, formatCount } from '../format'
import { LoadError, Message, Segmented, SkeletonRows, Switch, type Choice } from '../controls'
import { shortTitle } from '../labels'
import type { Background, Prefs } from '../storage'

const BACKGROUND_CHOICES: readonly Choice<Background>[] = [
  { value: 'mist', label: 'Light gray' },
  { value: 'paper', label: 'Warm white' },
  { value: 'slate', label: 'Slate' },
  { value: 'graphite', label: 'Dark gray' },
]
import type { DeckEntry, DecksData, Pace, PackData } from '../types'
import { clearUsage, readUsage, USAGE_NAMES, type UsageEvent } from '../usage'
import { errorMessage, useLoad } from '../useLoad'
import { RevertSection, UpdatesSection } from './AddonSettings'
import { ShortcutList } from './CardActions'
import { TILE_SHORTCUTS } from './DeckTiles'

/** Everything a student rarely changes, out of the way of studying. */
export function SettingsView({
  api,
  preferredDeckId,
  usu,
  autoClean,
  folderBy,
  background = 'mist',
  onBackgroundChange = () => undefined,
  cardMenu = true,
  onCardMenuChange = () => undefined,
  onUsuChange,
  onAutoCleanChange,
  onFolderByChange,
}: {
  api: Api
  preferredDeckId: number | null
  usu: boolean
  autoClean: boolean
  /** The way of filing the student chose for a deck, by deck id. */
  folderBy: Prefs['folderBy']
  background?: Background
  onBackgroundChange?: (background: Background) => void
  /** Right-click menus and one-key shortcuts on the Cards tab. */
  cardMenu?: boolean
  onCardMenuChange?: (on: boolean) => void
  onUsuChange: (usu: boolean) => void
  onAutoCleanChange: (autoClean: boolean) => void
  /** Remember a deck's way of filing; null goes back to the one that fits best. */
  onFolderByChange: (deckId: number, grouping: string | null) => void
}) {
  const decks = useLoad(() => api.decks(), 'decks')
  const [actionError, setActionError] = useState<string | null>(null)
  const run = (action: Promise<unknown>) => {
    setActionError(null)
    action.catch((error: unknown) => setActionError(errorMessage(error)))
  }

  return (
    <>
      <h1 className="ls-visually-hidden">Settings</h1>
      {actionError !== null && <Message tone="error">{actionError}</Message>}
      <div className="ls-settings">
        <section className="ls-card ls-section" aria-labelledby="ls-home-title">
          <h2 className="ls-h2" id="ls-home-title">
            Lecture Switch screen
          </h2>
          <Switch
            label="Show Lecture Switch in place of Anki's deck list"
            checked
            onChange={(shown) => run(api.setClassicHome(!shown))}
          />
          <p className="ls-hint">Tools › Lecture Switch home turns it back on.</p>
        </section>
        <section className="ls-card ls-section" aria-labelledby="ls-look-title">
          <h2 className="ls-h2" id="ls-look-title">
            Appearance
          </h2>
          <Segmented
            legend="Background"
            options={BACKGROUND_CHOICES}
            value={background}
            onChange={onBackgroundChange}
          />
          {inNightMode() && (
            <p className="ls-hint">Anki&apos;s night mode uses its own dark background.</p>
          )}
        </section>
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
        <section className="ls-card ls-section" aria-labelledby="ls-folders-title">
          <h2 className="ls-h2" id="ls-folders-title">
            Folders on the Cards tab
          </h2>
          <FolderSettings api={api} usu={usu} folderBy={folderBy} onChange={onFolderByChange} />
        </section>
        <section className="ls-card ls-section" aria-labelledby="ls-clean-title">
          <h2 className="ls-h2" id="ls-clean-title">
            Clean-up
          </h2>
          <Switch
            label="Turn off broken cards and extra copies automatically"
            checked={autoClean}
            onChange={onAutoCleanChange}
          />
          <p className="ls-hint">Nothing is deleted.</p>
        </section>
        <section className="ls-card ls-section" aria-labelledby="ls-keys-title">
          <h2 className="ls-h2" id="ls-keys-title">
            Keyboard shortcuts
          </h2>
          <Switch
            label="Right-click menu and keys on the Cards tab"
            checked={cardMenu}
            onChange={onCardMenuChange}
          />
          {cardMenu && <ShortcutList />}
          <h3 className="ls-label ls-keys-head">Decks, as tiles</h3>
          <ShortcutList keys={TILE_SHORTCUTS} />
        </section>
        <section className="ls-card ls-section" aria-labelledby="ls-school-title">
          <h2 className="ls-h2" id="ls-school-title">
            School
          </h2>
          <Switch label="I study at USU" checked={usu} onChange={onUsuChange} />
          {usu ? (
            <Packs api={api} />
          ) : (
            <p className="ls-hint">Sorts USU decks by week and lab, from curriculum packs.</p>
          )}
        </section>
        <UpdatesSection api={api} />
      </div>
      <Usage />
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
      <RevertSection api={api} />
    </>
  )
}

const inNightMode = (): boolean =>
  document.documentElement.classList.contains('night-mode') ||
  document.body.classList.contains('nightMode')

/** How often each feature has been used on this computer, most used first. */
function Usage() {
  const [counts, setCounts] = useState(() => readUsage())
  const rows = (Object.entries(counts) as [UsageEvent, number][]).sort((a, b) => b[1] - a[1])
  const total = rows.reduce((sum, [, count]) => sum + count, 0)
  return (
    <details className="ls-disclosure">
      <summary>
        What you use: {formatCount(total)} {total === 1 ? 'use' : 'uses'} counted on this computer
      </summary>
      {rows.length === 0 ? (
        <p className="ls-hint">Nothing counted yet.</p>
      ) : (
        <>
          <table className="ls-usage">
            <thead>
              <tr>
                <th scope="col">Feature</th>
                <th scope="col">Times used</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([event, count]) => (
                <tr key={event}>
                  <td>{USAGE_NAMES[event]}</td>
                  <td className="ls-num">{formatCount(count)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button
            type="button"
            className="ls-btn ls-btn-ghost ls-btn-small"
            onClick={() => {
              clearUsage()
              setCounts({})
            }}
          >
            Clear the counts
          </button>
        </>
      )}
      <p className="ls-hint">Counted here only, never sent anywhere.</p>
    </details>
  )
}

/** One row per top-level deck: how its cards are filed into folders, and why. */
function FolderSettings({
  api,
  usu,
  folderBy,
  onChange,
}: {
  api: Api
  usu: boolean
  folderBy: Prefs['folderBy']
  onChange: (deckId: number, grouping: string | null) => void
}) {
  const tree = useLoad(() => api.deckTree(), 'folder-decks')
  if (tree.state.status === 'loading') return <SkeletonRows rows={2} label="Loading decks" />
  if (tree.state.status === 'error') {
    return <LoadError message={tree.state.message} onRetry={tree.reload} />
  }
  const tops = tree.state.data.decks.filter(
    (deck) => deck.parentId === null && !deck.filtered && deck.cards > 0,
  )
  if (tops.length === 0) {
    return <p className="ls-hint">No decks yet. Use Import on the Decks tab to add one.</p>
  }
  return (
    <ul className="ls-filing-list">
      {tops.map((deck) => (
        <DeckFiling
          key={deck.id}
          api={api}
          deck={deck}
          usu={usu}
          saved={folderBy[String(deck.id)]}
          onChange={onChange}
        />
      ))}
    </ul>
  )
}

function DeckFiling({
  api,
  deck,
  usu,
  saved,
  onChange,
}: {
  api: Api
  deck: DeckEntry
  usu: boolean
  saved: string | undefined
  onChange: (deckId: number, grouping: string | null) => void
}) {
  const filing = useLoad(() => api.groupings(deck.id, usu), `filing:${deck.id}:${usu}`)
  const title = shortTitle(deck.name)
  const data = filing.state.status === 'ready' ? filing.state.data : null
  const only = data?.choices[0]
  return (
    <li className="ls-filing-row">
      {filing.state.status === 'loading' && <SkeletonRows rows={1} label={`Reading ${title}`} />}
      {filing.state.status === 'error' && (
        <LoadError message={filing.state.message} onRetry={filing.reload} />
      )}
      {data !== null &&
        (data.choices.length > 1 ? (
          <FolderBy
            id={`ls-filing-${deck.id}`}
            label={title}
            data={data}
            value={activeChoice(data, saved)}
            onChange={(grouping) =>
              // Choosing the best fit clears the choice, so the deck follows it from then on.
              onChange(deck.id, grouping === data.auto ? null : grouping)
            }
          />
        ) : (
          <div className="ls-field">
            <span className="ls-label">{title}</span>
            {only !== undefined && (
              <span className="ls-hint">
                {choiceLabel(only)}. {choiceReason(only)} It has no other way to be filed.
              </span>
            )}
          </div>
        ))}
    </li>
  )
}

/** The curriculum packs in use: add one from a file, or remove one. */
function Packs({ api }: { api: Api }) {
  const packs = useLoad(() => api.curriculum(), 'packs')
  const [status, setStatus] = useState<{ tone: 'error' | 'success'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const finish = (work: Promise<string | null>) => {
    setBusy(true)
    setStatus(null)
    work
      .then((text) => {
        if (text !== null) setStatus({ tone: 'success', text })
        packs.reload()
      })
      .catch((error: unknown) => {
        // Closing the file chooser isn't a failure.
        if (error instanceof BridgeFailure && error.code === 'cancelled') return
        setStatus({ tone: 'error', text: errorMessage(error) })
      })
      .finally(() => setBusy(false))
  }
  const add = () =>
    finish(
      api
        .importPack()
        .then(
          (pack) =>
            `Added ${pack.name}: ${formatCount(pack.foundNotes)} of ${formatCount(pack.listedNotes)} notes found in your decks.`,
        ),
    )

  return (
    <div className="ls-packs">
      <h3 className="ls-h3">Curriculum packs</h3>
      {packs.state.status === 'loading' && <SkeletonRows rows={1} label="Loading packs" />}
      {packs.state.status === 'error' && (
        <LoadError message={packs.state.message} onRetry={packs.reload} />
      )}
      {packs.state.status === 'ready' &&
        (packs.state.data.packs.length === 0 ? (
          <p className="ls-hint">No packs yet. Add a pack to sort cards by week and lab.</p>
        ) : (
          <ul className="ls-list">
            {packs.state.data.packs.map((pack) => (
              <PackRow
                key={pack.key}
                pack={pack}
                busy={busy}
                onRemove={() => finish(api.removePack(pack.key).then(() => null))}
              />
            ))}
          </ul>
        ))}
      <button type="button" className="ls-btn ls-btn-secondary" disabled={busy} onClick={add}>
        Add a pack
      </button>
      {status !== null && <Message tone={status.tone}>{status.text}</Message>}
    </div>
  )
}

function PackRow({
  pack,
  busy,
  onRemove,
}: {
  pack: PackData
  busy: boolean
  onRemove: () => void
}) {
  const lessons = pack.sessions.filter((each) => each.cards > 0).length
  return (
    <li className="ls-row ls-pack-row">
      <span className="ls-row-text">
        <span className="ls-item-name">{pack.name}</span>
        <span className="ls-row-meta">
          {lessons === 0
            ? 'None of its cards are in your decks'
            : `${formatCount(lessons)} ${lessons === 1 ? 'lesson' : 'lessons'} · ${formatCount(pack.foundNotes)} of ${formatCount(pack.listedNotes)} notes found`}
        </span>
      </span>
      <button
        type="button"
        className="ls-btn ls-btn-ghost ls-btn-small"
        disabled={busy}
        aria-label={`Remove ${pack.name}`}
        onClick={onRemove}
      >
        Remove
      </button>
    </li>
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
