# PostgreSQL reference repository

Available since v0.4.0. `@alfredo-petri/morpheus/postgres` implements the [publication](publication.md) repository port on PostgreSQL 18. It ships no database driver: you pass a `SqlClient` built on the driver your host already uses, so installing Morpheus adds no production dependency.

## Imports

| Entry point | Exports |
| --- | --- |
| `@alfredo-petri/morpheus/postgres` | `createPostgresDesignRepository`, `postgresSchemaSql` and the types `SqlClient`, `PostgresRepositoryOptions` |

## Example

Create the tables, publish from two sessions at once and read the head. The example uses `pg` (node-postgres) and a throwaway schema.

```ts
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
```

## Schema

> **Upgrading to 0.6.0:** the default schema is now `morpheus`. If your deployment used the former default schema, follow the [0.6.0 schema migration steps](releases.md#060) before applying `postgresSchemaSql()` or starting 0.6.0. The new schema can shadow the old rows, and renaming after the default DDL fails until the empty new schema is handled.

`postgresSchemaSql(schema?)` returns idempotent DDL for schema version 1 in the schema you name (default `morpheus`; lowercase letters, digits and `_`). Apply it with your migration tool before creating the repository, with a role allowed to create objects. It creates no roles and grants nothing. A separate runtime role needs `USAGE` on the schema and `SELECT`, `INSERT` and `UPDATE` on its three tables, and nothing else; without `USAGE`, every call fails with `permission denied for schema`:

```sql
GRANT USAGE ON SCHEMA morpheus TO morpheus_runtime;
GRANT SELECT, INSERT, UPDATE ON morpheus.design_revision, morpheus.design_draft, morpheus.design_outbox TO morpheus_runtime;
```

The immutability trigger also applies to the owner, so revisions cannot be changed even by the migration role.

| Table | Holds |
| --- | --- |
| `design_revision` | One row per revision, keyed by organization, surface and number; every revision after the first must name its predecessor. A trigger rejects every `UPDATE`, `DELETE` and `TRUNCATE`, so published revisions stay immutable even for other code |
| `design_draft` | The single draft of each organization and surface with its `draft_version` |
| `design_outbox` | One pending event per revision until it is delivered (`delivered_at` set once) |

Pass the same name as `createPostgresDesignRepository(client, { schema })`. Configurations and events are stored as `jsonb`, which reorders object keys; Morpheus compares data structurally, so this never matters.

## SqlClient

Implement two methods over your driver:

- `query(text, values)` runs one statement with `$1`, `$2`… parameters and returns `{ rows }`. Rows must carry `jsonb` as parsed JSON and `integer` columns as numbers, which node-postgres does by default.
- `transaction(run)` takes one connection, runs `BEGIN`, calls `run` with a client bound to that connection, then `COMMIT`, or `ROLLBACK` if `run` throws. Use the default `READ COMMITTED` isolation.

Use a pool, so that concurrent requests run on separate connections.

## Concurrency

Draft writes are single conditional statements: the first write inserts only if no draft exists, and later writes update only if `draft_version` is still the expected one. A publication runs in one transaction that locks the draft row of its organization and surface, checks the head and the draft version, appends the revision, closes the draft and stores the event. Concurrent writers of one context are serialized and every loser receives a conflict, including on the first draft and the first publication. Different organizations and surfaces never wait for each other.

Pending events are read in the order of an identity sequence allocated inside each publishing transaction. Within one organization and surface this is the revision order. Across contexts it is allocation order, not commit order: a transaction that allocated first and commits later becomes visible after events that were already relayed.

Two relays may read the same pending event and both deliver it; `delivered_at` is set only once. Deduplicate in your sink by organization, surface and revision, as for any at-least-once delivery.

## Verify your setup

Run `runDesignRepositoryConformance(() => createPostgresDesignRepository(client, { schema }))` from `@alfredo-petri/morpheus/publication/conformance` against a disposable database, with a fresh schema per call. Morpheus runs the same suite, plus parallel publications, isolation, immutability, rollback and relays, on `postgres:18-alpine` in CI.

## Limits

The adapter does not purge or archive data, partition tables or manage connections. Back up the three tables together: restoring only some of them can break the sequence of revisions or the outbox.
