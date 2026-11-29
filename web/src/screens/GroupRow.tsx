import { useId, useRef, useState, type FormEvent } from 'react'
import type { Api } from '../api'
import { LoadError, Message, SkeletonRows } from '../controls'
import { tagLeaf, tagPath } from '../format'
import { Icon } from '../Icon'
import { deckPath } from '../labels'
import type { MenuPoint } from '../Menu'
import type { CardGroup, CardLine, CardState, GroupDetail, GroupShape } from '../types'
import { errorMessage, useLoad } from '../useLoad'

// Python takes up to this many card ids per change.
const MAX_CARDS_PER_CALL = 2000
const MAX_NOTES_IN_BROWSER = 500
const MAX_NOTES_IN_DETAIL = 500
const MAX_RESTORE = 5000
/** The column an opened card shows in, beside the list on a wide screen. */
export const CARD_PANE_ID = 'ls-card-pane'

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)
const count = (value: number, one: string, many: string) => `${value} ${plural(value, one, many)}`

const STATE_LABELS: Record<CardState, string> = {
  new: 'New',
  learning: 'Learning',
  review: 'Review',
  suspended: 'Off',
  buried: 'Buried',
}

/** The row's title: the question, or for a picture its header or labels. */
export function groupTitle(group: CardGroup): string {
  if (group.question !== '') return group.question
  if (group.kind === 'picture') return group.answer === '' ? 'Picture' : `Picture: ${group.answer}`
  return group.answer === '' ? 'No text' : group.answer
}

/** What kind of thing the row is, and how many cards it stands for. */
export function groupKindLabel(group: CardGroup): string {
  // Per copy: two copies of a two-way card are still "asked both ways".
  const cards = Math.round(group.cardIds.length / Math.max(group.copies, 1))
  const parts: string[] = []
  if (group.kind === 'picture') {
    parts.push(group.occlusion ? `Picture · ${count(cards, 'label', 'labels')}` : 'Picture')
  } else if (group.kind === 'cloze') {
    parts.push(cards > 1 ? `Fill in the blank · ${cards} blanks` : 'Fill in the blank')
  } else {
    parts.push(
      cards === 2 ? 'Asked both ways' : cards > 2 ? `Asked ${cards} ways` : 'Question and answer',
    )
  }
  if (group.copies > 1) parts.push(`${group.copies} copies`)
  return parts.join(' · ')
}

/** One chip that sums up the row: off, due, new, or nothing to report. */
export function groupStatus(group: CardGroup): { label: string; tone: string } | null {
  const total = group.cardIds.length
  const off = group.states.suspended ?? 0
  if (off === total) return { label: 'Off', tone: 'suspended' }
  if (group.due > 0) return { label: `${group.due} due`, tone: 'due' }
  if ((group.states.new ?? 0) === total) return { label: 'New', tone: 'new' }
  if (off > 0) return { label: `${off} off`, tone: 'suspended' }
  return null
}

/** A span of days as a student reads it: "12 d", "4 mo", "1.5 yr". */
export function daysLabel(days: number): string {
  if (days < 60) return `${days} d`
  if (days < 730) return `${Math.round(days / 30)} mo`
  return `${(days / 365).toFixed(1)} yr`
}

/** When the row's cards come up next: off, due now, learning, new, or in how long. */
export function nextLabel(group: CardGroup): string {
  const total = group.cardIds.length
  const off = group.states.suspended ?? 0
  if (off === total) return 'Off'
  const partly = off > 0 ? ` · ${off} off` : ''
  if (group.due > 0) return `${group.due} due${partly}`
  if ((group.states.learning ?? 0) > 0) return `Learning${partly}`
  if (group.nextIn !== null) {
    const when =
      group.nextIn === 0
        ? 'Today'
        : group.nextIn === 1
          ? 'Tomorrow'
          : `In ${daysLabel(group.nextIn)}`
    return `${when}${partly}`
  }
  if ((group.states.new ?? 0) > 0) return `New${partly}`
  if ((group.states.buried ?? 0) > 0) return `Buried${partly}`
  return 'Not scheduled'
}

