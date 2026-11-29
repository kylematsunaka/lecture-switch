/**
 * The Cards tab's folders. The whole collection can be filed three ways: by
 * deck, by tag, or by week and lesson from a curriculum pack. Inside one deck
 * there are more (filing.ts): a tag branch, a field, the day cards were made,
 * their type, their topic. Each way gives the same things: the folders inside
 * the open one, the trail back to the top, and the search filter that lists
 * the open folder's cards.
 *
 * Everything here is worked out from data already loaded; nothing calls Anki.
 */

import type { CardFilter } from './api'
import { groupingKind, OTHER_FOLDER } from './filing'
import { shortDate, tagLeaf } from './format'
import { parseDeckName } from './labels'
import { isTop, TOP_PLACES, type Place } from './storage'
import { isFolder, lessonCount, pathTo, switchState, type DeckNode, type DeckTree } from './tree'
import type {
  CheckUp,
  GroupFolder,
  GroupingKind,
  PackData,
  PackSession,
  ProblemReason,
  TagEntry,
} from './types'

/** What a folder's switch turns on or off. */
export type SwitchTarget =
  | { type: 'deck'; deckId: number }
  | { type: 'tag'; tag: string }
  | { type: 'sessions'; pack: string; sessionIds: string[] }
  | { type: 'outside'; pack: string }
  | { type: 'folder'; deckId: number; grouping: string; path: string[] }

export interface Folder {
  key: string
  place: Place
  /** A lesson number shown before the title, or null. */
  order: number | null
  title: string
  /** A second line under the title: a module's full name, a week's topic. */
  sub: string | null
  /** A short note beside the counts: a date, "Upcoming". */
  note: string | null
  cards: number
  active: number
  /** Cards due today, or null where that isn't known (tags). */
  due: number | null
  /**
   * What `due` counts. A deck's is what Anki will show today (new, learning and
   * reviews, within its limits), the same figure Today and Start use, so it says
   * "to study"; the rest count learning and reviews due, so they say "due".
   */
  dueWord?: 'to study'
  /** What it holds when it holds folders: 12 "lessons". Null for a folder of cards. */
  inside: { count: number; one: string; many: string } | null
  target: SwitchTarget | null
  state: 'on' | 'off' | 'mixed' | null
  /** The switch's state in words: "On", "Off", "8 of 12 on". */
  detail: string
}

export interface FolderSection {
  heading: string | null
  folders: Folder[]
}

export interface Crumb {
  label: string
  place: Place
}

/** The folders inside one open folder of a grouping, as Python sent them. */
export interface GroupSource {
  place: Extract<Place, { by: 'group' }>
  folders: readonly GroupFolder[]
}

/** Everything the folders are built from; null while a part is still loading. */
export interface Sources {
  decks: DeckTree | null
  tags: readonly TagEntry[] | null
  packs: readonly PackData[] | null
  checkUp: CheckUp | null
  group: GroupSource | null
}

export const REASON_LABELS: Record<ProblemReason, string> = {
  'blank-front': 'Nothing on the front',
  'no-blank': 'No blank to fill in',
  'missing-picture': 'Picture is missing',
  'no-answer': 'No answer on the back',
  'extra-copy': 'Extra copies',
}

export const CLEANUP_TITLE = 'Broken cards and extra copies'
export const OUTSIDE_TITLE = 'Not in the objectives'
/** The add-on's own tags mark what the clean-up did; that has its own folder. */
const OWN_TAG_PREFIX = 'lectureswitch'
const TOP_LABELS = { deck: 'All decks', tag: 'All tags', week: 'All weeks' } as const
/** What the folder of unfiled cards is called, by the kind of grouping. */
const OTHER_TITLES: Record<GroupingKind, string> = {
  week: 'Not in a week',
  subdeck: 'Not in a subdeck',
  tag: 'No tag here',
  field: 'Nothing in this field',
  added: 'Other',
  type: 'Other',
  topic: 'Other',
  none: 'Other',
}

const stateOf = (cards: number, active: number): Folder['state'] =>
  cards === 0 ? null : active === 0 ? 'off' : active === cards ? 'on' : 'mixed'

const detailOf = (state: Folder['state'], active: number, cards: number): string =>
  state === 'mixed' ? `${active} of ${cards} on` : state === 'off' ? 'Off' : 'On'

/** What a folder's due count is called: "to study" for a deck, "due" for the rest. */
export const dueWordOf = (folder: Folder): string => folder.dueWord ?? 'due'

