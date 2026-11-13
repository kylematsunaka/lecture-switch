/**
 * The picture editor's model: marks drawn on an image, in the image's own
 * pixels, so the editor and the saved picture place them identically.
 *
 * - label: a dot on the part, a leader line, and a text box (a callout)
 * - arrow: a line with a head at its end
 * - box: an outlined rectangle
 * - text: a text box on its own
 */

export const TOOLS = ['move', 'label', 'arrow', 'box', 'text'] as const
export type Tool = (typeof TOOLS)[number]

// Muted, but strong enough to read on a photo: clay, ink and sea glass.
export const MARK_COLORS = {
  clay: '#b4513a',
  ink: '#26241f',
  sea: '#2f6f73',
} as const
export type MarkColor = keyof typeof MARK_COLORS

export interface Point {
  x: number
  y: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

interface MarkBase {
  id: number
  color: MarkColor
}

export type Mark =
  | (MarkBase & { kind: 'label'; target: Point; at: Point; text: string })
  | (MarkBase & { kind: 'arrow'; from: Point; to: Point })
  | (MarkBase & { kind: 'box'; from: Point; to: Point })
  | (MarkBase & { kind: 'text'; at: Point; text: string })

export type NewMark = Mark extends infer M ? (M extends Mark ? Omit<M, 'id'> : never) : never

/** Sizes in image pixels, scaled to the picture so marks look alike on any photo. */
export interface MarkStyle {
  unit: number
  font: number
  line: number
  pad: number
  dot: number
}

/** Text width in image pixels at a font size. The canvas measures; tests fake it. */
export type Measure = (text: string, fontSize: number) => number

export const MAX_EXPORT_SIDE = 1600
export const MAX_TEXT_CHARS = 80
const MAX_UNDO = 50

export function styleFor(width: number, height: number): MarkStyle {
  const unit = Math.max(1, Math.max(width, height) / 800)
  return { unit, font: 18 * unit, line: 3 * unit, pad: 6 * unit, dot: 5 * unit }
}

/** A text box centred on `at`. */
export function textRect(at: Point, text: string, style: MarkStyle, measure: Measure): Rect {
  const width = measure(text, style.font) + style.pad * 2
  const height = style.font * 1.25 + style.pad * 2
  return { x: at.x - width / 2, y: at.y - height / 2, width, height }
}

/** The rectangle two corners span, whichever way they were dragged. */
export function spanRect(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  }
}

export function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared))
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy))
}

const inside = (point: Point, rect: Rect, slack: number): boolean =>
  point.x >= rect.x - slack &&
  point.x <= rect.x + rect.width + slack &&
  point.y >= rect.y - slack &&
  point.y <= rect.y + rect.height + slack

/** The topmost mark under `point`, or null. `slack` widens thin lines for a finger or mouse. */
export function hitTest(
  marks: readonly Mark[],
  point: Point,
  style: MarkStyle,
  measure: Measure,
  slack: number,
): Mark | null {
  for (let index = marks.length - 1; index >= 0; index -= 1) {
    const mark = marks[index]
    if (mark === undefined) continue
    if (isHit(mark, point, style, measure, slack)) return mark
  }
  return null
}

function isHit(mark: Mark, point: Point, style: MarkStyle, measure: Measure, slack: number) {
  switch (mark.kind) {
    case 'label':
      return (
        inside(point, textRect(mark.at, mark.text, style, measure), slack) ||
        distanceToSegment(point, mark.target, mark.at) <= slack ||
        Math.hypot(point.x - mark.target.x, point.y - mark.target.y) <= style.dot + slack
      )
    case 'text':
      return inside(point, textRect(mark.at, mark.text, style, measure), slack)
    case 'arrow':
      return distanceToSegment(point, mark.from, mark.to) <= slack
    case 'box': {
      // The outline, not the inside, so a box never hides the marks within it.
      const rect = spanRect(mark.from, mark.to)
      const corners = [
        { x: rect.x, y: rect.y },
        { x: rect.x + rect.width, y: rect.y },
        { x: rect.x + rect.width, y: rect.y + rect.height },
        { x: rect.x, y: rect.y + rect.height },
      ] as const
      return corners.some(
        (corner, index) => distanceToSegment(point, corner, corners[(index + 1) % 4]!) <= slack,
      )
    }
  }
}

/** The mark moved by (dx, dy), every point of it. */
export function moveMark<M extends Mark>(mark: M, dx: number, dy: number): M {
  const shift = (point: Point): Point => ({ x: point.x + dx, y: point.y + dy })
  switch (mark.kind) {
    case 'label':
      return { ...mark, target: shift(mark.target), at: shift(mark.at) }
    case 'text':
      return { ...mark, at: shift(mark.at) }
    case 'arrow':
    case 'box':
      return { ...mark, from: shift(mark.from), to: shift(mark.to) }
  }
  return mark
}

