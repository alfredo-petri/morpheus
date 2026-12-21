import { expect, it } from "vitest"
import type { DesignRepository } from "../src/publication/index.ts"
import { createInMemoryDesignRepository } from "../src/publication/index.ts"
import { runDesignRepositoryConformance } from "../src/publication/conformance.ts"

it("C11: the in-memory repository passes the exported conformance suite", async () => {
  const report = await runDesignRepositoryConformance(createInMemoryDesignRepository)
  expect(report.failed).toEqual([])
  expect(report.passed.length).toBeGreaterThanOrEqual(10)
})

it("C11: the suite detects a repository without compare-and-set or isolation", async () => {
  const careless = (): DesignRepository => {
    const memory = createInMemoryDesignRepository()
    return {
      ...memory,
      saveDraft: async (context, draft) => {
        const current = await memory.draft(context)
        return memory.saveDraft(context, draft, { draftVersion: current?.draftVersion ?? null })
      },
      head: async () => memory.head({ organization: "shared", surface: "public" }),
    }
  }
  const report = await runDesignRepositoryConformance(careless)
  expect(report.failed.map(failure => failure.name)).toEqual(expect.arrayContaining([
    "a stale draft write is rejected",
    "organizations and surfaces are isolated",
  ]))
})

/** Same data with object keys in reverse order, as a database adapter may return it. */
function reorder<T>(value: T): T {
  if (Array.isArray(value)) return value.map(reorder) as T
  if (value === null || typeof value !== "object") return value
  return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reorder(item)])) as T
}

it("C11: the suite accepts equivalent values returned in another key order", async () => {
  const reordering = (): DesignRepository => {
    const memory = createInMemoryDesignRepository()
    const wrapped = Object.fromEntries(Object.entries(memory).map(([name, method]) =>
      [name, async (...args: unknown[]) => reorder(await (method as (...a: unknown[]) => Promise<unknown>)(...args))]))
    return wrapped as unknown as DesignRepository
  }
  const report = await runDesignRepositoryConformance(reordering)
  expect(report.failed).toEqual([])
})
