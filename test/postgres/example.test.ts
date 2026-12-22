import { expect, it } from "vitest"

it("C16: runs the documented PostgreSQL example against the database", async () => {
  process.env.DATABASE_URL = process.env.MORPHEUS_TEST_DATABASE_URL
  await expect(import("../../examples/postgres.ts")).resolves.toBeDefined()
})
