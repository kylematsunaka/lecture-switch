import { describe, expect, test } from 'vitest'
import { breakable, deckLabel, formatCount, shortDate, tagLeaf, tagPath } from './format'

test.each([
  ['Anatomy', 'Anatomy'],
  ['Anatomy::Upper limb', 'Anatomy › Upper limb'],
  ['USU::MSK:: Week 1 ', 'USU › MSK › Week 1'],
  ['', ''],
])('deckLabel(%j) is %j', (name, label) => {
  expect(deckLabel(name)).toBe(label)
})

test('formatCount separates thousands', () => {
  expect(formatCount(1888)).toBe('1,888')
  expect(formatCount(12)).toBe('12')
})

test('breakable allows a wrap after each slash and changes nothing else', () => {
  expect(breakable('Musculoskeletal/Integumentary')).toBe('Musculoskeletal/\u200bIntegumentary')
  expect(breakable('Back')).toBe('Back')
})

describe('shortDate', () => {
  test.each([
    ['2026-10-28', 'Oct 28'],
    ['2026-01-05', 'Jan 5'],
    ['2026-13-05', '2026-13-05'],
    ['next week', 'next week'],
  ])('%s reads %s', (iso, shown) => {
    expect(shortDate(iso)).toBe(shown)
  })
})

describe('tags', () => {
  test('a tag reads like a name', () => {
    expect(tagLeaf('Anatomy::Upper_limb')).toBe('Upper limb')
    expect(tagPath('Anatomy::Upper_limb')).toBe('Anatomy › Upper limb')
    expect(tagLeaf('High_yield')).toBe('High yield')
  })
})
