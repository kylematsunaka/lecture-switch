/**
 * Requests from the screen to Python, over Anki's `pycmd` bridge.
 *
 * Python answers a read at once through pycmd's callback. An undoable change
 * runs as a background operation, so its first answer is `{ok: true, pending:
 * true}` and the real one arrives later through `window.lectureSwitch.reply`.
 * Both paths settle the same promise.
 */

export const PREFIX = 'lecture-switch:'

/** Something that can carry a message to Python and hand back its first answer. */
export interface Transport {
  send(message: string, onAnswer: (answer: unknown) => void): void
}

export class BridgeFailure extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'BridgeFailure'
    this.code = code
  }
}

interface Waiting {
  resolve: (data: unknown) => void
  reject: (error: Error) => void
}

export interface Bridge {
  call<T>(type: string, args?: Record<string, unknown>): Promise<T>
  reply(id: number, answer: unknown): void
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function createBridge(transport: Transport): Bridge {
  let nextId = 1
  const waiting = new Map<number, Waiting>()

  function reply(id: number, answer: unknown): void {
    const entry = waiting.get(id)
    if (entry === undefined) return // already settled, or not ours
    waiting.delete(id)
    if (!isRecord(answer) || typeof answer.ok !== 'boolean') {
      entry.reject(new BridgeFailure('protocol', 'Anki sent an answer this screen cannot read.'))
    } else if (answer.ok) {
      entry.resolve(isRecord(answer.data) ? answer.data : {})
    } else {
      const code = typeof answer.code === 'string' ? answer.code : 'unknown'
      const message = typeof answer.error === 'string' ? answer.error : 'Something went wrong.'
      entry.reject(new BridgeFailure(code, message))
    }
  }

  function call<T>(type: string, args: Record<string, unknown> = {}): Promise<T> {
    const id = nextId
    nextId += 1
    return new Promise<T>((resolve, reject) => {
      waiting.set(id, { resolve: (data) => resolve(data as T), reject })
      transport.send(PREFIX + JSON.stringify({ id, type, args }), (answer) => {
        // An operation answers again later, through reply().
        if (isRecord(answer) && answer.pending === true) return
        reply(id, answer)
      })
    })
  }

  return { call, reply }
}

export type Pycmd = (message: string, callback: (answer: unknown) => void) => void

/** How long to wait for Anki's bridge before giving up: 200 tries, 25 ms apart. */
export const PYCMD_TRIES = 200
export const PYCMD_WAIT_MS = 25

const windowPycmd = (): Pycmd | undefined => (window as unknown as { pycmd?: Pycmd }).pycmd

/**
 * The transport inside Anki. Anki defines `pycmd` only after the page's
 * channel to Python connects, which can be after this screen's first
 * request, so a send waits for it, up to about five seconds.
 */
export function ankiTransport(
  lookup: () => Pycmd | undefined = windowPycmd,
  wait: (retry: () => void, ms: number) => void = (retry, ms) => window.setTimeout(retry, ms),
): Transport {
  return {
    send(message, onAnswer) {
      const attempt = (triesLeft: number) => {
        const pycmd = lookup()
        if (typeof pycmd === 'function') {
          pycmd(message, onAnswer)
        } else if (triesLeft <= 1) {
          onAnswer({
            ok: false,
            code: 'bridge',
            error: 'Anki did not connect to this screen. Use Tools › Reload Lecture Switch screen.',
          })
        } else {
          wait(() => attempt(triesLeft - 1), PYCMD_WAIT_MS)
        }
      }
      attempt(PYCMD_TRIES)
    },
  }
}
