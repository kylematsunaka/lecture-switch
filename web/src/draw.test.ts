import { describe, expect, test } from 'vitest'
import { styleFor, type Mark } from './annotate'
import { canvasMeasure, drawMark, drawScene, fontFor, type Canvas2D } from './draw'

/** A canvas stand-in that records what was drawn (jsdom has no 2D canvas). */
function recorder() {
  const calls: { name: string; args: unknown[]; strokeStyle?: unknown; fillStyle?: unknown }[] = []
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push({ name, args, strokeStyle: context.strokeStyle, fillStyle: context.fillStyle })
    }
  const context: Canvas2D = {
    font: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    strokeStyle: '',
    fillStyle: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    beginPath: record('beginPath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    stroke: record('stroke'),
    fill: record('fill'),
    arc: record('arc'),
    closePath: record('closePath'),
    strokeRect: record('strokeRect'),
    fillText: record('fillText'),
    roundRect: record('roundRect'),
    setLineDash: record('setLineDash'),
    drawImage: record('drawImage'),
    save: record('save'),
    restore: record('restore'),
    setTransform: record('setTransform'),
    clearRect: record('clearRect'),
    measureText: (text: string) => ({ width: text.length * 10 }) as TextMetrics,
  }
  return { context, calls, named: (name: string) => calls.filter((call) => call.name === name) }
}

const style = styleFor(800, 600)
const measure = (text: string) => text.length * 10
const label: Mark = {
  id: 1,
  color: 'clay',
  kind: 'label',
  target: { x: 10, y: 10 },
  at: { x: 200, y: 50 },
  text: 'Deltoid',
}

describe('drawMark', () => {
  test('a label is a haloed leader line, a dot and a text box in its colour', () => {
    const { context, named } = recorder()
    drawMark(context, label, style, measure)
    const strokes = named('stroke')
    // Halo first, then the coloured line, then the text box outline.
    expect(strokes.map((call) => call.strokeStyle)).toEqual([
      'rgba(255, 255, 255, 0.9)',
      '#b4513a',
      '#b4513a',
    ])
    expect(named('arc')).toHaveLength(2)
    expect(named('fillText')[0]?.args).toEqual(['Deltoid', 200, 50])
  })

  test('an arrow draws a line and two head strokes from the tip', () => {
    const { context, named } = recorder()
    drawMark(
      context,
      { id: 2, color: 'ink', kind: 'arrow', from: { x: 0, y: 0 }, to: { x: 100, y: 0 } },
      style,
      measure,
    )
    // Line plus two head strokes, drawn twice (halo and colour).
    expect(named('moveTo')).toHaveLength(6)
    expect(named('stroke').at(-1)?.strokeStyle).toBe('#26241f')
  })

  test('a box is an outline, never filled', () => {
    const { context, named } = recorder()
    drawMark(
      context,
      { id: 3, color: 'sea', kind: 'box', from: { x: 0, y: 0 }, to: { x: 50, y: 40 } },
      style,
      measure,
    )
    expect(named('fill')).toHaveLength(0)
    expect(named('closePath')).toHaveLength(2)
  })

  test('an empty text box still draws, so a new label is visible while typing', () => {
    const { context, named } = recorder()
    drawMark(
      context,
      { id: 4, color: 'clay', kind: 'text', at: { x: 5, y: 5 }, text: '' },
      style,
      measure,
    )
    expect(named('roundRect')).toHaveLength(1)
    expect(named('fillText')[0]?.args[0]).toBe(' ')
  })
})

describe('drawScene', () => {
  test('draws the picture under its marks at the given scale, and outlines the selection', () => {
    const { context, calls } = recorder()
    drawScene(
      context,
      {
        image: {} as CanvasImageSource,
        width: 800,
        height: 600,
        marks: [label],
        style,
        selectedId: 1,
      },
      0.5,
    )
    const names = calls.map((call) => call.name)
    expect(names.indexOf('drawImage')).toBeLessThan(names.indexOf('fillText'))
    expect(calls.find((call) => call.name === 'setTransform' && call.args[0] === 0.5)).toBeTruthy()
    expect(names).toContain('strokeRect')
  })

  test('nothing selected, no outline', () => {
    const { context, calls } = recorder()
    drawScene(
      context,
      {
        image: {} as CanvasImageSource,
        width: 800,
        height: 600,
        marks: [label],
        style,
        selectedId: null,
      },
      1,
    )
    expect(calls.map((call) => call.name)).not.toContain('strokeRect')
  })
})

test('canvasMeasure sets the font it measures with', () => {
  const { context } = recorder()
  expect(canvasMeasure(context)('abcd', 20)).toBe(40)
  expect(context.font).toBe(fontFor(20))
})