/**
 * Which part of a mark a drag grabs. A label's text box moves on its own, so
 * the dot stays on the part it names; its dot re-points it. An arrow's or a
 * box's drawn ends reshape it. Anywhere else moves the whole mark.
 */
export type MarkPart = 'whole' | 'text' | 'target' | 'from' | 'to'

export function hitPart(
  mark: Mark,
  point: Point,
  style: MarkStyle,
  measure: Measure,
  slack: number,
): MarkPart {
  const near = (spot: Point) => Math.hypot(point.x - spot.x, point.y - spot.y) <= style.dot + slack
  if (mark.kind === 'label') {
    if (inside(point, textRect(mark.at, mark.text, style, measure), slack)) return 'text'
    if (near(mark.target)) return 'target'
  } else if (mark.kind === 'arrow' || mark.kind === 'box') {
    if (near(mark.to)) return 'to'
    if (near(mark.from)) return 'from'
  }
  return 'whole'
}

/** The mark with one part (or all of it) moved by (dx, dy). */
export function moveMarkPart(mark: Mark, part: MarkPart, dx: number, dy: number): Mark {
  const shift = (point: Point): Point => ({ x: point.x + dx, y: point.y + dy })
  if (mark.kind === 'label' && part === 'text') return { ...mark, at: shift(mark.at) }
  if (mark.kind === 'label' && part === 'target') return { ...mark, target: shift(mark.target) }
  if ((mark.kind === 'arrow' || mark.kind === 'box') && part === 'from') {
    return { ...mark, from: shift(mark.from) }
  }
  if ((mark.kind === 'arrow' || mark.kind === 'box') && part === 'to') {
    return { ...mark, to: shift(mark.to) }
  }
  return moveMark(mark, dx, dy)
}

/** Where a label's text goes when it was placed with a click, not a drag. */
export function defaultLabelSpot(target: Point, style: MarkStyle, bounds: Rect): Point {
  const offset = 60 * style.unit
  const x =
    target.x + offset <= bounds.width - 40 * style.unit ? target.x + offset : target.x - offset
  const y = target.y - offset >= 20 * style.unit ? target.y - offset : target.y + offset
  return { x, y }
}

/** Display size for an image inside a box, never upscaled. */
export function fitSize(width: number, height: number, maxWidth: number, maxHeight: number) {
  const scale = Math.min(1, maxWidth / width, maxHeight / height)
  return { width: Math.round(width * scale), height: Math.round(height * scale), scale }
}

/** The saved picture's size: the longest side at most MAX_EXPORT_SIDE. */
export function exportSize(width: number, height: number) {
  return fitSize(width, height, MAX_EXPORT_SIDE, MAX_EXPORT_SIDE)
}

// History. Dragging updates a mark many times; "begin" records one undo step
// before the first change so the whole drag undoes at once.

export interface MarksState {
  marks: Mark[]
  undo: Mark[][]
  nextId: number
}

export type MarksAction =
  | { type: 'add'; mark: NewMark }
  | { type: 'begin' }
  | { type: 'update'; mark: Mark }
  | { type: 'remove'; id: number }
  | { type: 'undo' }
  | { type: 'clear' }

export const EMPTY_MARKS: MarksState = { marks: [], undo: [], nextId: 1 }

const remember = (state: MarksState): Mark[][] => [...state.undo, state.marks].slice(-MAX_UNDO)

export function marksReducer(state: MarksState, action: MarksAction): MarksState {
  switch (action.type) {
    case 'add':
      return {
        marks: [...state.marks, { ...action.mark, id: state.nextId }],
        undo: remember(state),
        nextId: state.nextId + 1,
      }
    case 'begin':
      return { ...state, undo: remember(state) }
    case 'update':
      return {
        ...state,
        marks: state.marks.map((mark) => (mark.id === action.mark.id ? action.mark : mark)),
      }
    case 'remove':
      if (!state.marks.some((mark) => mark.id === action.id)) return state
      return {
        ...state,
        marks: state.marks.filter((mark) => mark.id !== action.id),
        undo: remember(state),
      }
    case 'undo': {
      const previous = state.undo.at(-1)
      if (previous === undefined) return state
      return { ...state, marks: previous, undo: state.undo.slice(0, -1) }
    }
    case 'clear':
      return EMPTY_MARKS
  }
  return state
}

/** How the mark list names a mark: its text, or what it is. */
export function describeMark(mark: Mark): string {
  if (mark.kind === 'label' || mark.kind === 'text') return mark.text || 'Empty label'
  return mark.kind === 'arrow' ? 'Arrow' : 'Box'
}
