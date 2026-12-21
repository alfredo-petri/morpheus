import { afterAll, expect, it } from "vitest"
import { referenceManifest } from "../../src/core/index.ts"
import type { DesignRepository } from "../../src/publication/index.ts"
import { createDesignPublication, createInMemoryDesignRepository } from "../../src/publication/index.ts"
import { capabilities, context, profiles } from "../fixtures.ts"
import { allow, clock, collect } from "../publication-helpers.ts"
import { freshRepository, pool } from "./support.ts"

const database = pool()
afterAll(() => database.end())

const BIG = [2147483648, Number.MAX_SAFE_INTEGER]

async function observe(repository: DesignRepository) {
  const service = createDesignPublication({ repository, policy: allow, clock, events: collect(), manifest: referenceManifest })
  const session = { context, actor: "ana" }
  const page = async (limit: number, before?: number) => {
    const result = await service.revisions({ ...session, limit, ...(before === undefined ? {} : { before }) })
    return result.ok ? result.value.map(revision => revision.number) : result.error.code
  }
  const seen: Record<string, unknown> = {}
  for (const before of BIG) seen[`empty before ${before}`] = await page(10, before)
  let version: number | null = null
  for (const [index, motion] of [100, 200, 300].entries()) {
    const saved = await service.saveDraft({ ...session, config: { ...profiles, identity: { ...profiles.identity, motion } }, expectedDraftVersion: version })
    if (!saved.ok) throw new Error(JSON.stringify(saved.error))
    const published = await service.publish({ ...session, capabilities, expectedHead: index === 0 ? null : index, expectedDraftVersion: saved.value.draftVersion })
    if (!published.ok) throw new Error(JSON.stringify(published.error))
    version = saved.value.draftVersion + 1
  }
  for (const before of BIG) {
    seen[`full before ${before}`] = await page(10, before)
    seen[`limit 2 before ${before}`] = await page(2, before)
    const one = await service.revision({ ...session, number: before })
    seen[`revision ${before}`] = one.ok ? one.value.number : one.error.code
  }
  seen["before 3"] = await page(10, 3)
  return seen
}

it("pages with any safe integer cursor on PostgreSQL exactly as in memory", async () => {
  const memory = await observe(createInMemoryDesignRepository())
  expect(memory).toEqual({
    [`empty before ${BIG[0]}`]: [], [`empty before ${BIG[1]}`]: [],
    [`full before ${BIG[0]}`]: [3, 2, 1], [`limit 2 before ${BIG[0]}`]: [3, 2], [`revision ${BIG[0]}`]: "revision.not-found",
    [`full before ${BIG[1]}`]: [3, 2, 1], [`limit 2 before ${BIG[1]}`]: [3, 2], [`revision ${BIG[1]}`]: "revision.not-found",
    "before 3": [2, 1],
  })
  expect(await observe((await freshRepository(database)).repository)).toEqual(memory)
})
