import { randomBytes } from "node:crypto"
import pg from "pg"
import { afterAll, expect, it } from "vitest"
import { referenceManifest } from "../../src/core/index.ts"
import { createPostgresDesignRepository } from "../../src/postgres/index.ts"
import { createDesignPublication } from "../../src/publication/index.ts"
import { capabilities, context, profiles } from "../fixtures.ts"
import { allow, clock, collect } from "../publication-helpers.ts"
import { freshSchema, pgClient, pool } from "./support.ts"

const admin = pool(2)
afterAll(() => admin.end())

it("runs with a runtime role that has only USAGE on the schema and SELECT, INSERT, UPDATE on its tables", async () => {
  const schema = await freshSchema(admin)
  const role = `morpheus_runtime_${randomBytes(6).toString("hex")}`
  const password = randomBytes(12).toString("hex")
  await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`)
  const url = new URL(process.env.MORPHEUS_TEST_DATABASE_URL ?? "")
  url.username = role
  url.password = password
  const runtime = new pg.Pool({ connectionString: url.toString(), max: 4 })
  try {
    const service = () => createDesignPublication({
      repository: createPostgresDesignRepository(pgClient(runtime), { schema }),
      policy: allow, clock, events: collect(), manifest: referenceManifest,
    })
    const session = { context, actor: "ana" }

    await admin.query(`GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA "${schema}" TO ${role}`)
    await expect(service().saveDraft({ ...session, config: profiles, expectedDraftVersion: null })).rejects.toThrow(/permission denied for schema/)

    await admin.query(`GRANT USAGE ON SCHEMA "${schema}" TO ${role}`)
    const publication = service()
    expect(await publication.saveDraft({ ...session, config: profiles, expectedDraftVersion: null })).toMatchObject({ ok: true })
    expect(await publication.publish({ ...session, capabilities, expectedHead: null, expectedDraftVersion: 1 }))
      .toMatchObject({ ok: true, value: { revision: { number: 1 }, delivery: "delivered" } })
    expect(await publication.relayEvents({ limit: 10 })).toEqual({ delivered: 0, pending: 0 })
    await expect(runtime.query(`UPDATE "${schema}".design_revision SET actor = 'mallory'`)).rejects.toThrow(/immutable/)
    await expect(runtime.query(`DELETE FROM "${schema}".design_revision`)).rejects.toThrow(/permission denied|immutable/)
  } finally {
    await runtime.end()
    await admin.query(`DROP OWNED BY ${role}`)
    await admin.query(`DROP ROLE ${role}`)
  }
})
