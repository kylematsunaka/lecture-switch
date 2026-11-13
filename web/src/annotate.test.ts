import { describe, expect, test } from 'vitest'
import {
  defaultLabelSpot,
  describeMark,
  distanceToSegment,
  EMPTY_MARKS,
  exportSize,
  fitSize,
  hitTest,
  marksReducer,
  hitPart,
  moveMark,
  moveMarkPart,
  spanRect,
  styleFor,
  textRect,
  type Mark,
  type MarksState,
} from './annotate'

// Every character is 10 pixels wide at any size: easy sums.
const measure = (text: string) => text.length * 10
const style = styleFor(800, 600)

const label: Mark = {
  id: 1,
  color: 'clay',
  kind: 'label',
  target: { x: 100, y: 100 },
  at: { x: 300, y: 100 },
  text: 'Trapezius',
}
const box: Mark = {
  id: 2,
  color: 'ink',
  kind: 'box',
  from: { x: 400, y: 300 },
  to: { x: 500, y: 400 },
}
const arrow: Mark = {
  id: 3,
  color: 'sea',
  kind: 'arrow',
  from: { x: 0, y: 500 },
  to: { x: 200, y: 500 },
}

describe('geometry', () => {
  test('marks scale with the picture, never below one unit', () => {
    expect(styleFor(800, 600).unit).toBe(1)
    expect(styleFor(400, 300).unit).toBe(1)
    expect(styleFor(3200, 2400)).toMatchObject({ unit: 4, font: 72, line: 12 })
  })

  test('a text box is centred on its point', () => {
    const rect = textRect({ x: 300, y: 100 }, 'abc', style, measure)
    expect(rect.width).toBe(30 + style.pad * 2)
    expect(rect.x + rect.width / 2).toBe(300)
    expect(rect.y + rect.height / 2).toBe(100)
  })

  test('a dragged rectangle is the same whichever way it was drawn', () => {
    expect(spanRect({ x: 10, y: 50 }, { x: 0, y: 20 })).toEqual({
      x: 0,
      y: 20,
      width: 10,
      height: 30,
    })
  })

  test('distance to a segment clamps to its ends', () => {
    expect(distanceToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(3)
    expect(distanceToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5)
    expect(distanceToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBe(5)
  })

  test('the picture fits its box without being enlarged', () => {
    const fitted = fitSize(1600, 1200, 800, 520)
    expect(fitted).toMatchObject({ width: 693, height: 520 })
    expect(fitted.scale).toBeCloseTo(520 / 1200)
    expect(fitSize(400, 300, 800, 520)).toEqual({ width: 400, height: 300, scale: 1 })
    expect(exportSize(4000, 3000)).toMatchObject({ width: 1600, height: 1200 })
  })

  test('a clicked label puts its text up and to the right, inside the picture', () => {
    const bounds = { x: 0, y: 0, width: 800, height: 600 }
    expect(defaultLabelSpot({ x: 100, y: 300 }, style, bounds)).toEqual({ x: 160, y: 240 })
    // Near the top-right corner it flips to the left and below.
    expect(defaultLabelSpot({ x: 780, y: 10 }, style, bounds)).toEqual({ x: 720, y: 70 })
  })
})

describe('hitTest', () => {
  const marks = [label, box, arrow]
  test.each([
    ['the label text', { x: 300, y: 100 }, 1],
    ['the label dot', { x: 102, y: 101 }, 1],
    ['the leader line', { x: 200, y: 103 }, 1],
    ['the box edge', { x: 450, y: 302 }, 2],
    ['the arrow', { x: 100, y: 498 }, 3],
  ])('finds %s', (_, point, id) => {
    expect(hitTest(marks, point, style, measure, 6)?.id).toBe(id)
  })

  test('the inside of a box and empty picture are misses', () => {
    expect(hitTest(marks, { x: 450, y: 350 }, style, measure, 6)).toBeNull()
    expect(hitTest(marks, { x: 700, y: 50 }, style, measure, 6)).toBeNull()
  })

  test('the mark drawn last wins where marks overlap', () => {
    const over = { ...label, id: 9, at: { x: 300, y: 100 } }
    expect(hitTest([label, over], { x: 300, y: 100 }, style, measure, 6)?.id).toBe(9)
  })
})

describe('moveMark', () => {
  test('moves every point of a mark', () => {
    expect(moveMark(label, 10, -5)).toMatchObject({
      target: { x: 110, y: 95 },
      at: { x: 310, y: 95 },
    })
    expect(moveMark(box, 1, 1)).toMatchObject({ from: { x: 401, y: 301 }, to: { x: 501, y: 401 } })
  })
})

describe('marksReducer', () => {
  // The reducer gives each new mark its own id, whatever the input carried.
  const add = (state: MarksState, mark: Mark) => marksReducer(state, { type: 'add', mark })

  test('adding gives ids in order and can be undone', () => {
    const one = add(EMPTY_MARKS, label)
    const two = add(one, box)
    expect(two.marks.map((mark) => mark.id)).toEqual([1, 2])
    expect(marksReducer(two, { type: 'undo' }).marks.map((mark) => mark.id)).toEqual([1])
  })

  test('a drag is one undo step however many updates it takes', () => {
    let state = add(EMPTY_MARKS, label)
    state = marksReducer(state, { type: 'begin' })
    for (let step = 1; step <= 5; step += 1) {
      state = marksReducer(state, { type: 'update', mark: moveMark(label, step, 0) })
    }
    expect(state.marks[0]).toMatchObject({ at: { x: 305, y: 100 } })
    expect(marksReducer(state, { type: 'undo' }).marks[0]).toMatchObject({ at: { x: 300, y: 100 } })
  })

  test('removing records a step; removing nothing does not', () => {
    const state = add(EMPTY_MARKS, label)
    const removed = marksReducer(state, { type: 'remove', id: 1 })
    expect(removed.marks).toEqual([])
    expect(marksReducer(removed, { type: 'undo' }).marks).toHaveLength(1)
    expect(marksReducer(state, { type: 'remove', id: 99 })).toBe(state)
  })

  test('undo with nothing to undo changes nothing, and clear starts over', () => {
    expect(marksReducer(EMPTY_MARKS, { type: 'undo' })).toBe(EMPTY_MARKS)
    expect(marksReducer(add(EMPTY_MARKS, label), { type: 'clear' })).toEqual(EMPTY_MARKS)
  })

  test('history is capped', () => {
    let state = EMPTY_MARKS
    for (let index = 0; index < 80; index += 1) state = add(state, label)
    expect(state.undo).toHaveLength(50)
  })
})

test('describeMark names a mark by its text, or by what it is', () => {
  expect(describeMark(label)).toBe('Trapezius')
  expect(describeMark({ ...label, text: '' })).toBe('Empty label')
  expect(describeMark(box)).toBe('Box')
  expect(describeMark(arrow)).toBe('Arrow')
})

describe('moving part of a mark', () => {
  test("a label's text, dot and leader line are grabbed separately", () => {
    expect(hitPart(label, { x: 300, y: 100 }, style, measure, 6)).toBe('text')
    expect(hitPart(label, { x: 101, y: 99 }, style, measure, 6)).toBe('target')
    expect(hitPart(label, { x: 200, y: 101 }, style, measure, 6)).toBe('whole')
  })

  test('dragging the text leaves the dot on the part it names', () => {
    const moved = moveMarkPart(label, 'text', 50, 20)
    expect(moved).toMatchObject({ target: { x: 100, y: 100 }, at: { x: 350, y: 120 } })
    expect(moveMarkPart(label, 'target', 5, 5)).toMatchObject({
      target: { x: 105, y: 105 },
      at: { x: 300, y: 100 },
    })
  })

  test("an arrow's ends reshape it; its middle moves it", () => {
    expect(hitPart(arrow, { x: 199, y: 500 }, style, measure, 6)).toBe('to')
    expect(hitPart(arrow, { x: 1, y: 500 }, style, measure, 6)).toBe('from')
    expect(moveMarkPart(arrow, 'to', 0, -50)).toMatchObject({
      from: { x: 0, y: 500 },
      to: { x: 200, y: 450 },
    })
    expect(moveMarkPart(box, 'whole', 1, 1)).toEqual(moveMark(box, 1, 1))
  })
})
