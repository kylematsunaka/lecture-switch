import { vi } from 'vitest'
import type { Api } from '../api'
import { createSampleApi, sampleData, type SampleData } from '../sample'
import type { PrefsStore } from '../storage'

/** The sample Api with every method wrapped in a spy, so tests can assert calls. */
export function spyApi(data: SampleData = sampleData(), overrides: Partial<Api> = {}): Api {
  const api = { ...createSampleApi(data), ...overrides }
  for (const key of Object.keys(api) as (keyof Api)[]) {
    vi.spyOn(api, key)
  }
  return api
}

export function memoryStore(): PrefsStore {
  const values = new Map<string, string>()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    },
  }
}
