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

it("C11: the suite detects a repository that reads, awaits and only then writes", async () => {
  // Deterministic interleaving (issue #4, item 7): each write waits until every call in flight has
  // read, instead of relying on timers or microtask order.
  const racy = (): DesignRepository => {
    const memory = createInMemoryDesignRepository()
    let inFlight = 0
    let read = 0
    let waiting: (() => void)[] = []
    const allRead = () => new Promise<void>(resolve => {
      waiting.push(resolve)
      if (read === inFlight) for (const release of waiting.splice(0)) release()
    })
    const racing = async <T>(run: (arrive: () => Promise<void>) => Promise<T>): Promise<T> => {
      inFlight++
      try {
        return await run(async () => { read++; await allRead() })
      } finally {
        inFlight--
        read--
      }
    }
    return {
      ...memory,
      // Checks the version it read before the others wrote, then overwrites whatever is stored.
      saveDraft: (context, draft, expected) => racing(async arrive => {
        const seen = (await memory.draft(context))?.draftVersion ?? null
        await arrive()
        if (seen !== expected.draftVersion) return { ok: false, conflict: { head: null, draftVersion: seen } }
        // Last writer wins: retry against whatever version is stored now.
        for (;;) {
          const now = (await memory.draft(context))?.draftVersion ?? null
          const written = await memory.saveDraft(context, draft, { draftVersion: now })
          if (written.ok) return written
        }
      }),
      commitPublication: (context, commit) => racing(async arrive => {
        const head = (await memory.head(context))?.number ?? null
        await arrive()
        if (head !== commit.expectedHead) return { ok: false, conflict: { head, draftVersion: null } }
        for (;;) {
          const current = await memory.head(context)
          const draft = await memory.draft(context)
          const number = (current?.number ?? 0) + 1
          const written = await memory.commitPublication(context, {
            ...commit,
            expectedHead: current?.number ?? null,
            expectedDraftVersion: draft?.draftVersion ?? 0,
            revision: { ...commit.revision, number },
            event: { ...commit.event, revision: number },
          })
          if (written.ok || !draft) return written
        }
      }),
    }
  }
  const report = await runDesignRepositoryConformance(racy)
  expect(report.failed.map(failure => failure.name)).toEqual(expect.arrayContaining([
    "first draft writes are compare-and-set",
    "first publications are compare-and-set",
  ]))
})
