import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Icon, type IconName } from './Icon'

export interface MenuItem {
  key: string
  label: string
  icon?: IconName
  /** The key that does the same thing from the list, shown at the right: "S", "Del". */
  hint?: string
  /** Removes something; drawn in the warning colour and kept last. */
  danger?: boolean
  disabled?: boolean
  /** Starts a new group: a rule is drawn above it. */
  separated?: boolean
  onSelect: () => void
}

export interface MenuPoint {
  x: number
  y: number
}

const EDGE = 8

/**
 * A right-click menu: opens at a point, kept inside the window. Arrow keys
 * move, Enter chooses, Escape or a click anywhere else closes. The opener
 * decides where focus goes back to in `onClose`.
 */
export function Menu({
  label,
  title,
  items,
  at,
  onClose,
}: {
  /** What the menu acts on, for screen readers: "Actions for 3 selected". */
  label: string
  /** The same, shown as the menu's first line. */
  title?: string
  items: readonly MenuItem[]
  at: MenuPoint
  onClose: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState(at)

  // Measured before paint, so a menu opened near an edge never flashes outside the window.
  useLayoutEffect(() => {
    const node = box.current
    if (node === null) return
    const { width, height } = node.getBoundingClientRect()
    setPosition({
      x: Math.max(EDGE, Math.min(at.x, window.innerWidth - width - EDGE)),
      y: Math.max(EDGE, Math.min(at.y, window.innerHeight - height - EDGE)),
    })
    node.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }, [at.x, at.y])

  useEffect(() => {
    const outside = (event: Event) => {
      if (event.target instanceof Node && box.current?.contains(event.target)) return
      onClose()
    }
    // Capture, so a click that would also open another row's menu closes this one first.
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', onClose)
    window.addEventListener('blur', onClose)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [
      ...(box.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []),
    ]
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const go = (index: number) => {
      event.preventDefault()
      buttons[(index + buttons.length) % buttons.length]?.focus()
    }
    if (event.key === 'ArrowDown') go(current + 1)
    else if (event.key === 'ArrowUp') go(current - 1)
    else if (event.key === 'Home') go(0)
    else if (event.key === 'End') go(buttons.length - 1)
    else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      onClose()
    }
    // A key meant for the menu must not also act on the row behind it.
    event.stopPropagation()
  }

  return (
    <div
      ref={box}
      className="ls-menu"
      role="menu"
      aria-label={label}
      style={{ left: position.x, top: position.y }}
      onKeyDown={move}
      onContextMenu={(event) => event.preventDefault()}
    >
      {title !== undefined && <p className="ls-menu-title">{title}</p>}
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={`ls-menu-item${item.danger ? ' ls-menu-danger' : ''}${item.separated ? ' ls-menu-separated' : ''}`}
          disabled={item.disabled}
          onClick={() => {
            onClose()
            item.onSelect()
          }}
        >
          <span className="ls-menu-icon">
            {item.icon !== undefined && <Icon name={item.icon} />}
          </span>
          <span className="ls-menu-label">{item.label}</span>
          {item.hint !== undefined && (
            <kbd className="ls-menu-hint" aria-hidden="true">
              {item.hint}
            </kbd>
          )}
        </button>
      ))}
    </div>
  )
}
