import { deepFreeze } from "../core/own.ts"
import type { DesignConfig, Surface } from "../core/types.ts"
import type {
  DesignDraft,
  DesignRepository,
  DesignRevision,
  DesignRevisionPublished,
  DraftOrigin,
  RevisionSummary,
  WriteConflict,
  WriteResult,
} from "../publication/types.ts"

/**
 * Minimal SQL access the host implements with its own driver. `query` runs one parameterized
 * statement (`$1`, `$2`, …) and returns rows with `jsonb` as parsed JSON; `transaction` runs `run`
 * on one connection between `BEGIN` and `COMMIT`, rolling back if it throws.
 */
export interface SqlClient {
  query(text: string, values?: readonly unknown[]): Promise<{ readonly rows: readonly Record<string, unknown>[] }>
  transaction<T>(run: (client: SqlClient) => Promise<T>): Promise<T>
}

export interface PostgresRepositoryOptions {
  /** Schema holding the tables created by `postgresSchemaSql`. Default `morpheus`. */
  readonly schema?: string
}

const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/

function schemaName(schema = "morpheus"): string {
  if (!IDENTIFIER.test(schema)) throw new TypeError("The schema name must be a lowercase SQL identifier")
  return `"${schema}"`
}

/**
 * Idempotent DDL of schema version 1 for the reference adapter. Apply it with your migration tool
 * before creating the repository; it creates no roles and grants nothing.
 */
export function postgresSchemaSql(schema?: string): string {
  const s = schemaName(schema)
  return `CREATE SCHEMA IF NOT EXISTS ${s};
CREATE TABLE IF NOT EXISTS ${s}.design_revision (
  organization text NOT NULL,
  surface text NOT NULL CHECK (surface IN ('public', 'admin')),
  number integer NOT NULL CHECK (number > 0),
  previous integer CHECK ((number = 1 AND previous IS NULL) OR (number > 1 AND previous IS NOT NULL AND previous = number - 1)),
  config jsonb NOT NULL,
  published_at timestamptz NOT NULL,
  actor text NOT NULL,
  restored_from integer,
  PRIMARY KEY (organization, surface, number)
);
CREATE TABLE IF NOT EXISTS ${s}.design_draft (
  organization text NOT NULL,
  surface text NOT NULL CHECK (surface IN ('public', 'admin')),
  draft_version integer NOT NULL CHECK (draft_version > 0),
  config jsonb NOT NULL,
  base integer,
  state text NOT NULL CHECK (state IN ('open', 'closed')),
  origin text NOT NULL CHECK (origin IN ('edit', 'preset', 'restore', 'migration')),
  restored_from integer,
  PRIMARY KEY (organization, surface)
);
CREATE TABLE IF NOT EXISTS ${s}.design_outbox (
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  organization text NOT NULL,
  surface text NOT NULL,
  revision integer NOT NULL,
  event jsonb NOT NULL,
  delivered_at timestamptz,
  PRIMARY KEY (organization, surface, revision),
  FOREIGN KEY (organization, surface, revision) REFERENCES ${s}.design_revision (organization, surface, number)
);
CREATE INDEX IF NOT EXISTS design_outbox_pending ON ${s}.design_outbox (sequence) WHERE delivered_at IS NULL;
CREATE OR REPLACE FUNCTION ${s}.design_revision_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Morpheus design revisions are immutable' USING ERRCODE = 'integrity_constraint_violation';
END
$$;
CREATE OR REPLACE TRIGGER design_revision_immutable BEFORE UPDATE OR DELETE ON ${s}.design_revision
  FOR EACH ROW EXECUTE FUNCTION ${s}.design_revision_immutable();
CREATE OR REPLACE TRIGGER design_revision_no_truncate BEFORE TRUNCATE ON ${s}.design_revision
  FOR EACH STATEMENT EXECUTE FUNCTION ${s}.design_revision_immutable();
`
}

