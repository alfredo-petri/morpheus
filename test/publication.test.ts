import { expect, it } from "vitest"
import type { DesignConfig } from "../src/core/index.ts"
import { diffDesign, referenceManifest } from "../src/core/index.ts"
import type { DesignRepository, DesignRevisionPublished, PublicationPolicy } from "../src/publication/index.ts"
import { createDesignPublication, createInMemoryDesignRepository } from "../src/publication/index.ts"
import { capabilities, context, deepFreeze, profiles } from "./fixtures.ts"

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

const changes = (before: unknown, after: unknown) => {
  const result = diffDesign(before, after)
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

it("C1: publishes against the expected head and reports a stale or concurrent publication as a conflict", async () => {
  const memory = createInMemoryDesignRepository()
  const events = collect()
  const ports = { policy: allow, clock, events, manifest: referenceManifest }
  const setup = createDesignPublication({ ...ports, repository: memory })

  // Revision 1, then the draft is closed at version 2 with base 1.
  expect(await setup.saveDraft({ context, actor: "ana", config: profiles, expectedDraftVersion: null }))
    .toMatchObject({ ok: true, value: { draftVersion: 1, base: null, state: "open" } })
  expect(await setup.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 }))
    .toMatchObject({ ok: true, value: { revision: { number: 1, previous: null }, delivery: "delivered" } })
  expect(await setup.draft({ context, actor: "ana" }))
    .toMatchObject({ ok: true, value: { draftVersion: 2, base: 1, state: "closed" } })

  // 1. A saves X; 2. B, still at version 2, cannot overwrite it and sees what it would change.
  expect(await setup.saveDraft({ context, actor: "ana", config: editedX, expectedDraftVersion: 2 }))
    .toMatchObject({ ok: true, value: { draftVersion: 3, base: 1, state: "open" } })
  expect(await setup.saveDraft({ context, actor: "bruno", config: editedY, expectedDraftVersion: 2 })).toEqual({
    ok: false,
    error: { code: "draft.conflict", reason: { draftVersion: 3, changes: changes(editedX, editedY) } },
  })

  // 3. Both publish version 3 at the same time; both read head 1 before either commits.
  const racing = createDesignPublication({ ...ports, repository: barrier(memory, "commitPublication", 2) })
  const results = await Promise.all(["ana", "bruno"].map(actor =>
    racing.publish({ context, actor, capabilities, expectedHead: 1, expectedDraftVersion: 3 })))
  const won = results.filter(result => result.ok)
  const lost = results.filter(result => !result.ok)
  expect(won).toHaveLength(1)
  expect(won[0]).toMatchObject({ ok: true, value: { revision: { number: 2, previous: 1, config: editedX }, delivery: "delivered" } })
  expect(lost).toEqual([{
    ok: false,
    error: { code: "publication.conflict", reason: { head: 2, draftVersion: 4, published: changes(profiles, editedX) } },
  }])

  // 4. A stale publication is a conflict, checked before the closed draft.
  expect(await setup.publish({ context, actor: "bruno", capabilities, expectedHead: 1, expectedDraftVersion: 2 })).toEqual({
    ok: false,
    error: { code: "publication.conflict", reason: { head: 2, draftVersion: 4, published: changes(profiles, editedX) } },
  })

  // 5. B rereads and saves on top of the new head.
  expect(await setup.saveDraft({ context, actor: "bruno", config: editedY, expectedDraftVersion: 4 }))
    .toMatchObject({ ok: true, value: { draftVersion: 5, base: 2, state: "open", config: editedY } })

  const head = await setup.published({ context, actor: "site" })
  expect(head).toMatchObject({ ok: true, value: { number: 2, config: editedX, actor: expect.any(String) } })
  const listed = await setup.revisions({ context, actor: "ana", limit: 10 })
  expect(listed.ok && listed.value.map(revision => revision.number)).toEqual([2, 1])
  expect(events.delivered).toEqual([
    { type: "DesignRevisionPublished", ...context, revision: 1, previous: null, restoredFrom: null, publishedAt: "2026-12-21T12:00:00.000Z" },
    { type: "DesignRevisionPublished", ...context, revision: 2, previous: 1, restoredFrom: null, publishedAt: "2026-12-21T12:00:00.000Z" },
  ])
  expect(await memory.pendingEvents({ limit: 10 })).toEqual([])
})
