import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

/**
 * The width an element has on screen, kept current as the window changes. It
 * is 0 where the browser can't measure (tests), so layouts fall back to one column.
 */
export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const node = ref.current
    if (node === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect
      if (box !== undefined) setWidth(Math.round(box.width))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

const matches = (query: string): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia(query).matches

/** Whether a media query holds now, kept current as the window changes. */
export function useMedia(query: string): boolean {
  const [holds, setHolds] = useState(() => matches(query))
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const list = window.matchMedia(query)
    const update = () => setHolds(list.matches)
    update()
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [query])
  return holds
}

/**
 * A switch's state as the user last set it, until fresh data arrives. The
 * switch moves the moment it is pressed; `stamp` describes the data it was
 * pressed on, and once the data changes the real state shows again.
 */
export function usePending<T>(actual: T, stamp: string) {
  const [pending, setPending] = useState<{ value: T; stamp: string } | null>(null)
  // Once fresh data has arrived the press is settled for good: forget it, so data
  // that later returns to the same counts (an Undo) shows as it is.
  useEffect(() => {
    setPending((previous) => (previous !== null && previous.stamp !== stamp ? null : previous))
  }, [stamp])
  const waiting = pending !== null && pending.stamp === stamp
  return {
    shown: waiting ? pending.value : actual,
    waiting,
    start: (value: T) => setPending({ value, stamp }),
    clear: () => setPending(null),
  }
}
