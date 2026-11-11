import { useState } from 'react'
import type { Api } from '../api'
import { LoadError, Message, SkeletonRows } from '../controls'
import { Icon } from '../Icon'
import type { DeckDue, HomeData } from '../types'
import { errorMessage, useLoad } from '../useLoad'

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)

/** The Study tab's one job: start studying what's due. */
export function StudyTab({
  api,
  onAddCard,
  onSeeCards,
}: {
  api: Api
  onAddCard: () => void
  onSeeCards: (deckId: number) => void
}) {
  const home = useLoad(() => api.home(), 'home')
  const [actionError, setActionError] = useState<string | null>(null)

  const run = (action: Promise<unknown>) => {
    setActionError(null)
    action.catch((error: unknown) => setActionError(errorMessage(error)))
  }

  return (
    <>
      <h1 className="ls-h1">Study</h1>
      {actionError !== null && <Message tone="error">{actionError}</Message>}
      {home.state.status === 'loading' && <SkeletonRows rows={4} label="Loading your decks" />}
      {home.state.status === 'error' && (
        <LoadError message={home.state.message} onRetry={home.reload} />
      )}
      {home.state.status === 'ready' &&
        (home.state.data.totalCards === 0 ? (
          <FirstRun onAddCard={onAddCard} onImport={() => run(api.importDeck())} />
        ) : (
          <>
            <Today
              data={home.state.data}
              onStudy={(id) => run(api.study(id))}
              onAddCard={onAddCard}
            />
            <Decks
              decks={home.state.data.decks}
              onStudy={(id) => run(api.study(id))}
              onSeeCards={onSeeCards}
            />
          </>
        ))}
    </>
  )
}

function FirstRun({ onAddCard, onImport }: { onAddCard: () => void; onImport: () => void }) {
  return (
    <section className="ls-card">
      <p className="ls-lead">No cards yet.</p>
      <p>Add your first card, or import a deck you downloaded.</p>
      <div className="ls-actions">
        <button type="button" className="ls-btn ls-btn-primary" onClick={onAddCard}>
          <Icon name="add" />
          Add a card
        </button>
        <button type="button" className="ls-btn ls-btn-secondary" onClick={onImport}>
          <Icon name="upload" />
          Import a deck
        </button>
      </div>
    </section>
  )
}

function Today({
  data,
  onStudy,
  onAddCard,
}: {
  data: HomeData
  onStudy: (deckId: number) => void
  onAddCard: () => void
}) {
  const suggested = data.decks.find((deck) => deck.id === data.suggestedDeckId) ?? null
  const totals = data.decks.reduce(
    (sum, deck) => ({
      new: sum.new + deck.new,
      learning: sum.learning + deck.learning,
      review: sum.review + deck.review,
    }),
    { new: 0, learning: 0, review: 0 },
  )
  const studied =
    data.studiedCards > 0 ? (
      <p className="ls-studied">
        Studied today: <span className="ls-num">{data.studiedCards}</span>{' '}
        {plural(data.studiedCards, 'card', 'cards')} in{' '}
        <span className="ls-num">{data.studiedMinutes}</span> min
      </p>
    ) : null

  if (suggested === null) {
    return (
      <section className="ls-card ls-today" aria-labelledby="ls-today-title">
        <p className="ls-overline" id="ls-today-title">
          Today
        </p>
        <p className="ls-lead">Nothing is due right now.</p>
        {studied}
        <div className="ls-actions">
          <button type="button" className="ls-btn ls-btn-secondary" onClick={onAddCard}>
            <Icon name="add" />
            Add a card
          </button>
        </div>
      </section>
    )
  }

  const elsewhere = data.dueTotal - suggested.due
  return (
    <section className="ls-card ls-today" aria-labelledby="ls-today-title">
      <p className="ls-overline" id="ls-today-title">
        Due today
      </p>
      <p className="ls-due">
        <span className="ls-num ls-num-xl">{data.dueTotal}</span>{' '}
        {plural(data.dueTotal, 'card', 'cards')}
      </p>
      <Counts deck={totals} />
      <div className="ls-actions">
        <button
          type="button"
          className="ls-btn ls-btn-primary"
          onClick={() => onStudy(suggested.id)}
        >
          <Icon name="play" />
          Study {suggested.name}
        </button>
      </div>
      {elsewhere > 0 && (
        <p className="ls-hint">
          <span className="ls-num">{elsewhere}</span> more in other decks below.
        </p>
      )}
      {studied}
    </section>
  )
}

function Counts({ deck }: { deck: Pick<DeckDue, 'new' | 'learning' | 'review'> }) {
  return (
    <p className="ls-counts">
      <span>
        <span className="ls-num">{deck.new}</span> new
      </span>
      <span>
        <span className="ls-num">{deck.learning}</span> learning
      </span>
      <span>
        <span className="ls-num">{deck.review}</span> review
      </span>
    </p>
  )
}

function Decks({
  decks,
  onStudy,
  onSeeCards,
}: {
  decks: DeckDue[]
  onStudy: (deckId: number) => void
  onSeeCards: (deckId: number) => void
}) {
  const due = decks.filter((deck) => deck.due > 0)
  const idle = decks.filter((deck) => deck.due === 0)
  return (
    <section className="ls-section" aria-labelledby="ls-decks-title">
      <h2 className="ls-h2" id="ls-decks-title">
        Decks
      </h2>
      {due.length > 0 && (
        <ul className="ls-list">
          {due.map((deck) => (
            <DeckRow key={deck.id} deck={deck} onStudy={onStudy} onSeeCards={onSeeCards} />
          ))}
        </ul>
      )}
      {idle.length > 0 && (
        <details className="ls-disclosure" open={due.length === 0}>
          <summary>
            {idle.length} {plural(idle.length, 'deck', 'decks')} with nothing due
          </summary>
          <ul className="ls-list">
            {idle.map((deck) => (
              <DeckRow key={deck.id} deck={deck} onStudy={onStudy} onSeeCards={onSeeCards} />
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function DeckRow({
  deck,
  onStudy,
  onSeeCards,
}: {
  deck: DeckDue
  onStudy: (deckId: number) => void
  onSeeCards: (deckId: number) => void
}) {
  return (
    <li className="ls-row">
      <div className="ls-row-main">
        <p className="ls-row-title">{deck.name}</p>
        {deck.due > 0 ? <Counts deck={deck} /> : <p className="ls-row-meta">Nothing due</p>}
        {deck.subdecks > 0 && (
          <p className="ls-row-meta">
            <span className="ls-num">{deck.subdecks}</span>{' '}
            {plural(deck.subdecks, 'subdeck', 'subdecks')}
          </p>
        )}
      </div>
      <div className="ls-row-actions">
        {deck.due > 0 && (
          <button
            type="button"
            className="ls-btn ls-btn-secondary ls-btn-small"
            aria-label={`Study ${deck.name}`}
            onClick={() => onStudy(deck.id)}
          >
            Study
          </button>
        )}
        <button
          type="button"
          className="ls-btn ls-btn-ghost ls-btn-small"
          aria-label={`See cards in ${deck.name}`}
          onClick={() => onSeeCards(deck.id)}
        >
          See cards
        </button>
      </div>
    </li>
  )
}
