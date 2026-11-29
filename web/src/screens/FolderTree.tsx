import { useRef, useState } from 'react'
import type { Api } from '../api'
import { DeckSwitch, LoadError, SkeletonRows } from '../controls'
import { activeChoice, isPlain } from '../filing'
import { dueWordOf, foldersAt, type Folder, type FolderSection, type Sources } from '../folders'
import { breakable, formatCount } from '../format'
import { Icon } from '../Icon'
import { usePending } from '../layout'
import type { MenuPoint } from '../Menu'
import type { Place, Prefs } from '../storage'
import { pathTo, type DeckTree } from '../tree'
import type { GroupingsData } from '../types'
import { useLoad } from '../useLoad'

const INDENT = 24

export const placeKey = (place: Place): string => JSON.stringify(place)

type Groupings = Map<string, Promise<GroupingsData>>

/**
 * The folders inside one place, worked out the way the Cards tab does for the
 * open folder: a top-level deck opens filed the way that fits it (or the way
 * the student chose), and a grouping's folders come from Python.
 */
async function foldersInside(
  api: Api,
  place: Place,
  base: Sources,
  usu: boolean,
  folderBy: Prefs['folderBy'],
  groupings: Groupings,
): Promise<FolderSection[]> {
  const tree = base.decks
  const topDeckId =
    place.by === 'group'
      ? place.deckId
      : place.by === 'deck' && place.deckId !== null && tree !== null
        ? (pathTo(tree, place.deckId)[0]?.id ?? null)
        : null
  let here = place
  if (topDeckId !== null) {
    const key = `${topDeckId}:${usu}`
    const asked = groupings.get(key) ?? api.groupings(topDeckId, usu)
    groupings.set(key, asked)
    const choices = await asked
    if (place.by === 'group' && !choices.choices.some((choice) => choice.id === place.grouping)) {
      here = { by: 'deck', deckId: place.deckId }
    }
    const active = activeChoice(choices, folderBy[String(topDeckId)])
    if (here.by === 'deck' && here.deckId === topDeckId && !isPlain(active)) {
      here = { by: 'group', deckId: topDeckId, grouping: active, path: [] }
    }
  }
  if (here.by !== 'group') return foldersAt(here, { ...base, group: null })
  const data = await api.groupFolders(here.deckId, here.grouping, here.path)
  return foldersAt(here, { ...base, group: { place: here, folders: data.folders } })
}

/** The folders that have to be open for `place` to be on screen, `place` included. */
export function openFor(place: Place, tree: DeckTree | null): string[] {
  if (place.by === 'deck') {
    if (place.deckId === null || tree === null) return []
    return pathTo(tree, place.deckId).map((node) => placeKey({ by: 'deck', deckId: node.id }))
  }
  if (place.by === 'group') {
    const keys = [placeKey({ by: 'deck', deckId: place.deckId })]
    for (let length = 1; length <= place.path.length; length += 1) {
      keys.push(placeKey({ ...place, path: place.path.slice(0, length) }))
    }
    return keys
  }
  if (place.by === 'tag') {
    if (place.tag === null) return []
    const parts = place.tag.split('::')
    return parts.map((_, index) =>
      placeKey({ by: 'tag', tag: parts.slice(0, index + 1).join('::') }),
    )
  }
  if (place.by === 'cleanup') return [placeKey({ by: 'cleanup', reason: null })]
  return []
}

/**
 * A row gets an arrow when it can hold folders. A top-level deck always can:
 * how it is filed (tags, topics, dates) isn't known until it is opened.
 */
const holdsFolders = (folder: Folder, depth: number): boolean =>
  folder.inside !== null ||
  (folder.place.by === 'deck' && depth === 0) ||
  (folder.place.by === 'cleanup' && folder.place.reason === null)

interface Shared {
  api: Api
  base: Sources
  usu: boolean
  folderBy: Prefs['folderBy']
  /** Bumped when cards change, so every open folder reads its counts again. */
  version: number
  /** The open folder, as asked for and as it resolved; either marks its row. */
  selected: readonly string[]
  busyKey: string | null
  isOpen: (key: string) => boolean
  groupings: Groupings
  onFold: (key: string) => void
  onSelect: (folder: Folder, depth: number) => void
  /** Turn a folder on or off; resolves to false when the change failed. */
  onToggle: (folder: Folder, on: boolean) => Promise<boolean>
  /** Open a folder's menu at a point; `opener` gets focus back when it closes. */
  onMenu?: ((folder: Folder, at: MenuPoint, opener: HTMLElement) => void) | undefined
}

/**
 * The Cards tab's folders as one tree: a folder opens under itself, and picking
 * one lists its cards beside the tree, so the way back is always on screen.
 */
export function FolderTree({
  top,
  at,
  extra,
  onSelect,
  ...shared
}: Omit<Shared, 'isOpen' | 'groupings' | 'onFold' | 'onSelect'> & {
  /** Where the tree starts: every deck, every tag, or every week. */
  top: Place
  /** The folder whose cards are listed; the tree opens down to it. */
  at: Place
  /** Sections added after the top level's own, such as the clean-up folder. */
  extra: FolderSection[]
  onSelect: (folder: Folder) => void
}) {
  // What the student opened or closed by hand; anything else follows the open folder.
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map())
  const groupings = useRef<Groupings>(new Map())
  const needed = new Set(openFor(at, shared.base.decks))
  const isOpen = (key: string) => chosen.get(key) ?? needed.has(key)
  const set = (key: string, open: boolean) =>
    setChosen((previous) => new Map(previous).set(key, open))
  return (
    <nav className="ls-ftree" aria-label="Folder tree">
      <Branch
        {...shared}
        place={top}
        depth={0}
        extra={extra}
        isOpen={isOpen}
        groupings={groupings.current}
        onFold={(key) => set(key, !isOpen(key))}
        onSelect={(folder, depth) => {
          // Picking a folder that holds folders also opens it.
          if (holdsFolders(folder, depth)) set(placeKey(folder.place), true)
          onSelect(folder)
        }}
      />
    </nav>
  )
}

