import { useState, type FormEvent } from 'react'
import type { Api } from '../api'
import { deckLabel } from '../format'
import { LoadError, Message, Segmented, SkeletonRows, type Choice } from '../controls'
import { Icon } from '../Icon'
import type { Prefs } from '../storage'
import type { CardResults, CardStateFilter, CardSummary, DecksData } from '../types'
import { errorMessage, useLoad } from '../useLoad'

const PAGE = 50
const MAX_SHOWN = 200

const STATE_CHOICES: readonly Choice<CardStateFilter>[] = [
  { value: 'all', label: 'All' },
  { value: 'due', label: 'Due' },
  { value: 'new', label: 'New' },
  { value: 'suspended', label: 'Suspended' },
]

const STATE_LABELS: Record<CardSummary['state'], string> = {
  new: 'New',
  learning: 'Learning',
  review: 'Review',
  suspended: 'Suspended',
  buried: 'Buried',
}

type Query = Prefs['search']

/** The Cards tab's one job: find a card and act on it. */
export function CardsTab({
  api,
  query,
  onQueryChange,
}: {
  api: Api
  query: Query
  onQueryChange: (query: Query) => void
}) {
  const [draft, setDraft] = useState(query.text)
  const [limit, setLimit] = useState(PAGE)
  const decks = useLoad(() => api.decks(), 'decks')
  const searchKey = JSON.stringify([query, limit])
  const results = useLoad(() => api.searchCards({ ...query, limit }), searchKey)

  const change = (next: Query) => {
    setLimit(PAGE)
    onQueryChange(next)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    change({ ...query, text: draft.trim() })
  }

  return (
    <>
      <h1 className="ls-h1">Cards</h1>
      <form role="search" className="ls-search" onSubmit={submit}>
        <label className="ls-label" htmlFor="ls-card-search">
          Search cards
        </label>
        <div className="ls-search-row">
          <input
            id="ls-card-search"
            className="ls-input"
            type="search"
            placeholder="e.g. brachial plexus"
            value={draft}
            maxLength={200}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button type="submit" className="ls-btn ls-btn-primary">
            <Icon name="search" />
            Search
          </button>
        </div>
      </form>
      <div className="ls-filters">
        <Segmented
          legend="Show"
          options={STATE_CHOICES}
          value={query.state}
          onChange={(state) => change({ ...query, state })}
        />
        <DeckFilter
          decks={decks.state.status === 'ready' ? decks.state.data : null}
          value={query.deckId}
          onChange={(deckId) => change({ ...query, deckId })}
        />
      </div>
      {results.state.status === 'loading' && <SkeletonRows rows={5} label="Searching" />}
      {results.state.status === 'error' && (
        <LoadError message={results.state.message} onRetry={results.reload} />
      )}
      {results.state.status === 'ready' && (
        <Results
          api={api}
          results={results.state.data}
          limit={limit}
          onShowMore={() => setLimit(Math.min(limit + PAGE, MAX_SHOWN))}
          onCardChange={(card) => {
            if (results.state.status !== 'ready') return
            const data = results.state.data
            results.set({
              ...data,
              cards: data.cards.map((each) => (each.cardId === card.cardId ? card : each)),
            })
          }}
        />
      )}
    </>
  )
}

function DeckFilter({
  decks,
  value,
  onChange,
}: {
  decks: DecksData | null
  value: number | null
  onChange: (deckId: number | null) => void
}) {
  return (
    <div className="ls-field ls-field-inline">
      <label className="ls-label" htmlFor="ls-card-deck">
        Deck
      </label>
      <select
        id="ls-card-deck"
        className="ls-input"
        value={value ?? ''}
        onChange={(event) =>
          onChange(event.target.value === '' ? null : Number(event.target.value))
        }
      >
        <option value="">All decks</option>
        {decks?.decks.map((deck) => (
          <option key={deck.id} value={deck.id}>
            {deckLabel(deck.name)}
          </option>
        ))}
      </select>
    </div>
  )
}

