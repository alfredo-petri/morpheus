import { afterAll, expect, it } from "vitest"
import { referenceManifest } from "../../src/core/index.ts"
import type { DesignRepository } from "../../src/publication/index.ts"
import { createDesignPublication, createInMemoryDesignRepository } from "../../src/publication/index.ts"
import { capabilities, context, profiles } from "../fixtures.ts"
import { allow, clock, collect } from "../publication-helpers.ts"
import { freshRepository, pool } from "./support.ts"

const database = pool()
afterAll(() => database.end())

const ODD = [1.5, Number.NaN, 1e19, Number.POSITIVE_INFINITY, -1, 0]
/** Positive safe integers beyond PostgreSQL's 32-bit integer: valid numbers that match nothing here. */
const LARGE = [2147483648, Number.MAX_SAFE_INTEGER]

/** Every operation that takes a revision or draft number, with numbers that are not positive safe integers. */
async function observe(repository: DesignRepository) {
  const service = createDesignPublication({ repository, policy: allow, clock, events: collect(), manifest: referenceManifest })
  const session = { context, actor: "ana" }
  await service.saveDraft({ ...session, config: profiles, expectedDraftVersion: null })
  await service.publish({ ...session, capabilities, expectedHead: null, expectedDraftVersion: 1 })
  const code = (result: { ok: boolean; error?: { code: string } }) => (result.ok ? "ok" : result.error?.code)
  const seen: Record<string, unknown> = {}
  for (const number of ODD) {
    seen[`revision ${number}`] = code(await service.revision({ ...session, number }))
    seen[`restore ${number}`] = code(await service.restore({ ...session, revision: number, expectedDraftVersion: 2 }))
    seen[`compare ${number}`] = code(await service.compare({ ...session, from: number, to: "head" }))
    seen[`publish head ${number}`] = await service.publish({ ...session, capabilities, expectedHead: number, expectedDraftVersion: 2 })
    seen[`publish draft ${number}`] = code(await service.publish({ ...session, capabilities, expectedHead: 1, expectedDraftVersion: number }))
    seen[`save ${number}`] = await service.saveDraft({ ...session, config: profiles, expectedDraftVersion: number })
  }
  for (const number of LARGE) {
    seen[`large revision ${number}`] = code(await service.revision({ ...session, number }))
    seen[`large restore ${number}`] = code(await service.restore({ ...session, revision: number, expectedDraftVersion: 2 }))
    seen[`large compare ${number}`] = code(await service.compare({ ...session, from: number, to: "head" }))
    seen[`large publish head ${number}`] = await service.publish({ ...session, capabilities, expectedHead: number, expectedDraftVersion: 2 })
    seen[`large publish draft ${number}`] = code(await service.publish({ ...session, capabilities, expectedHead: 1, expectedDraftVersion: number }))
    seen[`large save ${number}`] = await service.saveDraft({ ...session, config: profiles, expectedDraftVersion: number })
    await repository.markDelivered({ ...context, revision: number })
    seen[`large mark ${number}`] = (await repository.pendingEvents({ limit: 10 })).map(event => event.revision)
  }
  return seen
}

it("answers numbers that are not positive safe integers, or exceed 32 bits, with contract results, in memory and on PostgreSQL alike", async () => {
  const memory = await observe(createInMemoryDesignRepository())
  for (const number of ODD) {
    expect(memory[`revision ${number}`]).toBe("revision.not-found")
    expect(memory[`restore ${number}`]).toBe("revision.not-found")
    expect(memory[`compare ${number}`]).toBe("revision.not-found")
    expect(memory[`publish head ${number}`]).toEqual({ ok: false, error: { code: "publication.conflict", reason: { head: 1, draftVersion: 2 } } })
    expect(memory[`publish draft ${number}`]).toBe("publication.conflict")
    expect(memory[`save ${number}`]).toMatchObject({ ok: false, error: { code: "draft.conflict", reason: { draftVersion: 2 } } })
  }
  for (const number of LARGE) {
    expect(memory[`large revision ${number}`]).toBe("revision.not-found")
    expect(memory[`large restore ${number}`]).toBe("revision.not-found")
    expect(memory[`large compare ${number}`]).toBe("revision.not-found")
    expect(memory[`large publish head ${number}`]).toEqual({ ok: false, error: { code: "publication.conflict", reason: { head: 1, draftVersion: 2 } } })
    expect(memory[`large publish draft ${number}`]).toBe("publication.conflict")
    expect(memory[`large save ${number}`]).toMatchObject({ ok: false, error: { code: "draft.conflict", reason: { draftVersion: 2 } } })
    expect(memory[`large mark ${number}`]).toEqual([])
  }
  expect(await observe((await freshRepository(database)).repository)).toEqual(memory)
})