/** How the row's cards have gone: their interval, and how often they were missed or seen. */
export function historyLabel(group: CardGroup): string {
  if (group.reviews === 0) return 'Not studied yet'
  const parts: string[] = []
  if (group.interval > 0) parts.push(`every ${daysLabel(group.interval)}`)
  parts.push(
    group.lapses > 0
      ? `missed ${group.lapses}×`
      : `${group.reviews} ${plural(group.reviews, 'review', 'reviews')}`,
  )
  return parts.join(' · ')
}

const MAX_ROW_TAGS = 2

/** What the opened row is, in a sentence: its sides and how many cards it makes. */
export function shapeLabel(shape: GroupShape, cards: number): string {
  if (shape === 'picture') {
    return cards > 1
      ? `One picture with ${cards} labels, a card for each`
      : 'One picture, one label'
  }
  if (shape === 'cloze') {
    return cards > 1 ? `One text with ${cards} blanks, a card for each` : 'One text with one blank'
  }
  if (shape === 'both-ways') return 'A front and a back, asked both ways'
  if (shape === 'many-ways') return `One note asked ${cards} ways`
  return 'A front and a back'
}

/** Turn every card in a group on or off, in calls Python accepts. */
async function setCardsOff(api: Api, cardIds: readonly number[], off: boolean) {
  const states: Record<string, CardState> = {}
  for (let start = 0; start < cardIds.length; start += MAX_CARDS_PER_CALL) {
    const ids = cardIds.slice(start, start + MAX_CARDS_PER_CALL)
    const reply = (await api.setSuspended(ids, off)) as { states?: Record<string, CardState> }
    Object.assign(states, reply.states ?? {})
  }
  return states
}

function tally(cardIds: readonly number[], states: Record<string, CardState>) {
  const totals: Partial<Record<CardState, number>> = {}
  for (const id of cardIds) {
    const state = states[String(id)]
    if (state !== undefined) totals[state] = (totals[state] ?? 0) + 1
  }
  return totals
}

/** Turn a whole row on or off. In the clean-up folder, on also tells the clean-up to leave it on. */
export async function switchGroup(
  api: Api,
  group: CardGroup,
  turnOn: boolean,
  restores: boolean,
): Promise<CardGroup> {
  if (turnOn && restores) await api.restoreCards(group.cardIds.slice(0, MAX_RESTORE))
  const states = await setCardsOff(api, group.cardIds, !turnOn)
  return { ...group, states: tally(group.cardIds, states), due: turnOn ? group.due : 0 }
}

/**
 * An opened card: what it is, its sides, each card inside, its tags, and the
 * row's own actions. Shown under its row, or beside the list on a wide screen.
 */
