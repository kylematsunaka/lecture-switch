import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => {
  cleanup()
})

// jsdom has no 2D canvas and logs a notice each time one is asked for. The
// picture editor already handles a missing context, so answer "none" quietly;
// draw.test.ts covers drawing with a recording context instead.
HTMLCanvasElement.prototype.getContext = (() =>
  null) as typeof HTMLCanvasElement.prototype.getContext