/** The folders inside `place`, in sections; empty when it holds only cards. */
export function foldersAt(place: Place, sources: Sources): FolderSection[] {
  if (place.by === 'deck') return section(deckFolders(place.deckId, sources.decks))
  if (place.by === 'tag') return section(tagFolders(place.tag, sources.tags ?? []))
  if (place.by === 'cleanup') return section(cleanupFolders(place.reason, sources.checkUp))
  if (place.by === 'group') return section(groupFolders(place, sources.group))
  return weekFolders(place, sources.packs ?? [])
}

const samePath = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((part, index) => part === b[index])

/** A folder's name under a grouping, as a number and a title where its name has both. */
export function groupFolderLabel(
  kind: GroupingKind,
  name: string,
): { order: number | null; title: string; sub: string | null } {
  if (name === OTHER_FOLDER) return { order: null, title: OTHER_TITLES[kind], sub: null }
  // Tags and subdecks are named like decks: "02_-_MSK/I_-_Musculoskeletal".
  if (kind !== 'tag' && kind !== 'subdeck') return { order: null, title: name, sub: null }
  const label = parseDeckName(name)
  return {
    order: label.order,
    title: label.short ?? label.title,
    sub: label.short === null ? null : label.title,
  }
}

function groupFolders(
  place: Extract<Place, { by: 'group' }>,
  source: GroupSource | null,
): Folder[] {
  if (
    source === null ||
    source.place.deckId !== place.deckId ||
    source.place.grouping !== place.grouping ||
    !samePath(source.place.path, place.path)
  ) {
    return []
  }
  const kind = groupingKind(place.grouping)
  return source.folders.map((node) => {
    const label = groupFolderLabel(kind, node.path.at(-1) ?? '')
    const state = stateOf(node.cards, node.active)
    const lessons = kind === 'week' && /^Week \d+$/.test(node.path.at(-1) ?? '')
    return {
      key: `group:${place.grouping}:${node.path.join('\u001f')}`,
      place: { by: 'group', deckId: place.deckId, grouping: place.grouping, path: node.path },
      ...label,
      note: null,
      cards: node.cards,
      active: node.active,
      due: null,
      inside:
        node.folders > 0
          ? lessons
            ? { count: node.folders, one: 'lesson', many: 'lessons' }
            : { count: node.folders, one: 'folder', many: 'folders' }
          : null,
      target: {
        type: 'folder',
        deckId: place.deckId,
        grouping: place.grouping,
        path: node.path,
      },
      state,
      detail: detailOf(state, node.active, node.cards),
    } satisfies Folder
  })
}

const section = (folders: Folder[]): FolderSection[] =>
  folders.length === 0 ? [] : [{ heading: null, folders }]

function deckFolders(deckId: number | null, tree: DeckTree | null): Folder[] {
  if (tree === null) return []
  const nodes = deckId === null ? tree.roots : (tree.byId.get(deckId)?.children ?? [])
  return nodes.map((node) => deckFolder(node))
}

function deckFolder(node: DeckNode): Folder {
  const folder = isFolder(node)
  const lessons = lessonCount(node)
  const raw = switchState(node)
  // A whole top-level deck isn't switched from a list: one slip would turn off a course.
  const switchable = !node.filtered && node.parentId !== null && raw !== 'empty'
  return {
    key: `deck:${node.id}`,
    place: { by: 'deck', deckId: node.id },
    order: node.label.order,
    title: node.label.short ?? node.label.title,
    sub: node.label.short === null ? null : node.label.title,
    note: node.filtered ? 'Filtered deck' : null,
    cards: node.cards,
    active: node.active,
    due: node.due,
    dueWord: 'to study',
    inside: folder ? { count: lessons.total, one: 'lesson', many: 'lessons' } : null,
    target: switchable ? { type: 'deck', deckId: node.id } : null,
    state: switchable ? raw : null,
    detail: folder ? `${lessons.on} of ${lessons.total} on` : raw === 'off' ? 'Off' : 'On',
  }
}

