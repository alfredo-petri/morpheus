import { expect, it } from "vitest"
import { diffDesign, referenceManifest } from "../src/core/index.ts"
import { createDesignPublication, createInMemoryDesignRepository } from "../src/publication/index.ts"
import { capabilities, context, profiles } from "./fixtures.ts"
import { allow, barrier, clock, collect, editedX, editedY } from "./publication-helpers.ts"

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
