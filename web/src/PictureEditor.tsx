import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import {
  defaultLabelSpot,
  describeMark,
  fitSize,
  hitPart,
  hitTest,
  MARK_COLORS,
  MAX_TEXT_CHARS,
  moveMarkPart,
  styleFor,
  type Mark,
  type MarkColor,
  type MarksAction,
  type MarkPart,
  type MarksState,
  type Point,
  type Tool,
} from './annotate'
import { canvasMeasure, drawScene, type Canvas2D } from './draw'
import { Icon, type IconName } from './Icon'
import type { LoadedPicture } from './picture'

const MAX_DISPLAY_HEIGHT = 520
// A press that moves less than this (in screen pixels) is a click, not a drag.
const CLICK_SLOP = 6
const HIT_SLOP = 8

const TOOL_CHOICES: readonly { value: Tool; label: string; icon: IconName; hint: string }[] = [
  {
    value: 'label',
    label: 'Label',
    icon: 'label',
    hint: 'Click a part to label it, or drag from the part to where the text goes.',
  },
  { value: 'arrow', label: 'Arrow', icon: 'arrow', hint: 'Drag from the start to the tip.' },
  { value: 'box', label: 'Box', icon: 'box', hint: 'Drag across the area to outline.' },
  { value: 'text', label: 'Text', icon: 'text', hint: 'Click where the text goes.' },
  {
    value: 'move',
    label: 'Move',
    icon: 'pointer',
    hint: "Drag a label's text to move it, or its dot to re-point it. Double-click to change the text.",
  },
]

const COLOR_NAMES: Record<MarkColor, string> = { clay: 'Clay', ink: 'Ink', sea: 'Sea glass' }

type Drag =
  | { kind: 'move'; id: number; start: Point; original: Mark; part: MarkPart }
  | { kind: 'label'; id: number; start: Point }
  | { kind: 'shape'; id: number; start: Point }

interface Editing {
  id: number
  /** Just placed: cancelling removes the mark rather than restoring old text. */
  fresh: boolean
}