type Row = Record<string, unknown>

const json = (value: unknown): unknown => (typeof value === "string" ? JSON.parse(value) : value)
const integer = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))
const UTC = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`

/**
 * Revision numbers and draft versions are positive safe integers; anything else matches no row.
 * Valid ones may exceed the 32-bit columns, so every comparison casts its parameter to `bigint`.
 */
const isNumber = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0
/** Page sizes: a non-negative safe integer, or an empty page as in the memory adapter. */
const pageSize = (limit: number) => (Number.isSafeInteger(limit) ? Math.max(0, limit) : 0)

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23505"
}

/**
 * Reference repository over PostgreSQL. Draft writes are single conditional statements; a
 * publication locks the draft row of its organization and surface, so concurrent writers of one
 * context are serialized and the others receive a conflict.
 */
export function createPostgresDesignRepository(client: SqlClient, options: PostgresRepositoryOptions = {}): DesignRepository {
  const s = schemaName(options.schema)
  const revisionColumns = `organization, surface, number, previous, actor, restored_from,
    to_char(published_at AT TIME ZONE 'UTC', ${UTC}) AS published_at`

  const summary = (row: Row): RevisionSummary => ({
    context: { organization: String(row.organization), surface: row.surface as Surface },
    number: Number(row.number),
    previous: integer(row.previous),
    publishedAt: String(row.published_at),
    actor: String(row.actor),
    restoredFrom: integer(row.restored_from),
  })
  const revision = (row: Row): DesignRevision => deepFreeze({ ...summary(row), config: json(row.config) as DesignConfig })
  const draft = (row: Row): DesignDraft => deepFreeze({
    context: { organization: String(row.organization), surface: row.surface as Surface },
    config: json(row.config) as DesignConfig,
    base: integer(row.base),
    draftVersion: Number(row.draft_version),
    state: row.state as DesignDraft["state"],
    origin: row.origin as DraftOrigin,
    restoredFrom: integer(row.restored_from),
  })

  async function conflict(sql: SqlClient, organization: string, surface: string): Promise<{ ok: false; conflict: WriteConflict }> {
    const { rows } = await sql.query(
      `SELECT (SELECT max(number) FROM ${s}.design_revision WHERE organization = $1 AND surface = $2) AS head,
              (SELECT draft_version FROM ${s}.design_draft WHERE organization = $1 AND surface = $2) AS draft_version`,
      [organization, surface])
    return { ok: false, conflict: { head: integer(rows[0]?.head), draftVersion: integer(rows[0]?.draft_version) } }
  }

  return {
    async head({ organization, surface }) {
      const { rows } = await client.query(
        `SELECT ${revisionColumns}, config FROM ${s}.design_revision WHERE organization = $1 AND surface = $2 ORDER BY number DESC LIMIT 1`,
        [organization, surface])
      return rows[0] ? revision(rows[0]) : null
    },

    async revision({ organization, surface }, number) {
      if (!isNumber(number)) return null
      const { rows } = await client.query(
        `SELECT ${revisionColumns}, config FROM ${s}.design_revision WHERE organization = $1 AND surface = $2 AND number = $3::bigint`,
        [organization, surface, number])
      return rows[0] ? revision(rows[0]) : null
    },

    async revisions({ organization, surface }, { before, limit }) {
      if (before !== undefined && !isNumber(before)) return deepFreeze([])
      const { rows } = await client.query(
        `SELECT ${revisionColumns} FROM ${s}.design_revision
          WHERE organization = $1 AND surface = $2 AND ($3::bigint IS NULL OR number < $3::bigint)
          ORDER BY number DESC LIMIT $4::bigint`,
        [organization, surface, before ?? null, pageSize(limit)])
      return deepFreeze(rows.map(summary))
    },

    async draft({ organization, surface }) {
      const { rows } = await client.query(`SELECT * FROM ${s}.design_draft WHERE organization = $1 AND surface = $2`, [organization, surface])
      return rows[0] ? draft(rows[0]) : null
    },

    async saveDraft({ organization, surface }, data, expected) {
      if (expected.draftVersion !== null && !isNumber(expected.draftVersion)) return conflict(client, organization, surface)
      const values = [organization, surface, JSON.stringify(data.config), data.base, data.state, data.origin, data.restoredFrom]
      const { rows } = expected.draftVersion === null
        ? await client.query(
          `INSERT INTO ${s}.design_draft (organization, surface, draft_version, config, base, state, origin, restored_from)
           VALUES ($1, $2, 1, $3::jsonb, $4, $5, $6, $7)
           ON CONFLICT (organization, surface) DO NOTHING RETURNING *`, values)
        : await client.query(
          `UPDATE ${s}.design_draft
              SET draft_version = draft_version + 1, config = $3::jsonb, base = $4, state = $5, origin = $6, restored_from = $7
            WHERE organization = $1 AND surface = $2 AND draft_version = $8::bigint RETURNING *`, [...values, expected.draftVersion])
      return rows[0] ? { ok: true, value: draft(rows[0]) } : conflict(client, organization, surface)
    },

    async commitPublication({ organization, surface }, commit): Promise<WriteResult<DesignRevision>> {
      try {
        return await client.transaction(async sql => {
          // The draft row is the lock of its organization and surface.
          const locked = await sql.query(
            `SELECT draft_version FROM ${s}.design_draft WHERE organization = $1 AND surface = $2 FOR UPDATE`, [organization, surface])
          const draftVersion = integer(locked.rows[0]?.draft_version)
          const current = await sql.query(
            `SELECT max(number) AS head FROM ${s}.design_revision WHERE organization = $1 AND surface = $2`, [organization, surface])
          const head = integer(current.rows[0]?.head)
          if (draftVersion === null || head !== commit.expectedHead || draftVersion !== commit.expectedDraftVersion
            || commit.revision.number !== (head ?? 0) + 1) {
            return { ok: false, conflict: { head, draftVersion } }
          }
          const { number, previous, config, publishedAt, actor, restoredFrom } = commit.revision
          const inserted = await sql.query(
            `INSERT INTO ${s}.design_revision (organization, surface, number, previous, config, published_at, actor, restored_from)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz, $7, $8)
             RETURNING ${revisionColumns}, config`,
            [organization, surface, number, previous, JSON.stringify(config), publishedAt, actor, restoredFrom])
          await sql.query(
            `UPDATE ${s}.design_draft SET draft_version = draft_version + 1, config = $3::jsonb, base = $4, state = 'closed'
              WHERE organization = $1 AND surface = $2`,
            [organization, surface, JSON.stringify(config), number])
          await sql.query(
            `INSERT INTO ${s}.design_outbox (organization, surface, revision, event) VALUES ($1, $2, $3, $4::jsonb)`,
            [organization, surface, number, JSON.stringify(commit.event)])
          const row = inserted.rows[0]
          if (!row) throw new Error("The revision insert returned no row")
          return { ok: true, value: revision(row) }
        })
      } catch (error) {
        if (isUniqueViolation(error)) return conflict(client, organization, surface)
        throw error
      }
    },

    async pendingEvents({ limit }) {
      const { rows } = await client.query(
        `SELECT event FROM ${s}.design_outbox WHERE delivered_at IS NULL ORDER BY sequence LIMIT $1::bigint`, [pageSize(limit)])
      return deepFreeze(rows.map(row => json(row.event) as DesignRevisionPublished))
    },

    async markDelivered({ organization, surface, revision: number }) {
      if (!isNumber(number)) return
      await client.query(
        `UPDATE ${s}.design_outbox SET delivered_at = now()
          WHERE organization = $1 AND surface = $2 AND revision = $3::bigint AND delivered_at IS NULL`,
        [organization, surface, number])
    },
  }
}
