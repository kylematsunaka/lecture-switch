import { describe, expect, test, vi } from 'vitest'
import {
  ankiTransport,
  BridgeFailure,
  createBridge,
  PREFIX,
  PYCMD_TRIES,
  type Pycmd,
  type Transport,
} from './bridge'

interface Sent {
  message: string
  onAnswer: (answer: unknown) => void
}

function recordingTransport(): { transport: Transport; sent: Sent[] } {
  const sent: Sent[] = []
  return { transport: { send: (message, onAnswer) => sent.push({ message, onAnswer }) }, sent }
}

const decode = (message: string): unknown => JSON.parse(message.slice(PREFIX.length))

describe('createBridge', () => {
  test('a read resolves with the data in its first answer', async () => {
    const { transport, sent } = recordingTransport()
    const bridge = createBridge(transport)
    const answer = bridge.call('home', { x: 1 })
    expect(decode(sent[0]!.message)).toEqual({ id: 1, type: 'home', args: { x: 1 } })
    sent[0]!.onAnswer({ ok: true, data: { decks: [] } })
    await expect(answer).resolves.toEqual({ decks: [] })
  })

  test('an operation resolves when Python replies later', async () => {
    const { transport, sent } = recordingTransport()
    const bridge = createBridge(transport)
    const answer = bridge.call('addCard')
    sent[0]!.onAnswer({ ok: true, pending: true })
    bridge.reply(1, { ok: true, data: { noteId: 5 } })
    await expect(answer).resolves.toEqual({ noteId: 5 })
  })

  test('a failure rejects with its code and message', async () => {
    const { transport, sent } = recordingTransport()
    const answer = createBridge(transport).call('addCard')
    sent[0]!.onAnswer({ ok: false, code: 'duplicate', error: 'Already exists.' })
    await expect(answer).rejects.toEqual(new BridgeFailure('duplicate', 'Already exists.'))
  })

  test('an answer it cannot read rejects instead of hanging', async () => {
    const { transport, sent } = recordingTransport()
    const answer = createBridge(transport).call('home')
    sent[0]!.onAnswer('nonsense')
    await expect(answer).rejects.toMatchObject({ code: 'protocol' })
  })

  test('replies for unknown or settled requests are ignored', async () => {
    const { transport, sent } = recordingTransport()
    const bridge = createBridge(transport)
    const answer = bridge.call('home')
    bridge.reply(99, { ok: true, data: { wrong: true } })
    sent[0]!.onAnswer({ ok: true, data: { right: true } })
    bridge.reply(1, { ok: true, data: { late: true } })
    await expect(answer).resolves.toEqual({ right: true })
  })

  test('each request gets its own id', () => {
    const { transport, sent } = recordingTransport()
    const bridge = createBridge(transport)
    void bridge.call('home')
    void bridge.call('decks')
    expect(sent.map((each) => (decode(each.message) as { id: number }).id)).toEqual([1, 2])
  })
})

describe('ankiTransport', () => {
  test('waits for Anki to define pycmd, then sends once', () => {
    const pycmd = vi.fn<Pycmd>()
    const lookups = [undefined, undefined, pycmd]
    const transport = ankiTransport(
      () => lookups.shift(),
      (retry) => retry(),
    )
    const onAnswer = vi.fn()
    transport.send('lecture-switch:{}', onAnswer)
    expect(pycmd).toHaveBeenCalledTimes(1)
    expect(pycmd).toHaveBeenCalledWith('lecture-switch:{}', onAnswer)
    expect(onAnswer).not.toHaveBeenCalled()
  })

  test('gives up with a fix after a bounded wait', () => {
    const wait = vi.fn((retry: () => void) => retry())
    const onAnswer = vi.fn()
    ankiTransport(() => undefined, wait).send('m', onAnswer)
    expect(wait).toHaveBeenCalledTimes(PYCMD_TRIES - 1)
    expect(onAnswer).toHaveBeenCalledTimes(1)
    const answer = onAnswer.mock.calls[0]?.[0] as { ok: boolean; code: string; error: string }
    expect(answer).toMatchObject({ ok: false, code: 'bridge' })
    expect(answer.error).toMatch(/Reload Lecture Switch screen/)
  })
})