/** Tags one level below `tag` (the top level when null). */
function tagFolders(tag: string | null, tags: readonly TagEntry[]): Folder[] {
  const prefix = tag === null ? '' : `${tag.toLowerCase()}::`
  const depth = tag === null ? 1 : tag.split('::').length + 1
  const names = tags.map((entry) => entry.name.toLowerCase())
  return tags
    .filter((entry, index) => {
      const name = names[index] ?? ''
      return (
        name.startsWith(prefix) &&
        entry.name.split('::').length === depth &&
        name.split('::')[0] !== OWN_TAG_PREFIX
      )
    })
    .map((entry) => {
      const below = `${entry.name.toLowerCase()}::`
      const children = names.filter(
        (name) => name.startsWith(below) && name.split('::').length === depth + 1,
      ).length
      const state = stateOf(entry.cards, entry.active)
      return {
        key: `tag:${entry.name}`,
        place: { by: 'tag', tag: entry.name },
        order: null,
        title: tagLeaf(entry.name),
        sub: null,
        note: null,
        cards: entry.cards,
        active: entry.active,
        due: null,
        inside: children > 0 ? { count: children, one: 'tag inside', many: 'tags inside' } : null,
        target: { type: 'tag', tag: entry.name },
        state,
        detail: detailOf(state, entry.active, entry.cards),
      } satisfies Folder
    })
}

function cleanupFolders(reason: ProblemReason | null, checkUp: CheckUp | null): Folder[] {
  if (reason !== null || checkUp === null) return []
  return checkUp.reasons.map((each) => ({
    key: `cleanup:${each.reason}`,
    place: { by: 'cleanup', reason: each.reason },
    order: null,
    title: REASON_LABELS[each.reason],
    sub: null,
    note: null,
    cards: each.cards,
    active: each.on,
    due: null,
    inside: null,
    target: null,
    state: null,
    detail: '',
  }))
}

/** Lessons of a pack that this collection has cards for, in teaching order. */
export const lessonsOf = (pack: PackData, week: number | null = null): PackSession[] =>
  pack.sessions.filter((each) => each.cards > 0 && (week === null || each.week === week))

function weekFolders(
  place: Extract<Place, { by: 'week' }>,
  packs: readonly PackData[],
): FolderSection[] {
  if (place.pack === null) {
    return packs
      .map((pack) => ({ heading: pack.name, folders: packWeeks(pack) }))
      .filter((each) => each.folders.length > 0)
  }
  const pack = packs.find((each) => each.key === place.pack)
  if (pack === undefined || place.outside || place.week === null || place.sessionId !== null) {
    return []
  }
  return section(lessonsOf(pack, place.week).map((each) => lessonFolder(pack, each)))
}

function packWeeks(pack: PackData): Folder[] {
  const folders: Folder[] = []
  for (const week of pack.weeks) {
    const lessons = lessonsOf(pack, week.week)
    if (lessons.length === 0) continue
    const on = lessons.filter((each) => each.active > 0).length
    const state: Folder['state'] = on === 0 ? 'off' : on === lessons.length ? 'on' : 'mixed'
    const name = `Week ${week.week}`
    folders.push({
      key: `week:${pack.key}:${week.week}`,
      place: { by: 'week', pack: pack.key, week: week.week, sessionId: null, outside: false },
      order: null,
      title: name,
      sub: week.title === name ? null : week.title,
      note: lessons.some((each) => each.taught)
        ? shortDate(week.start)
        : `Starts ${shortDate(week.start)}`,
      cards: sum(lessons, 'cards'),
      active: sum(lessons, 'active'),
      due: sum(lessons, 'due'),
      inside: { count: lessons.length, one: 'lesson', many: 'lessons' },
      target: { type: 'sessions', pack: pack.key, sessionIds: lessons.map((each) => each.id) },
      state,
      detail: `${on} of ${lessons.length} on`,
    })
  }
  if (pack.outside.cards > 0) {
    const state = stateOf(pack.outside.cards, pack.outside.active)
    folders.push({
      key: `outside:${pack.key}`,
      place: { by: 'week', pack: pack.key, week: null, sessionId: null, outside: true },
      order: null,
      title: OUTSIDE_TITLE,
      sub: 'Answers no lab objective names',
      note: null,
      cards: pack.outside.cards,
      active: pack.outside.active,
      due: pack.outside.due,
      inside: null,
      target: { type: 'outside', pack: pack.key },
      state,
      detail: detailOf(state, pack.outside.active, pack.outside.cards),
    })
  }
  return folders
}