function Results({
  api,
  results,
  limit,
  onShowMore,
  onCardChange,
}: {
  api: Api
  results: CardResults
  limit: number
  onShowMore: () => void
  onCardChange: (card: CardSummary) => void
}) {
  const [openId, setOpenId] = useState<number | null>(null)
  const shown = results.cards.length

  if (results.total === 0) {
    return (
      <p className="ls-empty" role="status">
        No cards match. Clear the search or choose All decks.
      </p>
    )
  }
  return (
    <section aria-label="Results">
      <p className="ls-result-count" role="status">
        {shown === results.total ? (
          <>
            <span className="ls-num">{results.total}</span> {results.total === 1 ? 'card' : 'cards'}
          </>
        ) : (
          <>
            Showing <span className="ls-num">{shown}</span> of{' '}
            <span className="ls-num">{results.total}</span> cards
          </>
        )}
      </p>
      <ul className="ls-list">
        {results.cards.map((card) => (
          <CardRow
            key={card.cardId}
            api={api}
            card={card}
            open={openId === card.cardId}
            onToggle={() => setOpenId(openId === card.cardId ? null : card.cardId)}
            onChange={onCardChange}
          />
        ))}
      </ul>
      {shown < results.total &&
        (limit < MAX_SHOWN ? (
          <button type="button" className="ls-btn ls-btn-secondary" onClick={onShowMore}>
            Show {Math.min(PAGE, results.total - shown)} more
          </button>
        ) : (
          <p className="ls-hint">
            Showing the first {MAX_SHOWN}. Narrow the search to see the rest.
          </p>
        ))}
    </section>
  )
}

function CardRow({
  api,
  card,
  open,
  onToggle,
  onChange,
}: {
  api: Api
  card: CardSummary
  open: boolean
  onToggle: () => void
  onChange: (card: CardSummary) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const suspended = card.state === 'suspended'
  const detailId = `ls-card-${card.cardId}`

  const toggleSuspended = () => {
    setBusy(true)
    setError(null)
    api
      .setSuspended([card.cardId], !suspended)
      .then((reply) => {
        const states = (reply as { states?: Record<string, CardSummary['state']> }).states
        onChange({ ...card, state: states?.[String(card.cardId)] ?? card.state })
      })
      .catch((failure: unknown) => setError(errorMessage(failure)))
      .finally(() => setBusy(false))
  }

  return (
    <li className="ls-row ls-card-row">
      <button
        type="button"
        className="ls-card-summary"
        aria-expanded={open}
        aria-controls={detailId}
        onClick={onToggle}
      >
        {card.image !== null && (
          <img className="ls-thumb" src={encodeURIComponent(card.image)} alt="" loading="lazy" />
        )}
        <span className="ls-card-text">
          <span className="ls-card-question">{card.question || 'Picture only'}</span>
          <span className="ls-row-meta">{deckLabel(card.deck)}</span>
        </span>
        <span className={`ls-chip ls-chip-${card.state}`}>{STATE_LABELS[card.state]}</span>
      </button>
      <div id={detailId} className="ls-card-detail" hidden={!open}>
        <p className="ls-overline">Answer</p>
        <p className="ls-card-answer">{card.answer || 'No answer text'}</p>
        <div className="ls-actions">
          <button
            type="button"
            className="ls-btn ls-btn-secondary ls-btn-small"
            disabled={busy}
            onClick={toggleSuspended}
          >
            <Icon name={suspended ? 'play' : 'pause'} />
            {suspended ? 'Unsuspend' : 'Suspend'}
          </button>
          <button
            type="button"
            className="ls-btn ls-btn-ghost ls-btn-small"
            onClick={() => {
              api
                .openBrowser(card.noteId)
                .catch((failure: unknown) => setError(errorMessage(failure)))
            }}
          >
            <Icon name="edit" />
            Edit in Anki
          </button>
        </div>
        {error !== null && <Message tone="error">{error}</Message>}
      </div>
    </li>
  )
}
