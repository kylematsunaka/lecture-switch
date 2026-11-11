import { describe, expect, test } from 'vitest'
import { blankPreviews, hideSelection, lastBlankNumber } from './cloze'

describe('hideSelection', () => {
  test('hides the selected words as the first card', () => {
    expect(hideSelection('Deltoid abducts the arm', 0, 7)).toEqual({
      text: '{{c1::Deltoid}} abducts the arm',
      caret: 15,
    })
  })

  test('numbers the next hidden part after the highest one', () => {
    const once = hideSelection('Deltoid abducts the arm', 0, 7)!
    const start = once.text.indexOf('abducts')
    expect(hideSelection(once.text, start, start + 7)?.text).toBe(
      '{{c1::Deltoid}} {{c2::abducts}} the arm',
    )
  })

  test('keeps spaces around the selection outside the blank', () => {
    expect(hideSelection('the  radial  nerve', 4, 13)?.text).toBe('the  {{c1::radial}}  nerve')
  })

  test('accepts a selection made right to left', () => {
    expect(hideSelection('radial nerve', 6, 0)?.text).toBe('{{c1::radial}} nerve')
  })

  test.each([
    [0, 0],
    [6, 7],
  ])('returns null for an empty or blank selection (%i to %i)', (start, end) => {
    expect(hideSelection('radial nerve', start, end)).toBeNull()
  })
})

describe('blankPreviews', () => {
  test('one line per card, its own blank hidden and the others shown', () => {
    expect(blankPreviews('{{c1::Deltoid}} is supplied by the {{c2::axillary}} nerve')).toEqual([
      '[...] is supplied by the axillary nerve',
      'Deltoid is supplied by the [...] nerve',
    ])
  })

  test('two blanks with one number are one card', () => {
    expect(blankPreviews('{{c1::C5}} to {{c1::T1}}')).toEqual(['[...] to [...]'])
  })

  test('a hint is not shown as the answer', () => {
    expect(blankPreviews('{{c1::Radial::nerve}} palsy')).toEqual(['[...] palsy'])
  })

  test('text with nothing hidden makes no cards', () => {
    expect(blankPreviews('plain text')).toEqual([])
    expect(lastBlankNumber('plain text')).toBe(0)
  })
})
