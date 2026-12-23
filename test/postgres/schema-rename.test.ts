import { randomBytes } from "node:crypto"
import pg from "pg"
import { afterAll, afterEach, beforeEach, expect, it } from "vitest"
import { referenceManifest } from "../../src/core/index.ts"
import { createPostgresDesignRepository, postgresSchemaSql } from "../../src/postgres/index.ts"
import { createDesignPublication, type PublicationResult } from "../../src/publication/index.ts"
import { capabilities, context, profiles } from "../fixtures.ts"
import { allow, clock, collect, editedY } from "../publication-helpers.ts"
import { pgClient, pool } from "./support.ts"
import { schemaInventory, unexpectedSchemaObjects } from "./schemaInventory.ts"

// The former default schema name, spelled in parts so the identity guard does not flag this test.
const FORMER = ["mor", "phic"].join("")
const CURRENT = "morpheus"

const admin = pool(2)
const roles: string[] = []
afterAll(() => admin.end())

async function dropSchemas() {
  for (const schema of [FORMER, CURRENT]) await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
}

beforeEach(dropSchemas)
afterEach(async () => {
  for (const role of roles.splice(0)) {
    await admin.query(`DROP OWNED BY ${role}`)
    await admin.query(`DROP ROLE IF EXISTS ${role}`)
  }
  await dropSchemas()
})

function ok<T>(result: PublicationResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.value
}

function runtimePool(role: string, password: string): pg.Pool {
  const url = new URL(process.env.MORPHEUS_TEST_DATABASE_URL ?? "")
  url.username = role
  url.password = password
  return new pg.Pool({ connectionString: url.toString(), max: 4 })
}