export function CardDetail({
  api,
  group,
  restores = false,
  tagsVersion = 0,
  onChange,
  onTagsChange,
}: {
  api: Api
  group: CardGroup
  restores?: boolean
  tagsVersion?: number
  onChange: (group: CardGroup) => void
  onTagsChange: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const total = group.cardIds.length
  const allOff = (group.states.suspended ?? 0) === total

  const act = (work: Promise<unknown>) => {
    setBusy(true)
    setError(null)
    work.catch((failure: unknown) => setError(errorMessage(failure))).finally(() => setBusy(false))
  }

  return (
    <>
      <Opened
        api={api}
        group={group}
        tagsVersion={tagsVersion}
        busy={busy}
        onAct={act}
        onChange={onChange}
        onTagsChange={onTagsChange}
      />
      <div className="ls-actions">
        <button
          type="button"
          className="ls-btn ls-btn-secondary ls-btn-small"
          disabled={busy}
          onClick={() => act(switchGroup(api, group, allOff, restores).then(onChange))}
        >
          <Icon name={allOff ? 'play' : 'pause'} />
          {allOff ? 'Turn on' : total > 1 ? `Turn off all ${total}` : 'Turn off'}
        </button>
        <button
          type="button"
          className="ls-btn ls-btn-ghost ls-btn-small"
          onClick={() => act(api.openBrowser(group.noteIds.slice(0, MAX_NOTES_IN_BROWSER)))}
        >
          <Icon name="edit" />
          Edit in Anki
        </button>
      </div>
      {error !== null && <Message tone="error">{error}</Message>}
    </>
  )
}

export function GroupRow({
  api,
  group,
  open,
  inline = true,
  restores = false,
  picked = false,
  tagsVersion = 0,
  onPick,
  onMenu,
  onToggle,
  onChange,
  onTagsChange,
}: {
  api: Api
  group: CardGroup
  open: boolean
  /** Opens under the row; false when an opened card shows beside the list instead. */
  inline?: boolean
  /** In the clean-up folder, turning a card on also tells the clean-up to leave it on. */
  restores?: boolean
  /** Ticked for the selection bar; no box is shown without `onPick`. */
  picked?: boolean
  /** Bumped when the row's tags were changed from outside it, so an opened row reads them again. */
  tagsVersion?: number
  /** `range` is true when Shift was held: select everything from the last pick to here. */
  onPick?: (range: boolean) => void
  /** Open this row's menu at a point; `opener` gets focus back when it closes. */
  onMenu?: ((at: MenuPoint, opener: HTMLElement) => void) | undefined
  onToggle: () => void
  onChange: (group: CardGroup) => void
  /** Tags changed, so tag folders and their counts are out of date. */
  onTagsChange: () => void
}) {
  const status = groupStatus(group)
  const detailId = inline ? `ls-group-${group.key.replace(/[^\w-]/g, '_')}` : CARD_PANE_ID
  const summary = useRef<HTMLButtonElement>(null)

  return (
    <li
      className={`ls-row ls-card-row${picked ? ' ls-picked' : ''}`}
      onContextMenu={(event) => {
        // With text selected, the right-click is for copying it: leave it to the window.
        if (onMenu === undefined || (window.getSelection()?.toString() ?? '') !== '') return
        event.preventDefault()
        const opener = summary.current ?? event.currentTarget
        // A menu asked for from the keyboard has no pointer: open it under the row's first line.
        const box = opener.getBoundingClientRect()
        const at =
          event.clientX !== 0 || event.clientY !== 0
            ? { x: event.clientX, y: event.clientY }
            : { x: box.left + 40, y: box.bottom - 6 }
        onMenu(at, opener)
      }}
    >
      <div className="ls-card-head" data-key={group.key}>
        {onPick !== undefined && (
          <label className="ls-card-pick">
            <input
              type="checkbox"
              checked={picked}
              aria-label={`Select: ${groupTitle(group)}`}
              onChange={(event) =>
                onPick(event.nativeEvent instanceof MouseEvent && event.nativeEvent.shiftKey)
              }
            />
          </label>
        )}
        <button
          ref={summary}
          type="button"
          className="ls-card-summary"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={onToggle}
        >
          {group.image !== null ? (
            <img className="ls-thumb" src={encodeURIComponent(group.image)} alt="" loading="lazy" />
          ) : (
            group.kind === 'picture' && (
              <span className="ls-thumb ls-thumb-empty" aria-hidden="true">
                <Icon name="image" />
              </span>
            )
          )}
          <span className="ls-card-text">
            <span className="ls-card-question">{groupTitle(group)}</span>
            {/* Opened, the sides show in full below, so the preview steps aside. */}
            {!open && group.answer !== '' && group.question !== '' && (
              <span className="ls-card-preview">{group.answer}</span>
            )}
          </span>
          <span className="ls-card-col ls-card-kind">
            <span>{groupKindLabel(group)}</span>
          </span>
          <span className="ls-card-col ls-card-when">
            <span className={`ls-card-next${status !== null ? ` ls-next-${status.tone}` : ''}`}>
              {nextLabel(group)}
            </span>
            <span className="ls-card-sub">{historyLabel(group)}</span>
          </span>
          <span className="ls-card-col ls-card-tags">
            {group.tags.length === 0 ? (
              <span className="ls-card-sub">No tags</span>
            ) : (
              <>
                <span className="ls-card-tag-line">
                  {group.tags.slice(0, MAX_ROW_TAGS).map((tag) => (
                    <span key={tag} className="ls-card-tag" title={tagPath(tag)}>
                      {tagLeaf(tag)}
                    </span>
                  ))}
                </span>
                {group.tags.length > MAX_ROW_TAGS && (
                  <span className="ls-card-sub">+{group.tags.length - MAX_ROW_TAGS} more</span>
                )}
              </>
            )}
          </span>
        </button>
        {onMenu !== undefined && (
          <button
            type="button"
            className="ls-card-more"
            aria-haspopup="menu"
            aria-label={`Actions for ${groupTitle(group)}`}
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect()
              onMenu({ x: box.left, y: box.bottom + 4 }, event.currentTarget)
            }}
          >
            <Icon name="more" />
          </button>
        )}
      </div>
      {inline && (
        <div id={detailId} className="ls-card-detail" hidden={!open}>
          {open && (
            <CardDetail
              api={api}
              group={group}
              restores={restores}
              tagsVersion={tagsVersion}
              onChange={onChange}
              onTagsChange={onTagsChange}
            />
          )}
        </div>
      )}
    </li>
  )
}

