import { describe, expect, test } from 'vitest'
import { deckPath, leafName, parseDeckName, shortTitle } from './labels'

describe('parseDeckName', () => {
  test.each([
    ['01_-_Back', { order: 1, code: null, short: null, title: 'Back' }],
    ['12.D08_-_Orbit', { order: 12, code: 'D08', short: null, title: 'Orbit' }],
    [
      '2 - MSK/I - Musculoskeletal/Integumentary',
      { order: 2, code: null, short: 'MSK/I', title: 'Musculoskeletal/Integumentary' },
    ],
    ['1 - FDN - Foundations', { order: 1, code: null, short: 'FDN', title: 'Foundations' }],
    ['1-Neuro_Rads', { order: 1, code: null, short: null, title: 'Neuro Rads' }],
    ['1 Vowels', { order: 1, code: null, short: null, title: 'Vowels' }],
    [
      'Anatomy_-_cadaver_(USUHS)',
      { order: null, code: null, short: null, title: 'Anatomy - cadaver (USUHS)' },
    ],
    [
      'Origins,Insertions,Extra,etc',
      { order: null, code: null, short: null, title: 'Origins, Insertions, Extra, etc' },
    ],
    // A dashed range and a long leading number are part of the name.
    ['101-200', { order: null, code: null, short: null, title: '101-200' }],
    ['500 Common Japanese', { order: null, code: null, short: null, title: '500 Common Japanese' }],
    // A spaced phrase isn't a module tag.
    [
      '0 - READ ME - Instructions',
      { order: 0, code: null, short: null, title: 'READ ME - Instructions' },
    ],
    ['한국어 어휘', { order: null, code: null, short: null, title: '한국어 어휘' }],
  ])('%s', (segment, label) => {
    expect(parseDeckName(segment)).toEqual(label)
  })

  test('never returns an empty title', () => {
    expect(parseDeckName('___').title).not.toBe('')
  })
})

describe('deck paths', () => {
  const lesson =
    '1 - USU Anatomy::2 - MSK/I - Musculoskeletal/Integumentary::Anatomy_-_cadaver_(USUHS)::01_-_Back'

  test('leafName is the last part', () => {
    expect(leafName(lesson)).toBe('01_-_Back')
    expect(leafName('Korean')).toBe('Korean')
  })

  test('shortTitle prefers the module tag', () => {
    expect(shortTitle('1 - USU Anatomy::2 - MSK/I - Musculoskeletal/Integumentary')).toBe('MSK/I')
    expect(shortTitle(lesson)).toBe('Back')
  })

  test('deckPath reads left to right with tags and titles', () => {
    expect(deckPath(lesson)).toBe('USU Anatomy › MSK/I › Anatomy - cadaver (USUHS) › Back')
  })
})
