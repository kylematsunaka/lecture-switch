import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, test } from 'vitest'
import type { Api } from '../api'
import { spyApi } from '../test/support'
import type { CardKind } from '../types'
import { AddTab } from './AddTab'

function Harness({ api, kind: initialKind = 'basic' }: { api: Api; kind?: CardKind }) {
  const [kind, setKind] = useState<CardKind>(initialKind)
  const [deckId, setDeckId] = useState<number | null>(null)
  return (
    <AddTab api={api} kind={kind} deckId={deckId} onKindChange={setKind} onDeckChange={setDeckId} />
  )
}

describe('AddTab', () => {
  test('adds a question-and-answer card to the chosen deck and gets ready for the next', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    const question = await screen.findByLabelText('Question')
    await user.type(question, 'Roots of the axillary nerve')
    await user.type(screen.getByLabelText('Answer'), 'C5, C6')
    await user.click(screen.getByRole('button', { name: 'Add card' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Added to USU Official Anatomy Deck.',
    )
    expect(api.addCard).toHaveBeenCalledWith({
      kind: 'basic',
      deckId: 10,
      front: 'Roots of the axillary nerve',
      back: 'C5, C6',
      tags: '',
      allowDuplicate: false,
    })
    expect(question).toHaveValue('')
    expect(screen.getByLabelText('Answer')).toHaveValue('')
    expect(question).toHaveFocus()
  })

  test('an empty question is caught before anything is sent', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    await user.click(await screen.findByRole('button', { name: 'Add card' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Write the question first.')
    expect(api.addCard).not.toHaveBeenCalled()
  })

  test('a duplicate asks before adding it anyway', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    await user.type(await screen.findByLabelText('Question'), 'Roots of the brachial plexus')
    await user.click(screen.getByRole('button', { name: 'Add card' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('already exists')
    await user.click(screen.getByRole('button', { name: 'Add anyway' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Added to')
    expect(api.addCard).toHaveBeenLastCalledWith(expect.objectContaining({ allowDuplicate: true }))
  })

  test('fill in the blank: select words, hide them, and see the card it makes', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    await user.click(await screen.findByRole('radio', { name: 'Fill in the blank' }))
    const text = screen.getByLabelText<HTMLTextAreaElement>('Text')
    await user.type(text, 'Deltoid abducts the arm')
    text.setSelectionRange(0, 7)
    await user.click(screen.getByRole('button', { name: 'Hide selected words' }))
    expect(text).toHaveValue('{{c1::Deltoid}} abducts the arm')
    expect(screen.getByText('1 card')).toBeInTheDocument()
    expect(screen.getByText('[...] abducts the arm')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add card' }))
    expect(api.addCard).toHaveBeenCalledWith(expect.objectContaining({ kind: 'cloze' }))
  })

  test('fill in the blank with nothing hidden says how to hide words', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} kind="cloze" />)
    await user.type(await screen.findByLabelText('Text'), 'Deltoid abducts the arm')
    await user.click(screen.getByRole('button', { name: 'Add card' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Hide selected words')
    expect(api.addCard).not.toHaveBeenCalled()
  })

  test('hiding with no selection asks for one', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} kind="cloze" />)
    const text = await screen.findByLabelText<HTMLTextAreaElement>('Text')
    await user.type(text, 'Deltoid')
    text.setSelectionRange(7, 7)
    await user.click(screen.getByRole('button', { name: 'Hide selected words' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Select the words to hide first.')
    expect(text).toHaveValue('Deltoid')
  })

  test('Cmd or Ctrl+Enter adds from inside a text box', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    await user.type(await screen.findByLabelText('Question'), 'Quick card')
    await user.keyboard('{Control>}{Enter}{/Control}')
    expect(api.addCard).toHaveBeenCalledWith(expect.objectContaining({ front: 'Quick card' }))
  })
})
