import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, test } from 'vitest'
import { DeckPicker, matchDecks } from './DeckPicker'

const decks = [
  { id: 1, name: 'Anatomy' },
  { id: 2, name: 'Anatomy::2 - MSK/I - Musculoskeletal::01_-_Back' },
  { id: 3, name: 'Anatomy::2 - MSK/I - Musculoskeletal::02_-_Shoulder' },
  { id: 4, name: 'Korean' },
]

function Harness({ allLabel = null }: { allLabel?: string | null }) {
  const [value, setValue] = useState<number | null>(allLabel === null ? 1 : null)
  return (
    <>
      <DeckPicker
        label="Deck"
        decks={decks}
        value={value}
        allLabel={allLabel}
        onChange={setValue}
      />
      <output>{String(value)}</output>
    </>
  )
}

describe('matchDecks', () => {
  test('every typed word must appear in the readable path', () => {
    expect(matchDecks(decks, 'msk back').map((deck) => deck.id)).toEqual([2])
    expect(matchDecks(decks, 'ANATOMY').map((deck) => deck.id)).toEqual([1, 2, 3])
    expect(matchDecks(decks, '  ')).toHaveLength(4)
    expect(matchDecks(decks, 'cardio')).toEqual([])
  })
})

describe('DeckPicker', () => {
  test('shows the chosen deck as a readable path', () => {
    render(<Harness />)
    expect(screen.getByRole('combobox', { name: 'Deck' })).toHaveValue('Anatomy')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  test('arrow keys move through matches and Enter chooses', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const box = screen.getByRole('combobox', { name: 'Deck' })
    await user.click(box)
    expect(box).toHaveAttribute('aria-expanded', 'true')
    await user.type(box, 'anatomy')
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(box.getAttribute('aria-activedescendant')).toMatch(/-2$/)
    await user.keyboard('{Enter}')
    expect(screen.getByRole('status')).toHaveTextContent('3')
    expect(box).toHaveValue('Anatomy › MSK/I › Shoulder')
    expect(box).toHaveAttribute('aria-expanded', 'false')
  })

  test('Escape closes without changing the choice', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const box = screen.getByRole('combobox', { name: 'Deck' })
    await user.click(box)
    await user.type(box, 'korean{Escape}')
    expect(screen.getByRole('status')).toHaveTextContent('1')
    expect(box).toHaveValue('Anatomy')
  })

  test('a click on an option chooses it', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('combobox', { name: 'Deck' }))
    await user.click(screen.getByRole('option', { name: 'Korean' }))
    expect(screen.getByRole('status')).toHaveTextContent('4')
  })

  test('with an "all" option, clearing the choice is the first option', async () => {
    const user = userEvent.setup()
    render(<Harness allLabel="All decks" />)
    const box = screen.getByRole('combobox', { name: 'Deck' })
    expect(box).toHaveValue('All decks')
    await user.click(box)
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('All decks')
  })

  test('no match says so', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const box = screen.getByRole('combobox', { name: 'Deck' })
    await user.click(box)
    await user.type(box, 'cardio')
    expect(screen.getByText('No deck matches.')).toBeInTheDocument()
  })
})
