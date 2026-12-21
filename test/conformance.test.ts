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
    "first draft writes are compare-and-set",
    "a stale draft write is rejected",
    "organizations and surfaces are isolated",
  ]))
})
