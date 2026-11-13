import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, test, vi } from 'vitest'
import type { Api } from '../api'
import type { LoadedPicture } from '../picture'
import { rememberDeck } from '../storage'
import { spyApi } from '../test/support'
import type { CardKind, PictureSide } from '../types'
import { AddTab } from './AddTab'

// jsdom can't decode or draw images, so loading and saving a picture are faked;
// picture.test.ts and the browser preview cover the real ones.
vi.mock('../picture', async (original) => ({
  ...(await original<typeof import('../picture')>()),
  loadPicture: vi.fn((file: File): Promise<LoadedPicture> =>
    Promise.resolve({
      image: {} as CanvasImageSource,
      width: 800,
      height: 600,
      mime: 'image/png',
      name: file.name,
    }),
  ),
  exportPicture: vi.fn(() => ({ data: 'iVBORw0KGgo=', mime: 'image/png' as const })),
}))

function Harness({
  api,
  kind: initialKind = 'basic',
  recent: initialRecent = [],
}: {
  api: Api
  kind?: CardKind
  recent?: number[]
}) {
  const [kind, setKind] = useState<CardKind>(initialKind)
  const [deckId, setDeckId] = useState<number | null>(null)
  const [recent, setRecent] = useState<number[]>(initialRecent)
  const [side, setSide] = useState<PictureSide>('front')
  return (
    <AddTab
      api={api}
      kind={kind}
      deckId={deckId}
      recentDecks={recent}
      pictureSide={side}
      onKindChange={setKind}
      onDeckChange={setDeckId}
      onPictureSideChange={setSide}
      onAdded={(id) => setRecent((previous) => rememberDeck(previous, id))}
    />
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
      picture: null,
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

  test('the deck is found by typing part of its name', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    const deck = await screen.findByRole('combobox', { name: 'Deck' })
    expect(deck).toHaveValue('USU Official Anatomy Deck')
    await user.click(deck)
    await user.type(deck, 'back')
    const options = screen.getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([
      'USU Official Anatomy Deck › MSK/I › Anatomy - cadaver (USUHS) ›Back',
    ])
    await user.keyboard('{Enter}')
    expect(deck).toHaveValue('USU Official Anatomy Deck › MSK/I › Anatomy - cadaver (USUHS) › Back')
    await user.type(screen.getByLabelText('Question'), 'Name the muscle')
    await user.click(screen.getByRole('button', { name: 'Add card' }))
    expect(api.addCard).toHaveBeenCalledWith(expect.objectContaining({ deckId: 15 }))
  })

  test('the last decks used are one click away', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} recent={[30]} />)
    const recent = await screen.findByRole('group', { name: 'Recent decks' })
    await user.click(within(recent).getByRole('button', { name: 'MSK Week 1' }))
    expect(screen.getByRole('combobox', { name: 'Deck' })).toHaveValue('MSK Week 1')
    expect(within(recent).getByRole('button', { name: 'MSK Week 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('a chosen picture opens the labeling tools and is sent with the card', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<Harness api={api} />)
    const file = new File(['png'], 'back.png', { type: 'image/png' })
    await user.upload(await screen.findByLabelText('Picture file'), file)
    expect(await screen.findByRole('img', { name: 'back.png, 0 marks' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Label' })).toBeChecked()
    await user.type(screen.getByLabelText('Caption (optional)'), 'Posterior view')
    await user.click(screen.getByRole('radio', { name: 'With the answer' }))
    await user.type(screen.getByLabelText('Question'), 'Name the labeled muscle')
    await user.click(screen.getByRole('button', { name: 'Add card' }))
    expect(api.addCard).toHaveBeenCalledWith(
      expect.objectContaining({
        picture: {
          data: 'iVBORw0KGgo=',
          mime: 'image/png',
          side: 'back',
          caption: 'Posterior view',
        },
      }),
    )
    // Ready for the next card: the picture is gone with the text.
    expect(await screen.findByRole('button', { name: 'Choose a picture' })).toBeInTheDocument()
  })

  test('a pasted screenshot becomes the picture', async () => {
    render(<Harness api={spyApi()} />)
    const question = await screen.findByLabelText('Question')
    const file = new File(['png'], 'screenshot.png', { type: 'image/png' })
    fireEvent.paste(question, { clipboardData: { files: [file] } })
    expect(await screen.findByRole('img', { name: 'screenshot.png, 0 marks' })).toBeInTheDocument()
  })

  test('Remove picture takes it back off the card', async () => {
    const user = userEvent.setup()
    render(<Harness api={spyApi()} />)
    const file = new File(['png'], 'back.png', { type: 'image/png' })
    await user.upload(await screen.findByLabelText('Picture file'), file)
    await user.click(await screen.findByRole('button', { name: 'Remove picture' }))
    expect(screen.queryByRole('img', { name: /back\.png/ })).not.toBeInTheDocument()
  })
})
