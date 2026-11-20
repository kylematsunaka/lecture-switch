import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { Menu, type MenuItem } from './Menu'

const items = (overrides: Partial<Record<string, Partial<MenuItem>>> = {}): MenuItem[] =>
  [
    { key: 'off', label: 'Turn off', hint: 'S', onSelect: vi.fn() },
    { key: 'tags', label: 'Tags…', hint: 'T', separated: true, onSelect: vi.fn() },
    { key: 'busy', label: 'Move to a deck…', disabled: true, onSelect: vi.fn() },
    { key: 'delete', label: 'Delete…', danger: true, separated: true, onSelect: vi.fn() },
  ].map((item) => ({ ...item, ...overrides[item.key] }))

const item = (name: RegExp) => screen.getByRole('menuitem', { name })

describe('Menu', () => {
  test('names what it acts on and puts focus on the first action', () => {
    render(
      <Menu
        label="Actions for Back"
        title="Back"
        items={items()}
        at={{ x: 10, y: 20 }}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByRole('menu', { name: 'Actions for Back' })).toHaveStyle({
      left: '10px',
      top: '20px',
    })
    expect(screen.getByText('Back')).toHaveClass('ls-menu-title')
    expect(item(/^Turn off/)).toHaveFocus()
    expect(item(/^Delete/)).toHaveClass('ls-menu-danger')
  })

  test('arrows move between actions, skipping one that is unavailable', async () => {
    const user = userEvent.setup()
    render(<Menu label="Actions" items={items()} at={{ x: 0, y: 0 }} onClose={vi.fn()} />)
    await user.keyboard('{ArrowDown}')
    expect(item(/^Tags/)).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(item(/^Delete/)).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(item(/^Turn off/)).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(item(/^Delete/)).toHaveFocus()
    await user.keyboard('{Home}')
    expect(item(/^Turn off/)).toHaveFocus()
    await user.keyboard('{End}')
    expect(item(/^Delete/)).toHaveFocus()
  })

  test('choosing an action closes the menu, then does it', async () => {
    const user = userEvent.setup()
    const order: string[] = []
    const onClose = vi.fn(() => order.push('close'))
    const onSelect = vi.fn(() => order.push('select'))
    render(
      <Menu
        label="Actions"
        items={items({ tags: { onSelect } })}
        at={{ x: 0, y: 0 }}
        onClose={onClose}
      />,
    )
    await user.keyboard('{ArrowDown}{Enter}')
    expect(order).toEqual(['close', 'select'])
  })

  test('an unavailable action does nothing', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const onClose = vi.fn()
    render(
      <Menu
        label="Actions"
        items={items({ busy: { onSelect } })}
        at={{ x: 0, y: 0 }}
        onClose={onClose}
      />,
    )
    await user.click(item(/^Move/))
    expect(onSelect).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  test.each(['{Escape}', '{Tab}'])('%s closes it without choosing', async (key) => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const list = items()
    render(<Menu label="Actions" items={list} at={{ x: 0, y: 0 }} onClose={onClose} />)
    await user.keyboard(key)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(
      list.every((each) => (each.onSelect as ReturnType<typeof vi.fn>).mock.calls.length === 0),
    ).toBe(true)
  })

  test('a press anywhere else closes it; a press inside does not', () => {
    const onClose = vi.fn()
    render(
      <>
        <button type="button">Elsewhere</button>
        <Menu label="Actions" items={items()} at={{ x: 0, y: 0 }} onClose={onClose} />
      </>,
    )
    fireEvent.pointerDown(screen.getByRole('menu'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test('a menu opened past the edge is pulled back inside the window', () => {
    render(<Menu label="Actions" items={items()} at={{ x: 99999, y: 99999 }} onClose={vi.fn()} />)
    const menu = screen.getByRole('menu')
    expect(Number.parseInt(menu.style.left, 10)).toBeLessThanOrEqual(window.innerWidth)
    expect(Number.parseInt(menu.style.top, 10)).toBeLessThanOrEqual(window.innerHeight)
  })

  test('keys pressed in the menu do not reach what is behind it', async () => {
    const user = userEvent.setup()
    const behind = vi.fn()
    render(
      // A stand-in for the list the menu opens over.
      <div onKeyDown={behind}>
        <Menu label="Actions" items={items()} at={{ x: 0, y: 0 }} onClose={vi.fn()} />
      </div>,
    )
    await user.keyboard('s{ArrowDown}')
    expect(behind).not.toHaveBeenCalled()
  })
})