/** The inside of an opened row. Loaded only once the row is opened. */
function Opened({
  api,
  group,
  tagsVersion,
  busy,
  onAct,
  onChange,
  onTagsChange,
}: {
  api: Api
  group: CardGroup
  tagsVersion: number
  busy: boolean
  onAct: (work: Promise<unknown>) => void
  onChange: (group: CardGroup) => void
  onTagsChange: () => void
}) {
  const noteIds = group.noteIds.slice(0, MAX_NOTES_IN_DETAIL)
  const cardIds = group.cardIds.length <= MAX_CARDS_PER_CALL ? group.cardIds : null
  const detail = useLoad(
    () => api.groupDetail(noteIds, cardIds),
    `detail:${group.key}:${tagsVersion}`,
  )

  if (detail.state.status === 'loading') return <SkeletonRows rows={2} label="Opening the card" />
  if (detail.state.status === 'error') {
    return <LoadError message={detail.state.message} onRetry={detail.reload} />
  }
  const data = detail.state.data
  const perCopy = Math.round(data.totalCards / Math.max(group.copies, 1))

  const toggleCard = (line: CardLine) => {
    const off = line.state !== 'suspended'
    onAct(
      setCardsOff(api, [line.id], off).then((states) => {
        const cards = data.cards.map((each) =>
          each.id === line.id
            ? { ...each, state: states[String(line.id)] ?? each.state, due: off ? false : each.due }
            : each,
        )
        detail.set({ ...data, cards })
        if (cards.length === group.cardIds.length) {
          const totals: Partial<Record<CardState, number>> = {}
          for (const each of cards) totals[each.state] = (totals[each.state] ?? 0) + 1
          onChange({ ...group, states: totals, due: cards.filter((each) => each.due).length })
        }
      }),
    )
  }

  const changeTags = (add: string[], remove: string[]) =>
    onAct(
      api.editTags(noteIds, add, remove).then((reply) => {
        detail.set({ ...data, tags: reply.tags })
        onTagsChange()
      }),
    )

  return (
    <>
      {group.image !== null && (
        <img className="ls-card-image" src={encodeURIComponent(group.image)} alt="" />
      )}
      <p className="ls-overline">What it is</p>
      <p className="ls-card-shape">
        {shapeLabel(data.shape, perCopy)}
        {group.copies > 1 && ` · ${group.copies} copies`}
        {data.noteType !== '' && <span className="ls-row-meta"> · Note type: {data.noteType}</span>}
      </p>
      <Sides group={group} shape={data.shape} />
      {(data.cards.length > 1 || data.shape === 'cloze' || data.shape === 'picture') && (
        <CardLines data={data} shape={data.shape} busy={busy} onToggle={toggleCard} />
      )}
      <Tags tags={data.tags} busy={busy} onChange={changeTags} />
      {data.decks.length > 0 && (
        <p className="ls-row-meta">In {data.decks.map((deck) => deckPath(deck)).join('; ')}</p>
      )}
    </>
  )
}

