import type { Pool, QueryResultRow } from "pg"

const EXPECTED = {
  tables: new Set(["design_revision", "design_draft", "design_outbox"]),
  indexes: new Set([
    "design_revision_pkey", "design_draft_pkey", "design_outbox_pkey",
    "design_outbox_sequence_key", "design_outbox_pending",
  ]),
  sequences: new Set(["design_outbox_sequence_seq"]),
  functions: new Set(["design_revision_immutable"]),
  triggers: new Set(["design_revision_immutable", "design_revision_no_truncate"]),
  constraints: new Set([
    "design_revision_pkey", "design_revision_surface_check", "design_revision_number_check",
    "design_revision_check", "design_revision_organization_not_null", "design_revision_surface_not_null",
    "design_revision_number_not_null", "design_revision_config_not_null", "design_revision_published_at_not_null",
    "design_revision_actor_not_null", "design_draft_pkey", "design_draft_surface_check",
    "design_draft_draft_version_check", "design_draft_state_check", "design_draft_origin_check",
    "design_draft_organization_not_null", "design_draft_surface_not_null", "design_draft_draft_version_not_null",
    "design_draft_config_not_null", "design_draft_state_not_null", "design_draft_origin_not_null",
    "design_outbox_pkey", "design_outbox_sequence_key", "design_outbox_sequence_not_null",
    "design_outbox_organization_not_null", "design_outbox_surface_not_null", "design_outbox_revision_not_null",
    "design_outbox_event_not_null", "design_outbox_organization_surface_revision_fkey",
  ]),
  types: new Set(["design_revision", "design_draft", "design_outbox"]),
} as const

export interface SchemaInventory {
  readonly relations: readonly { readonly kind: string; readonly name: string }[]
  readonly tables: readonly string[]
  readonly indexes: readonly string[]
  readonly sequences: readonly string[]
  readonly functions: readonly string[]
  readonly triggers: readonly string[]
  readonly constraints: readonly string[]
  readonly types: readonly string[]
}

export async function schemaInventory(client: Pool, schema: string): Promise<SchemaInventory> {
  const relationsRows = await client.query<QueryResultRow>(
    `SELECT c.relkind, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 ORDER BY c.relkind, c.relname`, [schema])
  const relations = relationsRows.rows.map(row => ({ kind: String(row.relkind), name: String(row.relname) }))
  const routines = await client.query<QueryResultRow>(
    `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = $1 ORDER BY p.proname`, [schema])
  const triggers = await client.query<QueryResultRow>(
    `SELECT t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND NOT t.tgisinternal ORDER BY t.tgname`, [schema])
  const constraints = await client.query<QueryResultRow>(
    `SELECT con.conname FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 ORDER BY con.conname`, [schema])
  const types = await client.query<QueryResultRow>(
    `SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname = $1 AND (t.typrelid <> 0 OR t.typtype NOT IN ('b')) ORDER BY t.typname`, [schema])
  return {
    relations,
    tables: relations.filter(item => item.kind === "r" || item.kind === "p").map(item => item.name),
    indexes: relations.filter(item => item.kind === "i" || item.kind === "I").map(item => item.name),
    sequences: relations.filter(item => item.kind === "S").map(item => item.name),
    functions: routines.rows.map(row => String(row.proname)),
    triggers: triggers.rows.map(row => String(row.tgname)),
    constraints: constraints.rows.map(row => String(row.conname)),
    types: types.rows.map(row => String(row.typname)),
  }
}

export interface UnexpectedObject {
  readonly kind: "relation" | "table" | "index" | "sequence" | "function" | "trigger" | "constraint" | "type"
  readonly name: string
}

/** Every object in the schema beyond the exact set produced by `postgresSchemaSql`. */
export async function unexpectedSchemaObjects(client: Pool, schema: string): Promise<UnexpectedObject[]> {
  const inventory = await schemaInventory(client, schema)
  const unexpected: UnexpectedObject[] = []
  for (const relation of inventory.relations) {
    if (relation.kind === "r" || relation.kind === "p") {
      if (!EXPECTED.tables.has(relation.name as never)) unexpected.push({ kind: "table", name: relation.name })
    } else if (relation.kind === "i" || relation.kind === "I") {
      if (!EXPECTED.indexes.has(relation.name as never)) unexpected.push({ kind: "index", name: relation.name })
    } else if (relation.kind === "S") {
      if (!EXPECTED.sequences.has(relation.name as never)) unexpected.push({ kind: "sequence", name: relation.name })
    } else {
      unexpected.push({ kind: "relation", name: relation.name })
    }
  }
  for (const name of inventory.functions) {
    if (!EXPECTED.functions.has(name as never)) unexpected.push({ kind: "function", name })
  }
  for (const name of inventory.triggers) {
    if (!EXPECTED.triggers.has(name as never)) unexpected.push({ kind: "trigger", name })
  }
  for (const name of inventory.constraints) {
    if (!EXPECTED.constraints.has(name as never)) unexpected.push({ kind: "constraint", name })
  }
  for (const name of inventory.types) {
    if (!EXPECTED.types.has(name as never)) unexpected.push({ kind: "type", name })
  }
  return unexpected
}
