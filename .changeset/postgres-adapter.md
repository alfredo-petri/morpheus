---
"@alfredo-petri/morphic": minor
---

Add the PostgreSQL reference repository and tighten page arguments.

- `@alfredo-petri/morphic/postgres`: `createPostgresDesignRepository` over a `SqlClient` your host implements with its own driver, and `postgresSchemaSql` with idempotent DDL (immutable revisions by trigger, one draft row as the lock of each organization and surface, outbox in the same transaction). No new production dependency. It passes the exported conformance suite and is tested against PostgreSQL 18 with parallel first drafts, first publications and publications against the same head.
- `applyMigration` compares confirmed losses structurally, regardless of key order.
- `revisions` rejects a `limit` outside 1–1000 or a non-positive `before` with `publication.invalid`; `relayEvents` throws a `RangeError` for an invalid `limit`.
