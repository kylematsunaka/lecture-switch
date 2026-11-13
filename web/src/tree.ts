/**
 * The Decks tab's folders and files, built from Python's flat deck list.
 *
 * A deck with subdecks is a folder; any other deck is a file. A switch covers a
 * deck and everything under it: "on" while every lesson inside has cards that
 * can be studied, "off" when none do, "mixed" in between.
 */

import { parseDeckName, type DeckLabel } from './labels'
import type { DeckEntry } from './types'

export interface DeckNode extends DeckEntry {
  label: DeckLabel
  children: DeckNode[]
}

export interface DeckTree {
  roots: DeckNode[]
  byId: Map<number, DeckNode>
}

export type SwitchState = 'on' | 'off' | 'mixed' | 'empty'

/** Python sends parents before children, so one pass links every deck. */
export function buildTree(entries: readonly DeckEntry[]): DeckTree {
  const byId = new Map<number, DeckNode>()
  const roots: DeckNode[] = []
  for (const entry of entries) {
    const node: DeckNode = {
      ...entry,
      label: parseDeckName(entry.name.split('::').at(-1) ?? entry.name),
      children: [],
    }
    byId.set(node.id, node)
    const parent = entry.parentId === null ? undefined : byId.get(entry.parentId)
    if (parent === undefined) roots.push(node)
    else parent.children.push(node)
  }
  return { roots, byId }
}

export const isFolder = (node: DeckNode): boolean => node.children.length > 0

/** The deck and every deck under it, the deck first. */
export function subtree(node: DeckNode): DeckNode[] {
  const found: DeckNode[] = []
  const pending = [node]
  // Terminates: each pass removes one node, and the tree was built from a finite list.
  while (pending.length > 0) {
    const next = pending.pop()
    if (next === undefined) break
    found.push(next)
    for (let index = next.children.length - 1; index >= 0; index -= 1) {
      const child = next.children[index]
      if (child !== undefined) pending.push(child)
    }
  }
  return found
}

/** Lessons (decks holding cards of their own) under a deck, and how many are on. */
export function lessonCount(node: DeckNode): { on: number; total: number } {
  const lessons = subtree(node).filter((each) => !each.filtered && each.ownCards > 0)
  return { on: lessons.filter((each) => each.ownActive > 0).length, total: lessons.length }
}

export function switchState(node: DeckNode): SwitchState {
  const { on, total } = lessonCount(node)
  if (total === 0) return 'empty'
  if (on === 0) return 'off'
  return on === total ? 'on' : 'mixed'
}

/** The folders from the top down to `id`, `id` included; empty if it's gone. */
export function pathTo(tree: DeckTree, id: number): DeckNode[] {
  const path: DeckNode[] = []
  let node = tree.byId.get(id)
  // Terminates: parent links come from a pre-ordered list, so they can't loop
  // back; the depth guard catches a malformed reply anyway.
  while (node !== undefined && path.length <= tree.byId.size) {
    path.unshift(node)
    node = node.parentId === null ? undefined : tree.byId.get(node.parentId)
  }
  return path
}
