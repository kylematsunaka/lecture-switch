import { useCallback, useEffect, useState } from 'react'

/** One state value, so loading, failed and loaded can never show at once. */
export type Loaded<T> =
  { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T }

export interface Load<T> {
  state: Loaded<T>
  reload: () => void
  /** Replace the loaded data in place, without a loading flash. */
  set: (data: T) => void
}

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong.'

/**
 * Run `load` when `key` changes (and on reload), dropping answers that arrive
 * after a newer request started, so a slow early search can't overwrite a
 * later one. `load` must be stable for a given key.
 */
export function useLoad<T>(load: () => Promise<T>, key: string): Load<T> {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    setState((previous) => (previous.status === 'ready' ? previous : { status: 'loading' }))
    load().then(
      (data) => {
        if (current) setState({ status: 'ready', data })
      },
      (error: unknown) => {
        if (current) setState({ status: 'error', message: errorMessage(error) })
      },
    )
    return () => {
      current = false
    }
    // `load` is keyed by `key`; listing it would rerun on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt])

  const reload = useCallback(() => setAttempt((count) => count + 1), [])
  const set = useCallback((data: T) => setState({ status: 'ready', data }), [])
  return { state, reload, set }
}
