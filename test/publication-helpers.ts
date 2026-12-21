import type { DesignConfig } from "../src/core/index.ts"
import type { DesignRepository, DesignRevisionPublished, PublicationPolicy } from "../src/publication/index.ts"
import { deepFreeze, profiles } from "./fixtures.ts"

export const allow: PublicationPolicy = { authorize: async () => ({ allowed: true }) }
export const clock = { now: () => new Date("2026-12-21T12:00:00.000Z") }

export function collect() {
  const delivered: DesignRevisionPublished[] = []
  return { delivered, deliver: async (event: DesignRevisionPublished) => { delivered.push(event) } }
}

/**
 * Holds `method` until `count` calls reached it, so every caller has read the state before any of
 * them writes. Only the port's atomic compare-and-set can decide the race.
 */
export function barrier<K extends "saveDraft" | "commitPublication">(repository: DesignRepository, method: K, count: number): DesignRepository {
  let waiting: (() => void)[] = []
  const gate = () => new Promise<void>(resolve => {
    waiting.push(resolve)
    if (waiting.length === count) {
      for (const release of waiting) release()
      waiting = []
    }
  })
  const original = repository[method].bind(repository) as (...args: unknown[]) => Promise<unknown>
  return { ...repository, [method]: async (...args: unknown[]) => { await gate(); return original(...args) } }
}

export const editedX: DesignConfig = deepFreeze({
  ...profiles,
  preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 64 } } },
})
export const editedY: DesignConfig = deepFreeze({ ...profiles, activePattern: "product" })

