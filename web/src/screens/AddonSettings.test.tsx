import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test } from 'vitest'
import { sampleData } from '../sample'
import { spyApi } from '../test/support'
import type { CardGroup, UpdateStatus } from '../types'
import {
  checkedWhen,
  revertLines,
  RevertSection,
  updateLine,
  UpdatesSection,
} from './AddonSettings'
import { daysLabel, historyLabel, nextLabel } from './GroupRow'

const status = (overrides: Partial<UpdateStatus> = {}): UpdateStatus => ({
  version: '0.2.0',
  auto: true,
  blocked: null,
  checking: false,
  checkedAt: null,
  latest: null,
  pending: null,
  error: null,
  restart: false,
  ...overrides,
})

afterEach(() => window.localStorage.clear())

describe('updates', () => {
  test('one line says where updates stand, most urgent first', () => {
    expect(updateLine(status({ blocked: 'This is a development copy; git updates it.' }))).toBe(
      'This is a development copy; git updates it.',
    )
    expect(updateLine(status({ restart: true, pending: { version: '0.3.0', notes: '' } }))).toBe(
      'The new version is installed. Restart Anki to use it.',
    )
    expect(updateLine(status({ pending: { version: '0.3.0', notes: 'Faster' } }))).toBe(
      'Version 0.3.0 is downloaded. It installs when you close Anki.',
    )
    expect(updateLine(status({ error: 'No version has been published yet.' }))).toBe(
      'Last check failed. No version has been published yet.',
    )
    expect(updateLine(status())).toBe('Not checked yet.')
  })

  test('a check today says the time; an older one says the day', () => {
    const now = new Date(2026, 10, 29, 15, 0)
    expect(checkedWhen(new Date(2026, 10, 29, 9, 14).getTime() / 1000, now)).toBe(
      'today at 9:14 AM',
    )
    expect(checkedWhen(new Date(2026, 10, 27, 9, 14).getTime() / 1000, now)).toBe('on 27 Nov')
  })

  test('Check now reads the feed and shows the answer', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<UpdatesSection api={api} />)
    expect(await screen.findByText('0.2.0')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Check now' }))
    expect(api.checkUpdate).toHaveBeenCalledTimes(1)
    expect(await screen.findByText(/^Up to date\. Checked today at/)).toBeInTheDocument()
  })

  test('turning automatic updates off is saved', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<UpdatesSection api={api} />)
    await user.click(await screen.findByRole('switch', { name: 'Update automatically' }))
    expect(api.setAutoUpdate).toHaveBeenCalledWith(false)
    expect(await screen.findByRole('switch', { name: 'Update automatically' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
  })

  test('a copy that can not update itself has no switch or button, only the reason', async () => {
    const api = spyApi(undefined, {
      updateStatus: () => Promise.resolve(status({ blocked: 'Anki updates this copy.' })),
    })
    render(<UpdatesSection api={api} />)
    expect(await screen.findByText('Anki updates this copy.')).toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Check now' })).not.toBeInTheDocument()
  })
})

describe('revert', () => {
  test('the dialog lists only what there is to take back', () => {
    expect(revertLines({ cards: 1, notes: 0, presets: 0, records: 3, packs: 2 })).toEqual([
      'Turn 1 card back on',
      'Delete 2 curriculum packs',
      'Delete its settings and show Anki’s own deck list',
    ])
  })

  test('nothing happens until the red button in the dialog is pressed', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    render(<RevertSection api={api} />)
    await user.click(
      screen.getByRole('button', { name: 'Revert everything Lecture Switch changed' }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Revert Lecture Switch' })
    expect(await within(dialog).findByText('Turn 214 cards back on')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(api.revertAll).not.toHaveBeenCalled()
  })

  test('reverting clears what the screen stored, then hands over to Anki', async () => {
    const user = userEvent.setup()
    const api = spyApi()
    window.localStorage.setItem('lecture-switch:prefs:v1', '{}')
    window.localStorage.setItem('lecture-switch:usage:v1', '{}')
    window.localStorage.setItem('another-app', 'kept')
    render(<RevertSection api={api} />)
    await user.click(
      screen.getByRole('button', { name: 'Revert everything Lecture Switch changed' }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Revert Lecture Switch' })
    await within(dialog).findByText('Turn 214 cards back on')
    await user.click(within(dialog).getByRole('checkbox', { name: /remove Lecture Switch/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Revert everything' }))

    expect(await within(dialog).findByText(/^Reverted: 214 cards back on/)).toBeInTheDocument()
    expect(api.revertAll).toHaveBeenCalledTimes(1)
    expect(api.finishRevert).toHaveBeenCalledWith(true)
    expect(window.localStorage.getItem('lecture-switch:prefs:v1')).toBeNull()
    expect(window.localStorage.getItem('lecture-switch:usage:v1')).toBeNull()
    expect(window.localStorage.getItem('another-app')).toBe('kept')
  })
})

describe('a card row says what the card is and how it has gone', () => {
  const group = (key: string): CardGroup => {
    const found = sampleData().groups.find((each) => each.key === key)
    if (found === undefined) throw new Error(`no sample group ${key}`)
    return found
  }

  test('spans of days read as days, months or years', () => {
    expect(daysLabel(12)).toBe('12 d')
    expect(daysLabel(120)).toBe('4 mo')
    expect(daysLabel(800)).toBe('2.2 yr')
  })

  test('next review: off, due, new, or when', () => {
    expect(nextLabel(group('sample:5'))).toBe('Off')
    expect(nextLabel(group('sample:2'))).toBe('2 due')
    expect(nextLabel(group('sample:7'))).toBe('New')
    expect(nextLabel({ ...group('sample:2'), due: 0, nextIn: 1 })).toBe('Tomorrow')
    expect(nextLabel({ ...group('sample:2'), due: 0, nextIn: 40 })).toBe('In 40 d')
    expect(nextLabel({ ...group('sample:1'), states: { review: 9, suspended: 3 } })).toBe(
      '9 due · 3 off',
    )
  })

  test('history: missed beats the review count; nothing studied says so', () => {
    expect(historyLabel(group('sample:7'))).toBe('Not studied yet')
    expect(historyLabel({ ...group('sample:2'), interval: 30, lapses: 2, reviews: 9 })).toBe(
      'every 30 d · missed 2×',
    )
    expect(historyLabel({ ...group('sample:2'), interval: 30, lapses: 0, reviews: 9 })).toBe(
      'every 30 d · 9 reviews',
    )
  })
})