function Branch({
  place,
  depth,
  extra = [],
  ...shared
}: Shared & { place: Place; depth: number; extra?: FolderSection[] }) {
  const { api, base, usu, folderBy, version, groupings } = shared
  const ready = base.decks !== null
  const loaded = useLoad<FolderSection[] | null>(
    () =>
      ready ? foldersInside(api, place, base, usu, folderBy, groupings) : Promise.resolve(null),
    `branch:${placeKey(place)}:${ready}:${version}:${usu}:${JSON.stringify(folderBy)}:${base.tags?.length ?? -1}:${base.packs?.length ?? -1}:${base.checkUp?.cards ?? -1}`,
  )
  if (loaded.state.status === 'error') {
    return <LoadError message={loaded.state.message} onRetry={loaded.reload} />
  }
  if (loaded.state.status === 'loading' || loaded.state.data === null) {
    return <SkeletonRows rows={depth === 0 ? 4 : 2} label="Loading folders" />
  }
  const sections = [...loaded.state.data, ...extra].filter((section) => section.folders.length > 0)
  if (sections.length === 0) {
    // A deck with nothing to file by simply has nothing under it.
    return depth === 0 ? <p className="ls-empty">No folders here yet.</p> : null
  }
  return (
    <ul className="ls-ftree-list">
      {sections.map((section, index) => (
        <li key={section.heading ?? `section-${index}`} className="ls-ftree-section">
          {section.heading !== null && <p className="ls-overline">{section.heading}</p>}
          <ul className="ls-ftree-list">
            {section.folders.map((folder) => (
              <Node key={folder.key} folder={folder} depth={depth} {...shared} />
            ))}
          </ul>
        </li>
      ))}
    </ul>
  )
}

function Node({ folder, depth, ...shared }: Shared & { folder: Folder; depth: number }) {
  const key = placeKey(folder.place)
  const expandable = holdsFolders(folder, depth)
  const open = expandable && shared.isOpen(key)
  const current = shared.selected.includes(key)
  // The switch moves at once; the counts catch up when Anki has saved it.
  const pending = usePending(folder.state, `${folder.cards}:${folder.active}`)
  const off = folder.cards > 0 && (pending.waiting ? pending.shown === 'off' : folder.active === 0)
  return (
    <li>
      <div
        className={`ls-tree-row ls-ftree-row${folder.inside !== null ? ' ls-tree-folder' : ''}${off ? ' ls-off' : ''}`}
        data-depth={Math.min(depth, 3)}
        style={{ paddingLeft: 4 + depth * INDENT }}
        onContextMenu={(event) => {
          if (shared.onMenu === undefined) return
          event.preventDefault()
          const row = event.currentTarget
          const opener = row.querySelector<HTMLElement>('.ls-ftree-open') ?? row
          // A menu asked for from the keyboard has no pointer: open it under the row.
          const box = row.getBoundingClientRect()
          const at =
            event.clientX !== 0 || event.clientY !== 0
              ? { x: event.clientX, y: event.clientY }
              : { x: box.left + 40, y: box.bottom - 6 }
          shared.onMenu(folder, at, opener)
        }}
      >
        {expandable ? (
          <button
            type="button"
            className="ls-tree-fold"
            aria-expanded={open}
            aria-label={`${open ? 'Collapse' : 'Expand'} ${folder.title}`}
            onClick={() => shared.onFold(key)}
          >
            <Icon name="chevron" />
          </button>
        ) : (
          <span className="ls-tree-fold" aria-hidden="true" />
        )}
        <button
          type="button"
          className="ls-ftree-open"
          aria-current={current ? 'true' : undefined}
          aria-label={`Open ${folder.title}`}
          onClick={() => shared.onSelect(folder, depth)}
        >
          <Icon name={folder.inside !== null ? 'folder' : 'list'} />
          <span className="ls-row-text">
            <span className="ls-item-names">
              <span className="ls-item-title">
                {folder.order !== null && (
                  <span className="ls-num ls-order">{String(folder.order).padStart(2, '0')}</span>
                )}
                <span className="ls-item-name">{breakable(folder.title)}</span>
              </span>
              {folder.sub !== null && <span className="ls-item-sub">{breakable(folder.sub)}</span>}
            </span>
            <span className="ls-row-meta">
              <span className="ls-num">{formatCount(folder.cards)}</span>{' '}
              {folder.cards === 1 ? 'card' : 'cards'}
              {folder.due !== null && folder.due > 0 && (
                <>
                  {' · '}
                  <span className="ls-num">{formatCount(folder.due)}</span> {dueWordOf(folder)}
                </>
              )}
            </span>
          </span>
        </button>
        {folder.target !== null && pending.shown !== null && (
          <span className="ls-row-switch">
            <DeckSwitch
              name={folder.title}
              state={pending.shown}
              detail={pending.waiting ? (pending.shown === 'on' ? 'On' : 'Off') : folder.detail}
              busy={false}
              onChange={(on) => {
                pending.start(on ? 'on' : 'off')
                void shared.onToggle(folder, on).then((done) => {
                  if (!done) pending.clear()
                })
              }}
            />
          </span>
        )}
      </div>
      {open && <Branch {...shared} place={folder.place} depth={depth + 1} />}
    </li>
  )
}
