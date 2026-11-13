/**
 * The ways one deck can be filed into folders, in words. Python works out
 * which ways a deck offers and how well each fits (fit.py); this names them
 * and says why one was picked.
 */

import { formatCount, tagLeaf, tagPath } from './format'
import { GROUPING_KINDS, type GroupingChoice, type GroupingKind, type GroupingsData } from './types'

/** The last name in the path of the folder that holds cards a grouping gave no folder. */
export const OTHER_FOLDER = '__other__'

/** A grouping id's kind: "tag:anatomy" is "tag". Anything unknown reads as one list. */
export function groupingKind(id: string): GroupingKind {
  const kind = id.split(':')[0] ?? ''
  return (GROUPING_KINDS as readonly string[]).includes(kind) ? (kind as GroupingKind) : 'none'
}

/** The tag branch or field a grouping id names: "field:Chapter" is "Chapter". */
export const groupingName = (id: string): string | null =>
  id.includes(':') ? id.slice(id.indexOf(':') + 1) : null

type Named = Pick<GroupingChoice, 'kind' | 'name'>

/** What a way of filing is called in a list of them. */
export function choiceLabel(choice: Named, fullTag = false): string {
  switch (choice.kind) {
    case 'week':
      return 'Weeks'
    case 'subdeck':
      return 'Subdecks'
    case 'tag':
      if (choice.name === null || choice.name === '') return 'Tags'
      return `Tags under ${fullTag ? tagPath(choice.name) : tagLeaf(choice.name)}`
    case 'field':
      return `Field: ${choice.name ?? ''}`
    case 'added':
      return 'Date added'
    case 'type':
      return 'Card type'
    case 'topic':
      return 'Topics'
    case 'none':
      return 'One list'
  }
}

/** Each choice's label; two tag branches that end in the same name show their whole paths. */
export function choiceLabels(choices: readonly GroupingChoice[]): Map<string, string> {
  const short = choices.map((choice) => choiceLabel(choice))
  return new Map(
    choices.map((choice, index) => {
      const clash = short.indexOf(short[index] ?? '') !== short.lastIndexOf(short[index] ?? '')
      return [choice.id, clash ? choiceLabel(choice, true) : (short[index] ?? '')]
    }),
  )
}

const folderCount = (folders: number): string =>
  `${formatCount(folders)} ${folders === 1 ? 'folder' : 'folders'}`

/** One option's text: "Subdecks · 6 folders", with "best fit" on the one picked automatically. */
export function optionText(choice: GroupingChoice, label: string, auto: boolean): string {
  const parts = [label]
  if (choice.kind !== 'none') parts.push(folderCount(choice.folders))
  if (auto) parts.push('best fit')
  return parts.join(' · ')
}

/** Why this way of filing fits, in counts: "6 folders hold every card." */
export function choiceReason(choice: GroupingChoice): string {
  if (choice.kind === 'none') return 'Every card in one list, no folders.'
  const held =
    choice.covered >= choice.total
      ? `${folderCount(choice.folders)} hold every card.`
      : `${folderCount(choice.folders)} hold ${formatCount(choice.covered)} of ${formatCount(choice.total)} cards.`
  const twin = choice.same[0]
  if (twin === undefined) return held
  const other =
    twin.kind === 'tag' ? 'Its tags' : twin.kind === 'topic' ? 'Its topics' : choiceLabel(twin)
  return `${held} ${other} make the same folders.`
}

/**
 * The grouping in use for a deck: the student's choice while the deck still
 * offers it, else the one that fits best.
 */
export function activeChoice(data: GroupingsData, saved: string | undefined): string {
  return saved !== undefined && data.choices.some((choice) => choice.id === saved)
    ? saved
    : data.auto
}

/** True when a grouping shows the deck as Anki has it: its subdecks, or its cards in one list. */
export const isPlain = (grouping: string): boolean => grouping === 'subdeck' || grouping === 'none'
