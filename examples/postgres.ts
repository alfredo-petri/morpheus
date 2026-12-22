import assert from "node:assert/strict"
import pg from "pg"
import { referenceManifest, type DesignConfig, type HostCapabilities } from "@alfredo-petri/morpheus/core"
import { createPostgresDesignRepository, postgresSchemaSql, type SqlClient } from "@alfredo-petri/morpheus/postgres"
import { createDesignPublication, type DesignRevisionPublished } from "@alfredo-petri/morpheus/publication"

const url = process.env.DATABASE_URL
if (!url) throw new Error("Set DATABASE_URL to a disposable PostgreSQL 18 database")
const pool = new pg.Pool({ connectionString: url })

// Your SqlClient: one parameterized statement per query, one connection per transaction.
const client: SqlClient = {
  query: async (text, values = []) => ({ rows: (await pool.query(text, [...values])).rows }),
  transaction: async run => {
    const connection = await pool.connect()
    try {
      await connection.query("BEGIN")
      const result = await run({
        query: async (text, values = []) => ({ rows: (await connection.query(text, [...values])).rows }),
        transaction: () => Promise.reject(new Error("Nested transactions are not used")),
      })
      await connection.query("COMMIT")
      return result
    } catch (error) {
      await connection.query("ROLLBACK")
      throw error
    } finally {
      connection.release()
    }
  },
}

const context = { organization: "example-org", surface: "public" } as const
const capabilities: HostCapabilities = {
  sections: [{ id: "intro", type: "hero" }, { id: "notes", type: "articles" }, { id: "work", type: "projects" }],
  renderers: { hero: ["typographic", "showcase"], articles: ["list", "cards"], projects: ["list", "grid"] },
  fonts: { editorial: { heading: ["Fraunces", "serif"], body: ["Inter", "sans-serif"] } },
}
const config: DesignConfig = {
  schemaVersion: 1,
  context,
  identity: { brand: { l: 0.55, c: 0.15, h: 220 }, contrast: "standard", fonts: "editorial", space: 4, radius: 6, motion: 200 },
  activePattern: "editorial",
  patterns: { editorial: "1.0.0" },
  preferences: {},
}

// A throwaway schema for this example; in production apply postgresSchemaSql() with your migrations.
const schema = `morpheus_example_${process.pid}`
await pool.query(postgresSchemaSql(schema))
try {
  const delivered: DesignRevisionPublished[] = []
  const publication = createDesignPublication({
    repository: createPostgresDesignRepository(client, { schema }),
    policy: { authorize: async () => ({ allowed: true }) },
    clock: { now: () => new Date() },
    events: { deliver: async event => { delivered.push(event) } },
    manifest: referenceManifest,
  })
  const editor = { context, actor: "editor" }
  const draft = await publication.saveDraft({ ...editor, config, expectedDraftVersion: null })
  assert.ok(draft.ok)

  // Two sessions publish the same draft at once on separate connections: the database lets one win.
  const results = await Promise.all([1, 2].map(() =>
    publication.publish({ ...editor, capabilities, expectedHead: null, expectedDraftVersion: draft.value.draftVersion })))
  assert.equal(results.filter(result => result.ok).length, 1)
  assert.equal(results.map(result => (result.ok ? "published" : result.error.code)).sort().join(), "publication.conflict,published")

  const head = await publication.published({ context, actor: "visitor" })
  assert.ok(head.ok && head.value?.number === 1)
  console.log(`published revision ${head.value.number} on PostgreSQL; ${delivered.length} event delivered`)
} finally {
  await pool.query(`DROP SCHEMA ${schema} CASCADE`)
  await pool.end()
}
