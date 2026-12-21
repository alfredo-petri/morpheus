import { afterAll, expect, it } from "vitest"
import { runDesignRepositoryConformance } from "../../src/publication/conformance.ts"
import { freshRepository, pool } from "./support.ts"

const database = pool()
afterAll(() => database.end())

it("C14: the PostgreSQL repository passes the exported conformance suite", async () => {
  const report = await runDesignRepositoryConformance(async () => (await freshRepository(database)).repository)
  expect(report.failed).toEqual([])
  expect(report.passed.length).toBeGreaterThanOrEqual(10)
})
