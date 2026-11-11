import { expect, test } from 'vitest'
import { deckLabel } from './format'

test.each([
  ['Anatomy', 'Anatomy'],
  ['Anatomy::Upper limb', 'Anatomy › Upper limb'],
  ['USU::MSK:: Week 1 ', 'USU › MSK › Week 1'],
  ['', ''],
])('deckLabel(%j) is %j', (name, label) => {
  expect(deckLabel(name)).toBe(label)
})