function Sides({ group, shape }: { group: CardGroup; shape: GroupShape }) {
  if (shape === 'picture') {
    return group.question === '' ? null : <p className="ls-card-answer">{group.question}</p>
  }
  const front = shape === 'cloze' ? 'Text' : 'Front'
  const back = shape === 'cloze' ? 'Extra' : 'Back'
  return (
    <dl className="ls-sides">
      <dt>{front}</dt>
      <dd>{group.question || 'Empty'}</dd>
      {(shape !== 'cloze' || group.answer !== '') && (
        <>
          <dt>{back}</dt>
          <dd>{group.answer || 'Empty'}</dd>
        </>
      )}
    </dl>
  )
}

function CardLines({
  data,
  shape,
  busy,
  onToggle,
}: {
  data: GroupDetail
  shape: GroupShape
  busy: boolean
  onToggle: (line: CardLine) => void
}) {
  const what = shape === 'picture' ? 'Label' : shape === 'cloze' ? 'Blank' : 'Card'
  return (
    <>
      <p className="ls-overline">{count(data.totalCards, 'card', 'cards')} inside</p>
      <ul className="ls-card-lines">
        {data.cards.map((line, index) => {
          const name = line.label === '' ? `${what} ${index + 1}` : line.label
          const off = line.state === 'suspended'
          return (
            <li key={line.id} className={off ? 'ls-off' : undefined}>
              <span className="ls-line-label">{name}</span>
              <span className={`ls-chip ls-chip-${line.due ? 'due' : line.state}`}>
                {line.due ? 'Due' : STATE_LABELS[line.state]}
              </span>
              <button
                type="button"
                className="ls-btn ls-btn-ghost ls-btn-small"
                disabled={busy}
                aria-label={`${off ? 'Turn on' : 'Turn off'} ${name}`}
                onClick={() => onToggle(line)}
              >
                {off ? 'Turn on' : 'Turn off'}
              </button>
            </li>
          )
        })}
      </ul>
      {data.totalCards > data.cards.length && (
        <p className="ls-hint">
          Showing the first {data.cards.length}. Edit in Anki lists them all.
        </p>
      )}
    </>
  )
}

function Tags({
  tags,
  busy,
  onChange,
}: {
  tags: string[]
  busy: boolean
  onChange: (add: string[], remove: string[]) => void
}) {
  const [draft, setDraft] = useState('')
  const inputId = useId()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const name = draft.trim()
    if (name === '') return
    onChange([name], [])
    setDraft('')
  }
  return (
    <>
      <p className="ls-overline">Tags</p>
      {tags.length > 0 && (
        <ul className="ls-tag-list" aria-label="Tags on this card">
          {tags.map((tag) => (
            <li key={tag} className="ls-tag-chip">
              <span>{tagPath(tag)}</span>
              <button
                type="button"
                disabled={busy}
                aria-label={`Remove tag ${tagPath(tag)}`}
                onClick={() => onChange([], [tag])}
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="ls-tag-form" onSubmit={submit}>
        <label className="ls-visually-hidden" htmlFor={inputId}>
          Add a tag
        </label>
        <input
          id={inputId}
          className="ls-input"
          placeholder="Add a tag, e.g. High yield"
          value={draft}
          maxLength={100}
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
    </>
  )
}