/** Label a picture the way a PDF editor would: callouts, arrows, boxes and text. */
export function PictureEditor({
  picture,
  state,
  dispatch,
  onRemove,
}: {
  picture: LoadedPicture
  state: MarksState
  dispatch: Dispatch<MarksAction>
  onRemove: () => void
}) {
  const [tool, setTool] = useState<Tool>('label')
  const [color, setColor] = useState<MarkColor>('clay')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [maxWidth, setMaxWidth] = useState(640)
  const frameRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dragRef = useRef<Drag | null>(null)

  const style = styleFor(picture.width, picture.height)
  const display = fitSize(picture.width, picture.height, maxWidth, MAX_DISPLAY_HEIGHT)
  const scale = display.scale
  const marks = state.marks

  // Fit the canvas to the column, and refit when the window is resized.
  useLayoutEffect(() => {
    const frame = frameRef.current
    if (frame === null) return
    const measure = () => setMaxWidth(Math.max(200, frame.clientWidth))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d') as Canvas2D | null | undefined
    if (canvas === null || context === null || context === undefined) return
    const ratio = window.devicePixelRatio || 1
    canvas.width = Math.round(display.width * ratio)
    canvas.height = Math.round(display.height * ratio)
    drawScene(
      context,
      {
        image: picture.image,
        width: picture.width,
        height: picture.height,
        marks,
        style,
        selectedId,
      },
      scale * ratio,
    )
  }, [picture, marks, style, selectedId, scale, display.width, display.height])

  const measure = (text: string, size: number): number => {
    const context = canvasRef.current?.getContext('2d') as Canvas2D | null | undefined
    return context ? canvasMeasure(context)(text, size) : text.length * size * 0.55
  }

  const toImage = (event: PointerEvent<HTMLCanvasElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale }
  }

  const find = (id: number): Mark | undefined => marks.find((mark) => mark.id === id)

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (editing !== null) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const point = toImage(event)
    const id = state.nextId
    if (tool === 'move') {
      const hit = hitTest(marks, point, style, measure, HIT_SLOP / scale)
      setSelectedId(hit?.id ?? null)
      if (hit !== null) {
        dispatch({ type: 'begin' })
        dragRef.current = {
          kind: 'move',
          id: hit.id,
          start: point,
          original: hit,
          part: hitPart(hit, point, style, measure, HIT_SLOP / scale),
        }
      }
      return
    }
    if (tool === 'text') {
      dispatch({ type: 'add', mark: { kind: 'text', at: point, text: '', color } })
      setSelectedId(id)
      setEditing({ id, fresh: true })
      return
    }
    if (tool === 'label') {
      dispatch({ type: 'add', mark: { kind: 'label', target: point, at: point, text: '', color } })
      dragRef.current = { kind: 'label', id, start: point }
    } else {
      dispatch({ type: 'add', mark: { kind: tool, from: point, to: point, color } })
      dragRef.current = { kind: 'shape', id, start: point }
    }
    setSelectedId(id)
  }

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    if (drag === null) return
    const mark = find(drag.id)
    if (mark === undefined) return
    const point = toImage(event)
    if (drag.kind === 'move') {
      // From where the drag started, so moves between renders can't be lost.
      const dx = point.x - drag.start.x
      const dy = point.y - drag.start.y
      dispatch({ type: 'update', mark: moveMarkPart(drag.original, drag.part, dx, dy) })
    } else if (mark.kind === 'label') {
      dispatch({ type: 'update', mark: { ...mark, at: point } })
    } else if (mark.kind === 'arrow' || mark.kind === 'box') {
      dispatch({ type: 'update', mark: { ...mark, to: point } })
    }
  }

  const onPointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    dragRef.current = null
    if (drag === null || drag.kind === 'move') return
    const mark = find(drag.id)
    if (mark === undefined) return
    const point = toImage(event)
    const clicked = Math.hypot(point.x - drag.start.x, point.y - drag.start.y) * scale < CLICK_SLOP
    if (drag.kind === 'label') {
      if (clicked && mark.kind === 'label') {
        const bounds = { x: 0, y: 0, width: picture.width, height: picture.height }
        dispatch({
          type: 'update',
          mark: { ...mark, at: defaultLabelSpot(mark.target, style, bounds) },
        })
      }
      setEditing({ id: drag.id, fresh: true })
    } else if (clicked) {
      // A click with Arrow or Box draws nothing; take the empty mark back out.
      dispatch({ type: 'undo' })
      setSelectedId(null)
    }
  }

  const onDoubleClick = () => {
    const mark = selectedId === null ? undefined : find(selectedId)
    if (mark !== undefined && (mark.kind === 'label' || mark.kind === 'text')) {
      dispatch({ type: 'begin' })
      setEditing({ id: mark.id, fresh: false })
    }
  }

  const onCanvasKey = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId !== null) {
      event.preventDefault()
      dispatch({ type: 'remove', id: selectedId })
      setSelectedId(null)
    } else if (event.key === 'Escape') {
      setSelectedId(null)
    } else if (event.key.toLowerCase() === 'z' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      dispatch({ type: 'undo' })
    }
  }

  const finishEditing = (cancel: boolean) => {
    if (editing === null) return
    const mark = find(editing.id)
    const empty = mark === undefined || !('text' in mark) || mark.text.trim() === ''
    if (cancel || empty) {
      // Fresh: undo the add. Re-edited: undo back to the text before editing,
      // or, if the text was cleared on purpose, remove the mark.
      if (editing.fresh || cancel) dispatch({ type: 'undo' })
      else dispatch({ type: 'remove', id: editing.id })
      setSelectedId(null)
    }
    setEditing(null)
    canvasRef.current?.focus()
  }

  const editingMark = editing === null ? undefined : find(editing.id)
  const hint = TOOL_CHOICES.find((choice) => choice.value === tool)?.hint ?? ''

  return (
    <div className="ls-picture">
      <div className="ls-picture-tools">
        <fieldset className="ls-segmented ls-tool-group">
          <legend className="ls-visually-hidden">Tool</legend>
          <div className="ls-segmented-options">
            {TOOL_CHOICES.map((choice) => (
              <label key={choice.value} className="ls-segment">
                <input
                  type="radio"
                  name="ls-picture-tool"
                  value={choice.value}
                  checked={tool === choice.value}
                  onChange={() => {
                    setTool(choice.value)
                    if (choice.value !== 'move') setSelectedId(null)
                  }}
                />
                <span>
                  <Icon name={choice.icon} />
                  {choice.label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="ls-swatches">
          <legend className="ls-visually-hidden">Colour</legend>
          {(Object.keys(MARK_COLORS) as MarkColor[]).map((name) => (
            <label key={name} className="ls-swatch" title={COLOR_NAMES[name]}>
              <input
                type="radio"
                name="ls-picture-color"
                value={name}
                checked={color === name}
                aria-label={COLOR_NAMES[name]}
                onChange={() => {
                  setColor(name)
                  const mark = selectedId === null ? undefined : find(selectedId)
                  if (mark !== undefined) {
                    dispatch({ type: 'begin' })
                    dispatch({ type: 'update', mark: { ...mark, color: name } })
                  }
                }}
              />
              <span style={{ background: MARK_COLORS[name] }} />
            </label>
          ))}
        </fieldset>
        <button
          type="button"
          className="ls-btn ls-btn-ghost ls-btn-small"
          disabled={state.undo.length === 0}
          onClick={() => dispatch({ type: 'undo' })}
        >
          <Icon name="undo" />
          Undo
        </button>
      </div>
      <p className="ls-hint">{hint}</p>
      <div className="ls-picture-frame" ref={frameRef}>
        <div className="ls-picture-stage" style={{ width: display.width, height: display.height }}>
          <canvas
            ref={canvasRef}
            className={`ls-picture-canvas ls-tool-${tool}`}
            style={{ width: display.width, height: display.height }}
            tabIndex={0}
            role="img"
            aria-label={`${picture.name}, ${marks.length} ${marks.length === 1 ? 'mark' : 'marks'}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onDoubleClick={onDoubleClick}
            onKeyDown={onCanvasKey}
          />
          {editingMark !== undefined && 'text' in editingMark && (
            <input
              className="ls-input ls-picture-text"
              aria-label="Label text"
              autoFocus
              maxLength={MAX_TEXT_CHARS}
              value={editingMark.text}
              style={{ left: editingMark.at.x * scale, top: editingMark.at.y * scale }}
              onChange={(event) =>
                dispatch({ type: 'update', mark: { ...editingMark, text: event.target.value } })
              }
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  finishEditing(false)
                } else if (event.key === 'Escape') {
                  event.preventDefault()
                  finishEditing(true)
                }
              }}
              onBlur={() => finishEditing(false)}
            />
          )}
        </div>
      </div>
      {marks.length > 0 && (
        <ul className="ls-mark-list" aria-label="Marks on this picture">
          {marks.map((mark) => (
            <li key={mark.id} className={mark.id === selectedId ? 'ls-selected' : undefined}>
              <span className="ls-mark-dot" style={{ background: MARK_COLORS[mark.color] }} />
              <button
                type="button"
                className="ls-mark-name"
                onClick={() => {
                  setTool('move')
                  setSelectedId(mark.id)
                }}
              >
                {describeMark(mark)}
              </button>
              <button
                type="button"
                className="ls-icon-button"
                aria-label={`Remove ${describeMark(mark)}`}
                onClick={() => {
                  dispatch({ type: 'remove', id: mark.id })
                  if (selectedId === mark.id) setSelectedId(null)
                }}
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="ls-btn ls-btn-ghost ls-btn-small" onClick={onRemove}>
        <Icon name="delete" />
        Remove picture
      </button>
    </div>
  )
}