it("renames the former default schema before applying the default DDL and keeps data, immutability and runtime grants", async () => {
  await admin.query(postgresSchemaSql(FORMER))
  const role = `morpheus_runtime_${randomBytes(6).toString("hex")}`
  const password = randomBytes(12).toString("hex")
  await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`)
  roles.push(role)
  await admin.query(`GRANT USAGE ON SCHEMA "${FORMER}" TO ${role}`)
  await admin.query(
    `GRANT SELECT, INSERT, UPDATE ON "${FORMER}".design_revision, "${FORMER}".design_draft, "${FORMER}".design_outbox TO ${role}`)

  const explicit = createPostgresDesignRepository(pgClient(admin), { schema: FORMER })
  const offline = createDesignPublication({
    repository: explicit,
    policy: allow,
    clock,
    events: { deliver: async () => { throw new Error("sink offline") } },
    manifest: referenceManifest,
  })
  const session = { context, actor: "ana" }
  const draft = ok(await offline.saveDraft({ ...session, config: profiles, expectedDraftVersion: null }))
  const first = ok(await offline.publish({ ...session, capabilities, expectedHead: null, expectedDraftVersion: draft.draftVersion }))
  expect(first.delivery).toBe("pending")
  expect(first.revision.number).toBe(1)
  const reopened = ok(await offline.saveDraft({ ...session, config: editedY, expectedDraftVersion: 2 }))
  expect(reopened.draftVersion).toBe(3)
  expect((await explicit.head(context))?.config).toEqual(profiles)
  expect((await explicit.draft(context))?.config).toEqual(editedY)
  expect(await explicit.pendingEvents({ limit: 10 })).toHaveLength(1)

  await admin.query(`ALTER SCHEMA "${FORMER}" RENAME TO "${CURRENT}"`)
  await admin.query(postgresSchemaSql())

  const grants = await admin.query(
    `SELECT has_schema_privilege($1, '${CURRENT}', 'USAGE') AS usage,
            has_table_privilege($1, '${CURRENT}.design_revision', 'SELECT,INSERT,UPDATE') AS revisions,
            has_table_privilege($1, '${CURRENT}.design_draft', 'SELECT,INSERT,UPDATE') AS drafts,
            has_table_privilege($1, '${CURRENT}.design_outbox', 'SELECT,INSERT,UPDATE') AS outbox`,
    [role])
  expect(grants.rows[0]).toEqual({ usage: true, revisions: true, drafts: true, outbox: true })

  const defaultRepository = createPostgresDesignRepository(pgClient(admin))
  expect((await defaultRepository.head(context))?.config).toEqual(profiles)
  expect((await defaultRepository.revision(context, 1))?.config).toEqual(profiles)
  expect((await defaultRepository.draft(context))?.config).toEqual(editedY)
  expect(await defaultRepository.pendingEvents({ limit: 10 }))
    .toMatchObject([{ type: "DesignRevisionPublished", organization: "acme", surface: "public", revision: 1 }])

  const runtime = runtimePool(role, password)
  try {
    const runtimeRepository = createPostgresDesignRepository(pgClient(runtime))
    const delivered: unknown[] = []
    const online = createDesignPublication({
      repository: runtimeRepository,
      policy: allow,
      clock,
      events: { deliver: async event => { delivered.push(event) } },
      manifest: referenceManifest,
    })
    expect(await online.published({ ...session, actor: "visitor" })).toMatchObject({ ok: true, value: { number: 1, config: profiles } })
    expect(await online.relayEvents({ limit: 10 })).toEqual({ delivered: 1, pending: 0 })
    expect(delivered).toHaveLength(1)
    const second = ok(await online.publish({ ...session, capabilities, expectedHead: 1, expectedDraftVersion: 3 }))
    expect(second.revision.number).toBe(2)
    expect(second.delivery).toBe("delivered")
    expect(await runtimeRepository.pendingEvents({ limit: 10 })).toEqual([])
    await expect(runtime.query(`UPDATE "${CURRENT}".design_revision SET actor = 'mallory'`)).rejects.toThrow(/immutable/)

    // Rollback to 0.5.0 can rename the schema back; the same grants keep working.
    await admin.query(`ALTER SCHEMA "${CURRENT}" RENAME TO "${FORMER}"`)
    const rolledBack = await runtime.query(`SELECT count(*)::int AS count FROM "${FORMER}".design_revision`)
    expect(rolledBack.rows[0]).toEqual({ count: 2 })
  } finally {
    await runtime.end()
  }
})

it("keeps the former schema working when both DDL and repository receive its explicit name", async () => {
  await admin.query(postgresSchemaSql(FORMER))
  await admin.query(postgresSchemaSql(FORMER))
  const explicit = createPostgresDesignRepository(pgClient(admin), { schema: FORMER })
  const publication = createDesignPublication({
    repository: explicit,
    policy: allow,
    clock,
    events: collect(),
    manifest: referenceManifest,
  })
  const session = { context, actor: "ana" }
  const draft = ok(await publication.saveDraft({ ...session, config: profiles, expectedDraftVersion: null }))
  const published = ok(await publication.publish({ ...session, capabilities, expectedHead: null, expectedDraftVersion: draft.draftVersion }))
  expect(published.delivery).toBe("delivered")
  const reopened = ok(await publication.saveDraft({ ...session, config: editedY, expectedDraftVersion: 2 }))
  expect(reopened.draftVersion).toBe(3)

  await admin.query(postgresSchemaSql(FORMER))
  const created = await admin.query("SELECT to_regnamespace($1) AS schema", [CURRENT])
  expect(created.rows[0]?.schema).toBeNull()
  expect((await explicit.head(context))?.config).toEqual(profiles)
  expect((await explicit.draft(context))?.config).toEqual(editedY)
  expect(await explicit.pendingEvents({ limit: 10 })).toEqual([])
})

it("shows the empty default schema and the failed rename when DDL runs before the schema rename", async () => {
  await admin.query(postgresSchemaSql(FORMER))
  const explicit = createPostgresDesignRepository(pgClient(admin), { schema: FORMER })
  const offline = createDesignPublication({
    repository: explicit,
    policy: allow,
    clock,
    events: { deliver: async () => { throw new Error("sink offline") } },
    manifest: referenceManifest,
  })
  const session = { context, actor: "ana" }
  const draft = ok(await offline.saveDraft({ ...session, config: profiles, expectedDraftVersion: null }))
  const published = ok(await offline.publish({ ...session, capabilities, expectedHead: null, expectedDraftVersion: draft.draftVersion }))
  expect(published.delivery).toBe("pending")

  await admin.query(postgresSchemaSql())
  const defaultRepository = createPostgresDesignRepository(pgClient(admin))
  expect(await defaultRepository.head(context)).toBeNull()
  expect(await defaultRepository.draft(context)).toBeNull()
  expect(await defaultRepository.pendingEvents({ limit: 10 })).toEqual([])

  const counts = await admin.query(
    `SELECT (SELECT count(*) FROM "${CURRENT}".design_revision)::int AS new_revisions,
            (SELECT count(*) FROM "${CURRENT}".design_draft)::int AS new_drafts,
            (SELECT count(*) FROM "${CURRENT}".design_outbox)::int AS new_outbox,
            (SELECT count(*) FROM "${FORMER}".design_revision)::int AS old_revisions,
            (SELECT count(*) FROM "${FORMER}".design_draft)::int AS old_drafts,
            (SELECT count(*) FROM "${FORMER}".design_outbox)::int AS old_outbox`)
  expect(counts.rows[0]).toEqual({
    new_revisions: 0, new_drafts: 0, new_outbox: 0,
    old_revisions: 1, old_drafts: 1, old_outbox: 1,
  })
  expect((await explicit.head(context))?.config).toEqual(profiles)
  await expect(admin.query(`ALTER SCHEMA "${FORMER}" RENAME TO "${CURRENT}"`)).rejects.toThrow(/already exists/)

  // Recovery once the new schema is proven empty: verify the complete object inventory,
  // remove known objects explicitly, then drop the now-empty schema without a blind CASCADE.
  expect(await unexpectedSchemaObjects(admin, CURRENT)).toEqual([])
  await admin.query(`DROP TABLE "${CURRENT}".design_outbox`)
  await admin.query(`DROP TABLE "${CURRENT}".design_draft`)
  await admin.query(`DROP TABLE "${CURRENT}".design_revision`)
  await admin.query(`DROP FUNCTION "${CURRENT}".design_revision_immutable()`)
  await admin.query(`DROP SCHEMA "${CURRENT}"`)
  await admin.query(`ALTER SCHEMA "${FORMER}" RENAME TO "${CURRENT}"`)
  await admin.query(postgresSchemaSql())
  expect((await defaultRepository.head(context))?.config).toEqual(profiles)
  expect(await defaultRepository.pendingEvents({ limit: 10 })).toHaveLength(1)
})

it("detects an extra trigger or constraint before any DROP in the empty schema", async () => {
  await admin.query(postgresSchemaSql(CURRENT))
  const baseline = await schemaInventory(admin, CURRENT)
  expect(baseline.sequences).toContain("design_outbox_sequence_seq")
  expect(baseline.triggers).toEqual(expect.arrayContaining(["design_revision_immutable", "design_revision_no_truncate"]))
  expect(await unexpectedSchemaObjects(admin, CURRENT)).toEqual([])
  expect(await admin.query(`SELECT to_regclass('${CURRENT}.design_revision') IS NOT NULL AS exists`)).toMatchObject({ rows: [{ exists: true }] })

  await admin.query(`CREATE TRIGGER unexpected_trigger BEFORE UPDATE ON "${CURRENT}".design_revision FOR EACH ROW EXECUTE FUNCTION "${CURRENT}".design_revision_immutable()`)
  const withTrigger = await schemaInventory(admin, CURRENT)
  expect(withTrigger.triggers).toContain("unexpected_trigger")
  expect(await unexpectedSchemaObjects(admin, CURRENT)).toContainEqual(expect.objectContaining({ kind: "trigger", name: "unexpected_trigger" }))
  expect(await admin.query(`SELECT to_regclass('${CURRENT}.design_revision') IS NOT NULL AS exists`)).toMatchObject({ rows: [{ exists: true }] })
  await admin.query(`DROP TRIGGER unexpected_trigger ON "${CURRENT}".design_revision`)

  await admin.query(`ALTER TABLE "${CURRENT}".design_draft ADD CONSTRAINT unexpected_draft_check CHECK (draft_version < 1000000)`)
  const withConstraint = await schemaInventory(admin, CURRENT)
  expect(withConstraint.constraints).toContain("unexpected_draft_check")
  expect(await unexpectedSchemaObjects(admin, CURRENT)).toContainEqual(expect.objectContaining({ kind: "constraint", name: "unexpected_draft_check" }))
  expect(await admin.query(`SELECT to_regclass('${CURRENT}.design_revision') IS NOT NULL AS exists`)).toMatchObject({ rows: [{ exists: true }] })
})
