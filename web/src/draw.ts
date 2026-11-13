/**
 * Draws a picture and its marks on a canvas, in image pixels. The editor and
 * the saved picture both call this, so what you see is what gets saved.
 */

import {
  MARK_COLORS,
  spanRect,
  textRect,
  type Mark,
  type MarkStyle,
  type Measure,
  type Point,
} from './annotate'

/** The parts of CanvasRenderingContext2D this file uses, so tests can pass a recorder. */
export type Canvas2D = Pick<
  CanvasRenderingContext2D,
  | 'beginPath'
  | 'moveTo'
  | 'lineTo'
  | 'stroke'
  | 'fill'
  | 'arc'
  | 'closePath'
  | 'strokeRect'
  | 'fillText'
  | 'measureText'
  | 'roundRect'
  | 'setLineDash'
  | 'drawImage'
  | 'save'
  | 'restore'
  | 'setTransform'
  | 'clearRect'
> & {
  font: string
  lineWidth: number
  lineCap: CanvasLineCap
  lineJoin: CanvasLineJoin
  strokeStyle: string | CanvasGradient | CanvasPattern
  fillStyle: string | CanvasGradient | CanvasPattern
  textAlign: CanvasTextAlign
  textBaseline: CanvasTextBaseline
}

const HALO = 'rgba(255, 255, 255, 0.9)'
const PAPER = '#ffffff'
const INK = '#1a1a1a'
const SELECTION = '#4e7196'

export const fontFor = (size: number): string =>
  `600 ${size}px "IBM Plex Sans", -apple-system, "Segoe UI", sans-serif`

/** A Measure backed by a canvas context. */
export function canvasMeasure(context: Pick<Canvas2D, 'measureText'> & { font: string }): Measure {
  return (text, fontSize) => {
    context.font = fontFor(fontSize)
    return context.measureText(text).width
  }
}

export interface Scene {
  image: CanvasImageSource
  width: number
  height: number
  marks: readonly Mark[]
  style: MarkStyle
  selectedId: number | null
}

/**
 * Draws the scene. `scale` maps image pixels to canvas pixels (display size
 * times device pixel ratio in the editor; the export ratio when saving).
 */
export function drawScene(context: Canvas2D, scene: Scene, scale: number): void {
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, scene.width * scale, scene.height * scale)
  context.setTransform(scale, 0, 0, scale, 0, 0)
  context.drawImage(scene.image, 0, 0, scene.width, scene.height)
  const measure = canvasMeasure(context)
  for (const mark of scene.marks) {
    drawMark(context, mark, scene.style, measure)
    if (mark.id === scene.selectedId) drawSelection(context, mark, scene.style, measure)
  }
}

export function drawMark(context: Canvas2D, mark: Mark, style: MarkStyle, measure: Measure): void {
  const color = MARK_COLORS[mark.color]
  context.lineCap = 'round'
  context.lineJoin = 'round'
  switch (mark.kind) {
    case 'arrow':
      haloStroke(context, style, color, () => arrowPath(context, mark.from, mark.to, style))
      return
    case 'box': {
      const rect = spanRect(mark.from, mark.to)
      haloStroke(context, style, color, () => {
        context.beginPath()
        context.moveTo(rect.x, rect.y)
        context.lineTo(rect.x + rect.width, rect.y)
        context.lineTo(rect.x + rect.width, rect.y + rect.height)
        context.lineTo(rect.x, rect.y + rect.height)
        context.closePath()
      })
      return
    }
    case 'label':
      haloStroke(context, style, color, () => {
        context.beginPath()
        context.moveTo(mark.target.x, mark.target.y)
        context.lineTo(mark.at.x, mark.at.y)
      })
      drawDot(context, mark.target, style, color)
      drawTextBox(context, mark.at, mark.text, style, color, measure)
      return
    case 'text':
      drawTextBox(context, mark.at, mark.text, style, color, measure)
  }
}

/** A white line under the coloured one, so marks read on dark and light photos alike. */
function haloStroke(context: Canvas2D, style: MarkStyle, color: string, path: () => void) {
  path()
  context.strokeStyle = HALO
  context.lineWidth = style.line + 3 * style.unit
  context.stroke()
  path()
  context.strokeStyle = color
  context.lineWidth = style.line
  context.stroke()
}

function arrowPath(context: Canvas2D, from: Point, to: Point, style: MarkStyle) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  const head = 14 * style.unit
  context.beginPath()
  context.moveTo(from.x, from.y)
  context.lineTo(to.x, to.y)
  for (const side of [-1, 1]) {
    context.moveTo(to.x, to.y)
    context.lineTo(
      to.x - head * Math.cos(angle + (side * Math.PI) / 7),
      to.y - head * Math.sin(angle + (side * Math.PI) / 7),
    )
  }
}

function drawDot(context: Canvas2D, at: Point, style: MarkStyle, color: string) {
  context.beginPath()
  context.arc(at.x, at.y, style.dot + 2 * style.unit, 0, Math.PI * 2)
  context.fillStyle = PAPER
  context.fill()
  context.beginPath()
  context.arc(at.x, at.y, style.dot, 0, Math.PI * 2)
  context.fillStyle = color
  context.fill()
}

function drawTextBox(
  context: Canvas2D,
  at: Point,
  text: string,
  style: MarkStyle,
  color: string,
  measure: Measure,
) {
  const shown = text === '' ? ' ' : text
  const rect = textRect(at, shown, style, measure)
  context.beginPath()
  context.roundRect(rect.x, rect.y, rect.width, rect.height, 4 * style.unit)
  context.fillStyle = PAPER
  context.fill()
  context.strokeStyle = color
  context.lineWidth = 2 * style.unit
  context.stroke()
  context.font = fontFor(style.font)
  context.fillStyle = INK
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(shown, at.x, at.y)
}

function drawSelection(context: Canvas2D, mark: Mark, style: MarkStyle, measure: Measure) {
  const points: Point[] =
    mark.kind === 'label'
      ? [mark.target, ...corners(textRect(mark.at, mark.text || ' ', style, measure))]
      : mark.kind === 'text'
        ? corners(textRect(mark.at, mark.text || ' ', style, measure))
        : [mark.from, mark.to]
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const margin = 6 * style.unit
  context.save()
  context.setLineDash([6 * style.unit, 4 * style.unit])
  context.strokeStyle = SELECTION
  context.lineWidth = 1.5 * style.unit
  context.strokeRect(
    Math.min(...xs) - margin,
    Math.min(...ys) - margin,
    Math.max(...xs) - Math.min(...xs) + margin * 2,
    Math.max(...ys) - Math.min(...ys) + margin * 2,
  )
  context.restore()
}

function corners(rect: { x: number; y: number; width: number; height: number }): Point[] {
  return [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
  ]
}
