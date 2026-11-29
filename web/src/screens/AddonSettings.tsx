import { useState } from 'react'
import type { Api } from '../api'
import { LoadError, Message, SkeletonRows, Switch } from '../controls'
import { Dialog } from '../Dialog'
import { formatCount } from '../format'
import { Icon } from '../Icon'
import { clearAllStored } from '../storage'
import type { RevertCounts, UpdateStatus } from '../types'
import { errorMessage, useLoad } from '../useLoad'

const plural = (count: number, one: string, many: string) =>
  `${formatCount(count)} ${count === 1 ? one : many}`

/** When the last check happened, in words: "today at 9:14", "on 27 Nov". */
export function checkedWhen(seconds: number, now: Date = new Date()): string {
  const at = new Date(seconds * 1000)
  const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  if (at.toDateString() === now.toDateString()) return `today at ${time}`
  return `on ${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
}

/** Where updates stand, in one line. */
export function updateLine(status: UpdateStatus): string {
  if (status.blocked !== null) return status.blocked
  if (status.checking) return 'Checking…'
  if (status.restart) return 'The new version is installed. Restart Anki to use it.'
  if (status.pending !== null) {
    return `Version ${status.pending.version} is downloaded. It installs when you close Anki.`
  }
  if (status.error !== null) return `Last check failed. ${status.error}`
  if (status.checkedAt === null) return 'Not checked yet.'
  return `Up to date. Checked ${checkedWhen(status.checkedAt)}.`
}

/** The add-on's version, and the switch and button for its updates. */
export function UpdatesSection({ api }: { api: Api }) {
  const status = useLoad(() => api.updateStatus(), 'update-status')
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** Show the answer when it comes; on a failure, put back what was shown before. */
  const apply = (work: Promise<UpdateStatus>, before?: UpdateStatus) => {
    setError(null)
    work
      .then((next) => status.set(next))
      .catch((failure: unknown) => {
        if (before !== undefined) status.set(before)
        setError(errorMessage(failure))
      })
  }

  return (
    <section className="ls-card ls-section" aria-labelledby="ls-updates-title">
      <h2 className="ls-h2" id="ls-updates-title">
        Updates
      </h2>
      {status.state.status === 'loading' && <SkeletonRows rows={2} label="Reading the version" />}
      {status.state.status === 'error' && (
        <LoadError message={status.state.message} onRetry={status.reload} />
      )}
      {status.state.status === 'ready' && (
        <>
          <p className="ls-update-version">
            Version <span className="ls-num">{status.state.data.version}</span>
          </p>
          {status.state.data.blocked === null && (
            <Switch
              label="Update automatically"
              checked={status.state.data.auto}
              onChange={(on) => {
                // The switch moves at once; the save follows.
                const before = status.state.status === 'ready' ? status.state.data : undefined
                if (before !== undefined) status.set({ ...before, auto: on })
                apply(api.setAutoUpdate(on), before)
              }}
            />
          )}
          <p className="ls-hint" aria-live="polite">
            {updateLine({ ...status.state.data, checking })}
          </p>
          {status.state.data.pending !== null && status.state.data.pending.notes !== '' && (
            <p className="ls-hint">New: {status.state.data.pending.notes}</p>
          )}
          {status.state.data.blocked === null && (
            <div className="ls-actions">
              <button
                type="button"
                className="ls-btn ls-btn-secondary ls-btn-small"
                disabled={checking}
                onClick={() => {
                  setChecking(true)
                  apply(api.checkUpdate().finally(() => setChecking(false)))
                }}
              >
                Check now
              </button>
            </div>
          )}
        </>
      )}
      {error !== null && <Message tone="error">{error}</Message>}
    </section>
  )
}

/** The lines of the Revert dialog: what goes back, one line per kind of change. */
export function revertLines(counts: RevertCounts): string[] {
  const lines: string[] = []
  if (counts.cards > 0) lines.push(`Turn ${plural(counts.cards, 'card', 'cards')} back on`)
  if (counts.notes > 0) {
    lines.push(`Remove Lecture Switch tags from ${plural(counts.notes, 'note', 'notes')}`)
  }
  if (counts.presets > 0) {
    lines.push(`Put back the daily limits of ${plural(counts.presets, 'preset', 'presets')}`)
  }
  if (counts.packs > 0) {
    lines.push(`Delete ${plural(counts.packs, 'curriculum pack', 'curriculum packs')}`)
  }
  lines.push('Delete its settings and show Anki’s own deck list')
  return lines
}

/** Settings > Revert: one red button that takes back everything the add-on did. */
export function RevertSection({ api }: { api: Api }) {
  const [asking, setAsking] = useState(false)
  return (
    <section className="ls-card ls-section ls-revert" aria-labelledby="ls-revert-title">
      <h2 className="ls-h2" id="ls-revert-title">
        Revert
      </h2>
      <p className="ls-hint">
        Turns back on every card Lecture Switch turned off, removes its tags, packs and settings,
        and gives you Anki&apos;s own deck list.
      </p>
      <button
        type="button"
        className="ls-btn ls-btn-danger ls-btn-revert"
        onClick={() => setAsking(true)}
      >
        <Icon name="undo" />
        Revert everything Lecture Switch changed
      </button>
      {asking && <RevertDialog api={api} onClose={() => setAsking(false)} />}
    </section>
  )
}

function RevertDialog({ api, onClose }: { api: Api; onClose: () => void }) {
  const preview = useLoad(() => api.revertPreview(), 'revert-preview')
  const [removeAddon, setRemoveAddon] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<RevertCounts | null>(null)

  const revert = () => {
    setWorking(true)
    setError(null)
    api
      .revertAll()
      .then(async (counts) => {
        clearAllStored()
        setDone(counts)
        // Anki replaces this page with its own deck list.
        await api.finishRevert(removeAddon)
      })
      .catch((failure: unknown) => setError(errorMessage(failure)))
      .finally(() => setWorking(false))
  }

  return (
    <Dialog title="Revert Lecture Switch" onClose={working ? () => undefined : onClose}>
      {preview.state.status === 'loading' && (
        <SkeletonRows rows={3} label="Finding what Lecture Switch changed" />
      )}
      {preview.state.status === 'error' && (
        <LoadError message={preview.state.message} onRetry={preview.reload} />
      )}
      {preview.state.status === 'ready' && done === null && (
        <>
          <p>This will:</p>
          <ul className="ls-revert-list">
            {revertLines(preview.state.data).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="ls-hint">
            Cards you added, edited, moved, tagged or deleted yourself stay as they are. Anki&apos;s
            Edit › Undo can take back the cards and tags.
          </p>
          <label className="ls-check">
            <input
              type="checkbox"
              checked={removeAddon}
              onChange={(event) => setRemoveAddon(event.target.checked)}
            />
            Also remove Lecture Switch from Anki
          </label>
          <div className="ls-dialog-actions">
            <button
              type="button"
              className="ls-btn ls-btn-secondary"
              disabled={working}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className="ls-btn ls-btn-danger"
              disabled={working}
              onClick={revert}
            >
              {working ? 'Reverting…' : 'Revert everything'}
            </button>
          </div>
        </>
      )}
      {done !== null && (
        <Message tone="success">
          <p>
            Reverted: {plural(done.cards, 'card', 'cards')} back on,{' '}
            {plural(done.notes, 'note', 'notes')} untagged.
          </p>
        </Message>
      )}
      {error !== null && <Message tone="error">{error}</Message>}
    </Dialog>
  )
}
