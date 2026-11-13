import { useId, useMemo, useState, type KeyboardEvent } from 'react'
import { deckPath, leafName, shortTitle } from './labels'
import type { DeckOption } from './types'

const MAX_OPTIONS = 60

interface PickerOption {
  id: number | null
  path: string
  /** Everything before the last part, shown muted: "USU Anatomy › MSK/I". */
  parent: string
  leaf: string
}

function toOption(deck: DeckOption): PickerOption {
  const path = deckPath(deck.name)
  const leaf = shortTitle(deck.name)
  const parent = deck.name.includes('::')
    ? deckPath(deck.name.slice(0, -leafName(deck.name).length - 2))
    : ''
  return { id: deck.id, path, parent, leaf }
}

/** Decks whose path holds every typed word, in Anki's order. */
export function matchDecks(decks: readonly DeckOption[], query: string): DeckOption[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...decks]
  return decks.filter((deck) => {
    const haystack = `${deckPath(deck.name)} ${deck.name.replace(/_/g, ' ')}`.toLowerCase()
    return words.every((word) => haystack.includes(word))
  })
}

/**
 * A deck chooser for long deck lists: type to narrow, arrows to move, Enter to
 * choose. Recent decks sit above it as one-click chips.
 */
export function DeckPicker({
  label,
  decks,
  value,
  onChange,
  allLabel = null,
  recent = [],
}: {
  label: string
  decks: readonly DeckOption[]
  value: number | null
  onChange: (deckId: number | null) => void
  /** When set, the first option clears the choice under this name ("All decks"). */
  allLabel?: string | null
  recent?: readonly number[]
}) {
  const inputId = useId()
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  const byId = useMemo(() => new Map(decks.map((deck) => [deck.id, deck])), [decks])
  const options = useMemo(() => {
    const matched = matchDecks(decks, query).slice(0, MAX_OPTIONS).map(toOption)
    const all: PickerOption = { id: null, path: allLabel ?? '', parent: '', leaf: allLabel ?? '' }
    return allLabel !== null && query.trim() === '' ? [all, ...matched] : matched
  }, [decks, query, allLabel])
  const hidden =
    matchDecks(decks, query).length - Math.min(MAX_OPTIONS, matchDecks(decks, query).length)

  const selected = value === null ? null : byId.get(value)
  const shown =
    selected === undefined || selected === null ? (allLabel ?? '') : deckPath(selected.name)
  const recentDecks = recent
    .map((id) => byId.get(id))
    .filter((deck): deck is DeckOption => deck !== undefined)

  const choose = (option: PickerOption | undefined) => {
    if (option === undefined) return
    onChange(option.id)
    setOpen(false)
    setQuery('')
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setActive(0)
        return
      }
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((index) => Math.min(Math.max(index + step, 0), Math.max(options.length - 1, 0)))
    } else if (event.key === 'Enter' && open) {
      event.preventDefault()
      choose(options[active])
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
      setQuery('')
    }
  }

  return (
    <div className="ls-field ls-picker">
      <label className="ls-label" htmlFor={inputId}>
        {label}
      </label>
      {recentDecks.length > 0 && (
        <div className="ls-recent" role="group" aria-label="Recent decks">
          {recentDecks.map((deck) => (
            <button
              key={deck.id}
              type="button"
              className="ls-chip-button"
              aria-pressed={deck.id === value}
              title={deckPath(deck.name)}
              onClick={() => onChange(deck.id)}
            >
              {shortTitle(deck.name)}
            </button>
          ))}
        </div>
      )}
      <div className="ls-picker-box">
        <input
          id={inputId}
          className="ls-input"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder="Type to find a deck"
          value={open ? query : shown}
          onFocus={(event) => {
            setOpen(true)
            setQuery('')
            setActive(0)
            event.currentTarget.select()
          }}
          onBlur={() => {
            setOpen(false)
            setQuery('')
          }}
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(0)
            setOpen(true)
          }}
          onKeyDown={onKeyDown}
        />
        {open && (
          <ul id={listId} role="listbox" className="ls-picker-list" aria-label={label}>
            {options.length === 0 && <li className="ls-picker-empty">No deck matches.</li>}
            {options.map((option, index) => (
              <li
                key={option.id ?? 'all'}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={option.id === value}
                className={`ls-picker-option${index === active ? ' ls-active' : ''}`}
                // mousedown, not click: the input's blur would close the list first.
                onMouseDown={(event) => {
                  event.preventDefault()
                  choose(option)
                }}
                onMouseEnter={() => setActive(index)}
              >
                {option.parent !== '' && (
                  <span className="ls-picker-parent">{option.parent} ›</span>
                )}
                <span className="ls-picker-leaf">{option.leaf}</span>
              </li>
            ))}
            {hidden > 0 && (
              <li className="ls-picker-empty">
                {hidden} more. Type more of the name to narrow the list.
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  )
}
