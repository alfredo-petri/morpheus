import { afterAll, expect, it } from "vitest"
import { profiles } from "../fixtures.ts"
import { freshSchema, pool } from "./support.ts"

const database = pool(2)
afterAll(() => database.end())

it("links every revision after the first to its predecessor in the database", async () => {
  const schema = await freshSchema(database)
  const insert = (number: number, previous: number | null) => database.query(
    `INSERT INTO "${schema}".design_revision (organization, surface, number, previous, config, published_at, actor)
     VALUES ('acme', 'public', $1, $2, $3::jsonb, now(), 'ana')`, [number, previous, JSON.stringify(profiles)])
  await expect(insert(1, 0)).rejects.toThrow(/check constraint/)
  await expect(insert(1, null)).resolves.toBeDefined()
  await expect(insert(2, null)).rejects.toThrow(/check constraint/)
  await expect(insert(2, 3)).rejects.toThrow(/check constraint/)
  await expect(insert(2, 1)).resolves.toBeDefined()
})
