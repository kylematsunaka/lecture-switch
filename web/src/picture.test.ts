import { describe, expect, test } from 'vitest'
import { base64Of, firstImageFile, loadPicture, pictureProblem, PictureError } from './picture'

describe('pictureProblem', () => {
  test.each([
    [{ type: 'image/png', size: 1000 }, null],
    [{ type: 'image/jpeg', size: 25 * 1024 * 1024 }, null],
    [{ type: 'image/heic', size: 1000 }, 'Use a PNG, JPEG, GIF or WebP picture.'],
    [{ type: 'application/pdf', size: 1000 }, 'Use a PNG, JPEG, GIF or WebP picture.'],
    [{ type: 'image/png', size: 25 * 1024 * 1024 + 1 }, 'Pictures must be under 25 MB.'],
  ])('%j', (file, problem) => {
    expect(pictureProblem(file)).toBe(problem)
  })
})

describe('firstImageFile', () => {
  test('skips files that are not images', () => {
    const text = new File(['x'], 'notes.txt', { type: 'text/plain' })
    const image = new File(['x'], 'back.png', { type: 'image/png' })
    expect(firstImageFile([text, image])).toBe(image)
    expect(firstImageFile([text])).toBeNull()
    expect(firstImageFile(null)).toBeNull()
  })
})

test('loadPicture refuses a file it cannot use before reading it', async () => {
  const file = new File(['x'], 'scan.heic', { type: 'image/heic' })
  await expect(loadPicture(file)).rejects.toBeInstanceOf(PictureError)
})

describe('base64Of', () => {
  test('takes the data after the comma', () => {
    expect(base64Of('data:image/png;base64,iVBORw0KGgo=')).toBe('iVBORw0KGgo=')
  })

  test('anything else is an error, not a broken picture', () => {
    expect(() => base64Of('data:,')).not.toThrow()
    expect(() => base64Of('not a data url')).toThrow(PictureError)
  })
})