function lessonFolder(pack: PackData, lesson: PackSession): Folder {
  return {
    key: `lesson:${pack.key}:${lesson.id}`,
    place: { by: 'week', pack: pack.key, week: lesson.week, sessionId: lesson.id, outside: false },
    order: null,
    title: lesson.title,
    sub: null,
    note: lesson.taught ? shortDate(lesson.available) : `Starts ${shortDate(lesson.available)}`,
    cards: lesson.cards,
    active: lesson.active,
    due: lesson.due,
    inside: null,
    target: { type: 'sessions', pack: pack.key, sessionIds: [lesson.id] },
    state: lesson.active > 0 ? 'on' : 'off',
    detail: lesson.active > 0 ? 'On' : 'Off',
  }
}

const sum = (lessons: readonly PackSession[], key: 'cards' | 'active' | 'due'): number =>
  lessons.reduce((total, each) => total + each[key], 0)

/** The trail from the top to `place`, the top first and `place` last. */
export function crumbsFor(place: Place, sources: Sources): Crumb[] {
  if (place.by === 'cleanup') {
    const top: Crumb = { label: CLEANUP_TITLE, place: { by: 'cleanup', reason: null } }
    return place.reason === null ? [top] : [top, { label: REASON_LABELS[place.reason], place }]
  }
  const by = place.by === 'group' ? 'deck' : place.by
  const crumbs: Crumb[] = [{ label: TOP_LABELS[by], place: TOP_PLACES[by] }]
  if (place.by === 'deck' || place.by === 'group') {
    if (place.deckId !== null && sources.decks !== null) {
      for (const node of pathTo(sources.decks, place.deckId)) {
        crumbs.push({
          label: node.label.short ?? node.label.title,
          place: { by: 'deck', deckId: node.id },
        })
      }
    }
    if (place.by === 'group') {
      const kind = groupingKind(place.grouping)
      place.path.forEach((name, index) => {
        crumbs.push({
          label: groupFolderLabel(kind, name).title,
          place: { ...place, path: place.path.slice(0, index + 1) },
        })
      })
    }
    return crumbs
  }
  if (place.by === 'tag') {
    const parts = place.tag === null ? [] : place.tag.split('::')
    parts.forEach((_, index) => {
      const tag = parts.slice(0, index + 1).join('::')
      crumbs.push({ label: tagLeaf(tag), place: { by: 'tag', tag } })
    })
    return crumbs
  }
  if (place.pack === null) return crumbs
  const pack = sources.packs?.find((each) => each.key === place.pack)
  const base = { by: 'week', pack: place.pack, sessionId: null, outside: false } as const
  if (place.outside) {
    crumbs.push({ label: OUTSIDE_TITLE, place: { ...base, week: null, outside: true } })
  } else if (place.week !== null) {
    crumbs.push({ label: `Week ${place.week}`, place: { ...base, week: place.week } })
    if (place.sessionId !== null) {
      const lesson = pack?.sessions.find((each) => each.id === place.sessionId)
      crumbs.push({ label: lesson?.title ?? 'Lesson', place })
    }
  }
  return crumbs
}

/**
 * The search filter that lists the cards in `place`, or null while the data
 * it depends on is loading (or names something that no longer exists).
 */
export function filterFor(
  place: Place,
  sources: Sources,
): Pick<CardFilter, 'deckId' | 'tag' | 'scope'> | null {
  const everything = { deckId: null, tag: null, scope: null }
  if (place.by === 'deck') return { ...everything, deckId: place.deckId }
  if (place.by === 'tag') return { ...everything, tag: place.tag }
  if (place.by === 'cleanup') {
    return { ...everything, scope: { kind: 'problems', reason: place.reason } }
  }
  if (place.by === 'group') {
    const { deckId, grouping, path } = place
    return {
      ...everything,
      deckId,
      // With no folder open, the grouping doesn't narrow anything: it's the whole deck.
      scope: path.length === 0 ? null : { kind: 'group', deckId, grouping, path },
    }
  }
  if (isTop(place) || place.pack === null) return everything
  if (place.outside) return { ...everything, scope: { kind: 'outside', pack: place.pack } }
  if (place.sessionId !== null) {
    return {
      ...everything,
      scope: { kind: 'sessions', pack: place.pack, sessionIds: [place.sessionId] },
    }
  }
  const pack = sources.packs?.find((each) => each.key === place.pack)
  const lessons = pack === undefined ? [] : lessonsOf(pack, place.week)
  if (lessons.length === 0) return null
  return {
    ...everything,
    scope: { kind: 'sessions', pack: place.pack, sessionIds: lessons.map((each) => each.id) },
  }
}
