import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, test, vi } from 'vitest'
import { Dialog } from './Dialog'

function Opener({ onClose = () => undefined }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open it
      </button>
      {open && (
        <Dialog
          title="Delete: Back"
          onClose={() => {
            onClose()
            setOpen(false)
          }}
        >
          <button type="button" data-autofocus>
            Cancel
          </button>
          <button type="button">Delete</button>
        </Dialog>
      )}
    </>
  )
}

describe('Dialog', () => {
  test('is named by its title and gives focus to the control marked for it', async () => {
    const user = userEvent.setup()
    render(<Opener />)
    await user.click(screen.getByRole('button', { name: 'Open it' }))
    expect(screen.getByRole('dialog', { name: 'Delete: Back' })).toHaveAttribute(
      'aria-modal',
      'true',
    )
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
  })

  test('Tab stays inside it, in both directions', async () => {
    const user = userEvent.setup()
    render(<Opener />)
    await user.click(screen.getByRole('button', { name: 'Open it' }))
    await user.tab()
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveFocus()
  })

  test('Escape closes it and focus goes back to what opened it', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<Opener onClose={onClose} />)
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  test('a press on the dimmed page closes it; a press inside does not', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<Opener onClose={onClose} />)
    await user.click(screen.getByRole('button', { name: 'Open it' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.pointerDown(dialog)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.pointerDown(dialog.parentElement!)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test('the close button closes it', async () => {
    const user = userEvent.setup()
    render(<Opener />)
    await user.click(screen.getByRole('button', { name: 'Open it' }))
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
