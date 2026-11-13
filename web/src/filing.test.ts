import { describe, expect, test } from 'vitest'
import {
  activeChoice,
  choiceLabel,
  choiceLabels,
  choiceReason,
  groupingKind,
  groupingName,
  isPlain,
  optionText,
} from './filing'
import type { GroupingChoice, GroupingsData } from './types'

const choice = (overrides: Partial<GroupingChoice> = {}): GroupingChoice => ({
  id: 'subdeck',
  kind: 'subdeck',
  name: null,
  folders: 6,
  covered: 12303,
  total: 12303,
  score: 0.97,
  fits: true,
  same: [],
  ...overrides,
})

const tag = (name: string): GroupingChoice =>
  choice({ id: `tag:${name.toLowerCase()}`, kind: 'tag', name })

describe('grouping ids', () => {
  test.each([
    ['subdeck', 'subdeck', null],
    ['tag:anatomy::back', 'tag', 'anatomy::back'],
    ['tag:', 'tag', ''],
    ['field:Chapter: one', 'field', 'Chapter: one'],
    ['added', 'added', null],
    ['sideways', 'none', null],
  ])('%s is kind %s named %j', (id, kind, name) => {
    expect(groupingKind(id)).toBe(kind)
    expect(groupingName(id)).toBe(name)
  })

  test('subdecks and one list are the deck as Anki has it', () => {
    expect(isPlain('subdeck')).toBe(true)
    expect(isPlain('none')).toBe(true)
    expect(isPlain('topic')).toBe(false)
  })
})

describe('what a way of filing is called', () => {
  test.each([
    [{ kind: 'week', name: null }, 'Weeks'],
    [{ kind: 'subdeck', name: null }, 'Subdecks'],
    [{ kind: 'tag', name: '' }, 'Tags'],
    [{ kind: 'tag', name: 'AnkiHub_Subdeck::USUHS_3.0::Anatomy' }, 'Tags under Anatomy'],
    [{ kind: 'field', name: 'Chapter' }, 'Field: Chapter'],
    [{ kind: 'added', name: null }, 'Date added'],
    [{ kind: 'type', name: null }, 'Card type'],
    [{ kind: 'topic', name: null }, 'Topics'],
    [{ kind: 'none', name: null }, 'One list'],
  ] as const)('%j is "%s"', (named, label) => {
    expect(choiceLabel(named)).toBe(label)
  })

  test('two tag branches ending in the same name show their whole paths', () => {
    const labels = choiceLabels([tag('Old::Anatomy'), tag('New::Anatomy'), tag('Systems')])
    expect([...labels.values()]).toEqual([
      'Tags under Old › Anatomy',
      'Tags under New › Anatomy',
      'Tags under Systems',
    ])
  })

  test('an option says how many folders, and which is the best fit', () => {
    expect(optionText(choice(), 'Subdecks', true)).toBe('Subdecks · 6 folders · best fit')
    expect(optionText(choice({ folders: 1 }), 'Subdecks', false)).toBe('Subdecks · 1 folder')
    expect(optionText(choice({ id: 'none', kind: 'none' }), 'One list', false)).toBe('One list')
  })
})

describe('why a way of filing fits', () => {
  test('counts the folders and the cards they hold', () => {
    expect(choiceReason(choice())).toBe('6 folders hold every card.')
    expect(choiceReason(choice({ folders: 5, covered: 11560 }))).toBe(
      '5 folders hold 11,560 of 12,303 cards.',
    )
    expect(choiceReason(choice({ id: 'none', kind: 'none' }))).toBe(
      'Every card in one list, no folders.',
    )
  })

  test('says when another way makes the same folders', () => {
    const mirrored = choice({ same: [{ kind: 'tag', name: 'AnkiHub_Subdeck::Deck' }] })
    expect(choiceReason(mirrored)).toBe(
      '6 folders hold every card. Its tags make the same folders.',
    )
    const topics = choice({
      id: 'tag:',
      kind: 'tag',
      name: '',
      same: [{ kind: 'topic', name: null }],
    })
    expect(choiceReason(topics)).toBe(
      '6 folders hold every card. Its topics make the same folders.',
    )
  })
})

describe('the way of filing in use', () => {
  const data: GroupingsData = {
    deckId: 1,
    cards: 10,
    auto: 'subdeck',
    choices: [choice(), choice({ id: 'added', kind: 'added' })],
  }

  test("is the student's choice while the deck still offers it, else the best fit", () => {
    expect(activeChoice(data, undefined)).toBe('subdeck')
    expect(activeChoice(data, 'added')).toBe('added')
    expect(activeChoice(data, 'tag:gone')).toBe('subdeck')
  })
})
