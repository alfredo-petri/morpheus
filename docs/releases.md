# Versions and migration

## 0.9.0

Adds the 0.9.0 isolated design preview and visual editor (spec 005 M3c): `./preview` with `PREVIEW_ACTIONS`, `PREVIEW_ERROR_CODES`, `PREVIEW_PROTOCOL`, `previewMessageSchema` and the closed message types; `./preview/server` with `createPreviewServer`, `authorizePreviewRequest`, `loadPreview`, `compareLoadedPreviewConfigs`, `planPreviewReads`, `validatePreviewLocale`, `validatePreviewConfig` and `renderPreviewBootstrap`, where the opaque single-use authorization is rechecked by the preview and publication policies, reads exactly the trusted plan and follows the documented absence matrix; and `./preview/client` with `createPreviewHost`, `connectPreview` and `PreviewBootstrapError`, where the editor submits structural changes through a temporary form with a new correlation per load or submission, keeps only the last `PreviewUpdate` and never sends draft variables to a published page, and the page consumes its bootstrap once, validates every update against the allowed lists and the common value validator, keeps the system and reduced-motion media floor and reports the browser history after structural submissions. Adds `./react/editor` with `DesignEditor`, `PreviewFrame` and `validateEditorPreviewBinding`, native accessible slots, `RangeControl`, the single `EditorSession` owner, controls projected from `design.options` (including the additive section `type`), confirmation summaries with focus return, explicit discard flows, `en` and `pt-BR` catalogs, the neutral AA fallback when the published admin revision does not resolve, fixed `color-scheme: light dark`, and the reference browser proxy where `EditorSession`, policy and HMAC secret stay on the server, each tab has its own server-issued session reference and opaque CSPRNG tab identifier, swapping only one returns `editor.session-expired` with zero reads, and sequence numbers discard delayed deliveries. Adds `referenceManifestLiteral` in `./core` as the same frozen reference manifest typed as a literal for `defineVariantClasses`, without changing `referenceManifest: DesignManifest`, its reassignment, defaults and string indexing. `EditorSession.manifest` is an optional additive read for active-pattern control limits, and `design.options` section entries include an additive `type` field so editor and host labels distinguish variants by section type. Compatible corrections: `./react` calls `matchMedia` as a method with window fallback and resolves `theme="inherit"` against the applied `.dark` ancestor map; the first `updateSystemReducedMotion(false)` of an editor session keeps the preferences snapshot and its diagnostics and does not notify. Formal limitations in 0.9.0: `PreviewFrame` does not scale or zoom the iframe (the visual scale is not implemented; real pixel widths 280–2560 are exposed inside a scrolling region), and the editor has no registered preset picker (it accepts an explicit preset ID/version and merge/replace mode instead). The `./react` budget is 1700 B (1.7 kB) and the public total remains 6000 B (6 kB); `./react/editor` is measured separately outside the public budget under the proposed 30 kB gzip ceiling; React and React DOM remain optional peers and no production dependency is added. See the [preview guide](preview.md), the [visual editor guide](editor-ui.md), the [design core guide](core.md) and the [rendering guide](rendering.md).

No stored configuration, revision, event or PostgreSQL schema object needs migration for 0.9.0, and no stored data is rewritten; rolling back to 0.8.1 is pinning the previous tag with the existing data. Public entry signatures remain compatible, with these observable `./editor` changes: the default messages for `constraint.violated`, `publication.unauthorized` and `editor.infrastructure-failed` changed in `en` and `pt-BR`; `formatDesignError` now appends the `max` value to the numeric detail of `identity.incompatible` and `contrast.insufficient`; and a complete 0.8.1 host catalog (105 keys) still compiles and serves as a fallback base, but may receive the non-blocking `locale-fallback` diagnostic for the 15 new optional `error.preview.*` keys. Beyond these `./editor` changes and the compatible corrections above, `./core`, `./css`, `./publication`, `./postgres`, `./tailwind`, `./react`, `./astro` and `./mcp` keep their existing behavior.

Install with `pnpm add 'git+https://github.com/alfredo-petri/morpheus.git#v0.9.0'`.

## 0.8.1

Closes the review follow-ups for 0.7.0 and 0.8.0. Rendering: the selector grammar refuses a type selector outside the start of a compound (`&section`, `[data-x]main`) and a prefix glued to `&` only when `scope.surface` starts with a type (`main.surface`, `main > .site`); with a class, ID, attribute or pseudo-class root, `.dark&`, `[data-theme="dark"]&`, `:where(.dark)&`, `:not(.light)&` and `main&` keep the 0.8.0 CSS. The guide recommends `:where(.dark) &`, because `:where(.dark &)` zeroes the whole rule's specificity. `toCssText` refuses partial variable maps (missing required variables) and non-zero duration in reduced maps; `toCssVariables` emits only the five known color roles and ignores extra `tokens.color` keys as in 0.8.0. `referenceManifest` stays typed as `DesignManifest` so reassignment, default values and string indexing keep compiling; its literal typing is deferred to 0.9.0 as a new option. `MorpheusSurface` resolves theme, motion and a `.dark` ancestor synchronously before the first layout write on client mount and hydration, never writes a transient light map or full duration before knowing the preference, keeps variables visible to children's layout effects across updates and unmount (with documented mount, StrictMode and `as`-swap limits), gives distinct hook errors and non-empty attribute errors, rerenders `useMorpheus` consumers on system theme changes, writes nothing for unrelated class mutations with `inherit`, and follows a `.dark` ancestor without `matchMedia`; the rendering guide documents Server Components, the React 18 SSR recipe with surface attributes and `dangerouslySetInnerHTML`/nonce, behavior without `matchMedia`, the final layout/hydration behavior, comma limits in `reducedMotion.selector`, Tailwind variant recipes as code and the pinned Node 26.15.1 measurement. A React example runs in the React consumers, the rehearsal imports `./react` at runtime in all consumers (expecting a clear failure without React), CI type-checks the rendering fixture, and `pnpm test:react` compares the setProperty/attribute sequence with the published 0.8.0 dist for every theme, motion and media combination in React 18 and 19, in client mount and hydration. Core: `diffDesign` ignores explicit `undefined` object keys. Editor and MCP: comparisons ignore object keys with explicit `undefined`, only truly neutral preference signals keep references and diagnostics without notifying, obsolete-width and locale-fallback diagnostics notify and disappear when corrected, a locked key in the organization layer ignores only the locked key, `save` and `publish` configuration errors are documented as preceding policy, rejected promises from telemetry and listeners are absorbed, the skill requires user approval of every sensitive confirmation summary, a new session after `unexpected-result`, `design_state` before `design_reload` and an opaque actor, and the manual documents disabled `design.migrate` ordering, confirmation reuse, `ToolCatalog.has()` and the exact SDK 2.5.0 rehearsal scope. Coverage excludes the CLI-only command scripts. The `./react` budget ceiling is raised from 1.5 kB to 1.6 kB (1600 B) while the public total stays at 6 kB (amendment recorded in spec 005).

**Intentional differences from 0.8.0.** Public entry signatures remain compatible, but 0.8.0 behavior is kept only for valid inputs outside these deliberate changes:
- **Selectors and CSS variables:** invalid selectors that produced invalid or different CSS are refused (`&section`, `[data-x]main`, and prefix-`&` when `scope.surface` starts with a type); `toCssText` refuses partial variable maps (missing required variables) and non-zero duration in reduced maps; `toCssVariables`, `surfaceAttributes` and the React runtime read only own properties, ignoring inherited keys; extra `tokens.color` keys remain ignored as in 0.8.0.
- **Core and editor equality:** `diffDesign` and `sameData` (and therefore editor `dirty`, conflict checks and the `applyPreset` `expected` comparison) ignore object keys whose value is explicitly `undefined`; 0.8.0 reported them as changes.
- **Editor and MCP:** a locked key in the organization layer now ignores only the locked key with an `editor.preferences-invalid` diagnostic and keeps the other organization choices (0.8.0 discarded the whole organization layer); only truly neutral signals (equal raw `user`, `systemReducedMotion`, `inheritedTheme`) keep the same snapshot and diagnostics without notifying, while obsolete-width and locale-fallback diagnostics notify and disappear when corrected; rejected promises from telemetry and subscribe listeners are absorbed.
- **React runtime:** the first layout commit resolves theme, motion and the ancestor before writing, so it never writes a transient light map or a full duration before knowing the preference (0.8.0 wrote a transient light map for `inherit` under `.dark` and corrected it with a layout cleanup before paint; 0.8.1 writes the correct map or none); layout cleanup never clears variables, stale names are removed while applying the next map and unmount removal runs in a passive effect after children's layout cleanups, so children's layout effects see the previous/last values across updates and unmount; distinct hook errors have non-empty messages.
- **React budget:** `./react` is allowed up to 1600 B instead of 1500 B; the public total remains 6000 B.

No stored configuration, revision, event or PostgreSQL schema object needs migration for 0.8.1, and no stored data is rewritten; rolling back to 0.8.0 is pinning the previous tag with the existing data. See the [rendering guide](rendering.md), the [editor guide](editor.md) and the [design MCP guide](design-mcp.md).

Install with `pnpm add 'git+https://github.com/alfredo-petri/morpheus.git#v0.8.1'`.

## 0.8.0

Adds the headless editing contract (spec 005 M3b): `./editor` with `designOptions`, `DESIGN_COMMANDS`, `resolveEditorPreferences`, `createEditorSession`, `editorMessages`, `formatDesignError` and `EDITOR_ERROR_CODES`; layered preferences (`locale`, `theme`, `motion`, editor density and panel, preview widths/theme/motion/default width/comparison, history depth, undo after save and leave protection) with host catalogs and labels; the asynchronous session with FIFO queue, frozen snapshots, local history, dirty tracking, explicit saving, conflicts, reload, presets, restore, session-only migrations and confirmation tokens in session or HMAC mode bound to the loaded state and `localRevision`; typed infrastructure failures (`editor.infrastructure-failed`) without exception messages and publish summary difference errors; and `./mcp` with `registerDesignTools`, `designToolDefinitions`, `DESIGN_TOOL_CATALOG`, `DESIGN_TOOL_NAMES`, `designSkill` and the generated skill asset `dist/skills/morpheus-design/SKILL.md`. The MCP tools use a structural server interface validated with `@modelcontextprotocol/server` 2.6.0 and 2.5.0, per-request session lookup, optional discovery filtering through the host adapter middleware, strict schemas and top-level `confirmation`/`discard` envelope. Existing `./core`, `./css`, `./publication`, `./postgres`, `./tailwind`, `./react` and `./astro` behavior is preserved; `ERROR_CODES`, `PUBLICATION_ACTIONS`, `PublicationAction`, schema 1 and manifest 1.0.0 are unchanged. The only change in `./publication` is additive: `applyPreset` accepts an optional [`expected`](publication.md#drafts-and-conflicts) configuration, compared with the result of its own registry and never stored; if they differ it returns `draft.conflict` with `reason.issue: "unexpected-result"` and writes nothing. If your host already implements `PublicationPolicy`, note that the editor calls `authorize` several times per command, so it must have no side effects ([host callbacks](editor.md#host-callbacks)). New `./editor` and `./mcp` entries are additional; no production dependency was added and the public browser bundle budget is unchanged. See the [editor guide](editor.md), the [design MCP guide](design-mcp.md) and the new runnable examples with `pnpm release:rehearse`.

Install with `pnpm add 'git+https://github.com/alfredo-petri/morpheus.git#v0.8.0'`.

## 0.7.0

Adds the rendering adapters: `fromSrgbHex` in `./core`, `toCssText` and `surfaceAttributes` in `./css`, `./tailwind` with the `./tailwind/theme.css` asset, `./react` (`MorpheusSurface`, `useMorpheus`, `useSectionVariant`) and `./astro` (`surfaceProps`, `surfaceStyleSheet`). `react` and `react-dom` are optional peers (`^18.2.0 || ^19.0.0`); a host using `./react` installs `react` (and `@types/react`/`@types/react-dom` for TypeScript). Existing `./core`, `./css`, `./publication` and `./postgres` behavior is preserved, `ERROR_CODES` and existing unions are unchanged, and no new production dependency is added. The public browser budget is enforceably measured with esbuild ESM minified + gzip -9 (zod external): `./css` ≤ 4 kB, `./tailwind` ≤ 0.5 kB, `./react` ≤ 1.5 kB and public total ≤ 6 kB; server/admin entries are reported separately. `pnpm test:colors` sweeps all 16,777,216 colors in 32 deterministic shards with artifacts, and the Chromium fixture runs in CI from this release. See the [rendering guide](rendering.md), the [core guide](core.md#hex-color-entry) and the 0.6.0 section below for the PostgreSQL schema notification.

**Migration and rollback.** No stored configuration, revision, event or PostgreSQL schema object needs migration for 0.7.0; the rendering adapters are additive, and `./core`, `./css`, `./publication` and `./postgres` keep their 0.6.0 behavior and signatures. The tag only requires `react` when the host uses `./react`. Rolling back by pinning the 0.6.0 tag does not roll back host revisions, drafts or stored data; keep the existing data and use the 0.6.0 package with it (the 0.7.0 additions simply stop being imported).

Install with `pnpm add 'git+https://github.com/alfredo-petri/morpheus.git#v0.7.0'`.

## 0.6.0

**Breaking:** the library is now Morpheus. The package, repository, CSS and attribute prefixes, identifiers, test and CI variables, documentation skill and MCP contract changed together, with no aliases and no coexistence period. Update every consumer in one step.

| Area | 0.5.0 | 0.6.0 |
| --- | --- | --- |
| Package and imports | `@alfredo-petri/morphic` (`/core`, `/css`, `/publication`, `/publication/conformance`, `/postgres`) | `@alfredo-petri/morpheus` with the same subpaths |
| Repository URL | `https://github.com/alfredo-petri/morphic` | `https://github.com/alfredo-petri/morpheus` |
| CSS custom properties | `--morphic-*` | `--morpheus-*` |
| DOM attributes | `data-morphic-*` | `data-morpheus-*` |
| DTCG token extension | `io.github.alfredo-petri.morphic` | `io.github.alfredo-petri.morpheus` |
| Identifiers | `Morphic*`, `isMorphicProperty` | `Morpheus*`, `isMorpheusProperty` |
| Test and CI variables | `MORPHIC_TEST_DATABASE_URL`, `MORPHIC_DOCKER_CONTEXT` | `MORPHEUS_TEST_DATABASE_URL`, `MORPHEUS_DOCKER_CONTEXT` |
| Documentation skill | `.agents/skills/morphic-docs`, `morphic-docs` | `.agents/skills/morpheus-docs`, `morpheus-docs` |
| MCP server and URIs | `morphic-docs` server, `morphic://docs/<id>` | `morpheus-docs` server, `morpheus://docs/<id>` |
| Default PostgreSQL schema | `morphic` | `morpheus` |

The previous package, prefixes, keys, skill, server and URIs are no longer accepted or emitted. Rewrite imports, stylesheets, MCP configuration and any serialized token extension keys to the new spellings. The package does not write DOM attributes today; if your integration derives attribute names from the library, use the new `data-morpheus-*` prefix. The CSS adapter rejects the former `--` prefix and emits only `--morpheus-*` maps.

**Stored rows and JSON do not change.** Configurations, revisions and events already stored contain none of the renamed identifiers, so no row or JSON value is migrated or rewritten. The `design_revision`, `design_draft` and `design_outbox` tables, their rows, triggers, draft-row locks and JSON values stay unchanged. Roles are not renamed: existing role names and passwords stay as they are. The token extension key and CSS maps are derived output, so rewrite them only if you persisted them yourself.

**PostgreSQL schema: mandatory action before applying the DDL or starting 0.6.0.** The default schema changed to `morpheus` in the table above, and that name locates the data. If your deployment uses the former default schema, act before applying `postgresSchemaSql()` with its new default or starting 0.6.0; otherwise the new empty schema shadows the stored rows. Follow the steps below.

### Default PostgreSQL schema migration

The schema name locates the tables. If you used the former default schema, act before applying the default DDL or starting 0.6.0: stop every writer, then follow exactly one of the two mutually exclusive routes below; do not mix them. New installations and hosts that already pass the schema explicitly to both `postgresSchemaSql(schema)` and `createPostgresDesignRepository(client, { schema })` need no action.

**Route A — rename the schema first (recommended).** Stop every writer, rename in place, then apply the default DDL and start 0.6.0:

```sql
ALTER SCHEMA morphic RENAME TO morpheus;
```

```ts
await client.query(postgresSchemaSql())
```

The rename keeps object identities (OIDs), so existing roles and grants on the schema and its three tables continue to apply, and the immutability trigger stays active; the PostgreSQL tests verify a runtime role that only had `USAGE` and table grants on the former schema. Roles themselves are not renamed: an existing runtime role keeps its name and password. Grant or rename roles separately only if you want the new example spelling.

**Route B — keep the former schema name.** Stop writers and pass that name explicitly in both calls, never using the default in either place:

```ts
await client.query(postgresSchemaSql("morphic"))
const repository = createPostgresDesignRepository(client, { schema: "morphic" })
```

Reapplying `postgresSchemaSql("morphic")` is idempotent and leaves the `morpheus` schema uncreated. Every other DDL step, script or repository instance must use the same explicit name. Do not combine Route B with Route A's rename.

**If the default DDL already created the new schema first.** `CREATE SCHEMA IF NOT EXISTS "morpheus"` succeeds without touching the old schema, so the default repository reads empty data and a later rename fails because the destination exists. First **stop every writer** (application instances, workers, migration jobs), then inspect both schemas before removing anything. Count the rows and list every other object in the new schema, not only its three tables:

```sql
SELECT
  (SELECT count(*) FROM morpheus.design_revision) AS new_revisions,
  (SELECT count(*) FROM morpheus.design_draft) AS new_drafts,
  (SELECT count(*) FROM morpheus.design_outbox) AS new_outbox,
  (SELECT count(*) FROM morphic.design_revision) AS old_revisions,
  (SELECT count(*) FROM morphic.design_draft) AS old_drafts,
  (SELECT count(*) FROM morphic.design_outbox) AS old_outbox;

SELECT c.relkind, c.relname
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'morpheus'
ORDER BY c.relkind, c.relname;

SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS arguments
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'morpheus'
ORDER BY p.proname;

SELECT t.tgname AS trigger_name, c.relname AS table_name
FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'morpheus' AND NOT t.tgisinternal
ORDER BY t.tgname;

SELECT con.conname AS constraint_name, c.relname AS table_name, con.contype
FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'morpheus'
ORDER BY con.conname;

SELECT t.typname AS type_name, t.typtype
FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE n.nspname = 'morpheus' AND (t.typrelid <> 0 OR t.typtype NOT IN ('b'))
ORDER BY t.typname;
```

Never drop a schema that has rows. The empty schema created by the default DDL still contains the three tables, the `design_revision_immutable` function, the `design_revision_immutable` and `design_revision_no_truncate` triggers, the `design_outbox_pending` index, the identity sequence `design_outbox_sequence_seq`, the primary/unique/foreign-key/check/NOT NULL constraints of the DDL and the implicit row types of the three tables. Expect exactly that object inventory (including triggers, constraints, types and the sequence `design_outbox_sequence_seq`) and no other relation, routine, trigger, constraint or type; if anything unexpected appears, stop and reconcile it explicitly before any `DROP`. The PostgreSQL tests cover an extra trigger or constraint being detected before any drop. If all three `morpheus` counts are zero, the old schema holds the data and no unexpected objects exist, stop any remaining writer. First run the recount alone as its own separate step immediately before removing, to catch a concurrent write:

```sql
SELECT
  (SELECT count(*) FROM morpheus.design_revision) AS new_revisions,
  (SELECT count(*) FROM morpheus.design_draft) AS new_drafts,
  (SELECT count(*) FROM morpheus.design_outbox) AS new_outbox;
```

Confirm that all three counts are zero and do not paste the removal statements into the same script: if any count is not zero, or anything unexpected appeared, stop and do not continue. Only after the zero recount, run the removal in a second separate step (removing the known empty objects one by one avoids a blind `DROP SCHEMA ... CASCADE`; the final `DROP SCHEMA` without `CASCADE` fails if anything unexpected remains):

```sql
DROP TABLE morpheus.design_outbox;
DROP TABLE morpheus.design_draft;
DROP TABLE morpheus.design_revision;
DROP FUNCTION morpheus.design_revision_immutable();
DROP SCHEMA morpheus;
ALTER SCHEMA morphic RENAME TO morpheus;
```

Then reapply the default DDL and start 0.6.0. If both schemas have data, stop and reconcile them explicitly before continuing; do not remove either schema. If only the new schema has data, keep it and verify the old one is empty before dropping anything. The PostgreSQL recovery tests in `test/postgres/schema-rename.test.ts` verify the empty-schema counts, the failed rename after the default DDL, the explicit recovery path above and the rollback grant behavior.

**Rollback to 0.5.0.** Stop every writer. Execute only one of these two mutually exclusive options; do not mix them.

**Option 1 — rename the schema back to the 0.5.0 default.** Rename the schema to `morphic`, then start 0.5.0 with its default schema:

```sql
ALTER SCHEMA morpheus RENAME TO morphic;
```

```ts
await client.query(postgresSchemaSql())
```

**Option 2 — do not rename; keep `morpheus` explicitly.** Leave the schema named `morpheus` and start 0.5.0 passing that name to both calls:

```ts
await client.query(postgresSchemaSql("morpheus"))
const repository = createPostgresDesignRepository(client, { schema: "morpheus" })
```

Do not mix the options or start 0.5.0 with the wrong schema choice: if you keep the schema named `morpheus` (Option 2) but apply the 0.5.0 default DDL, or rename it back (Option 1) but pass `morpheus` explicitly, PostgreSQL creates a new empty schema for the other name and the repository reads no data while the real rows stay in the original schema. A later rename then fails because that new empty schema already occupies the destination; inspect both schemas with the detection query above before removing anything. Roles and grants follow the schema object under either option; no re-grant is needed.

Install with `pnpm add 'git+https://github.com/alfredo-petri/morpheus.git#v0.6.0'`.

## 0.5.0

Follow-ups from the 0.4.0 review and the decisions recorded in the [comparison notes](core.md#comparison) and [publication guide](publication.md#versions). No stored configuration or revision needs migration.

- `diffDesign(before, after, { manifest }?)` accepts an optional manifest. With an active Hybrid, changes to the profiles of the sources used by its sections are marked `effective`; a control the Hybrid defines itself prevails over a source control with the same ID (a whole `controls` object added or removed is effective only if some ID is not shadowed), and the shared identity keeps its priority. Changes to a source profile's `sections` and to the whole profile of a used source are effective. Without the manifest, or with a concrete active pattern, nothing changes. `resolveDesign` and `suspended` are unchanged. The publication service's `compare` always passes the manifest.
- `compare` checks both sides against your manifest and returns `schema.unsupported-version` when either has a pattern or schema version newer than this release, even when both sides agree. Each error carries `reason.side` (`from` or `to`); `diffDesign` keeps its checks between the two sides.
- `restoredFrom` names the most recent restore, and edits, presets and migrations of the restored draft keep it until the revision and its event. After a publication the next save starts a draft with `restoredFrom: null`.
- Direct calls to the repositories return an empty page for a `before` that is not a positive safe integer or a `limit` that is not a non-negative safe integer; PostgreSQL previously threw for a fractional `before`. The service already rejected these values. The exported conformance suite checks it.

Install with `pnpm add 'git+https://github.com/alfredo-petri/morphic.git#v0.5.0'`.

## 0.4.0

Adds the [PostgreSQL reference repository](postgres.md) (`@alfredo-petri/morphic/postgres`): `createPostgresDesignRepository` over a `SqlClient` you implement with your driver, and `postgresSchemaSql` with idempotent DDL to apply with your migration tool. It adds no production dependency. Adopting it is optional; the in-memory repository and your own adapters keep working.

Other changes:

- `applyMigration` compares confirmed losses structurally, so a confirmation read back from storage with reordered keys is accepted.
- `revisions` returns `publication.invalid` for a `limit` outside 1–1000 or a `before` that is not a positive safe integer. `relayEvents` takes only `limit` and throws a `RangeError` outside 1–1000. Calls with valid values are unchanged; check any host code that passed `0`, negative or fractional values.
- A revision number or draft version that is not a positive safe integer (such as `1.5`, `NaN` or `1e19`) never matches: `revision`, `restore` and `compare` return `revision.not-found`, `publish` returns `publication.conflict` and `saveDraft` returns `draft.conflict`, in every repository.

Install with `pnpm add 'git+https://github.com/alfredo-petri/morphic.git#v0.4.0'`. No stored configuration or revision needs migration.

## 0.3.0

Adds [design publication](publication.md) (`@alfredo-petri/morphic/publication` and `/publication/conformance`) and, in the [core](core.md), `diffDesign`, `applyPreset`, `planMigration` and `applyMigration`. Publication defines ports your host implements; the bundled in-memory repository is for tests and examples. The documentation server, `resolveDesign`, the CSS adapter, `ERROR_CODES`, `schemaVersion` 1 and the reference patterns `1.0.0` are unchanged.

**Breaking:** a source pattern named in a `hybrid` profile now needs its exact version in `patterns`, even when the profile is inactive. Version 0.2.0 accepted such configurations although the manual required the version. To migrate, add the missing entry, for example `"product": "1.0.0"`; `resolveDesign` reports each one as `pattern.version-mismatch` with `issue: "missing"` at `patterns.<id>`.

Install with `pnpm add 'git+https://github.com/alfredo-petri/morphic.git#v0.3.0'`. Stored configurations from 0.2.0 resolve as before once complete. Revisions you publish are independent of the package version: rolling back the tag does not roll back them. When a later release registers new pattern versions, follow the [upgrade procedure](publication.md#versions) before switching your site.

## 0.2.0

Adds the [design core and CSS adapter](core.md) as typed ES modules: `@alfredo-petri/morphic/core` and `@alfredo-petri/morphic/css`. Adopting them is optional; the documentation server, its tools, URIs and skill are unchanged. There is no stored visual configuration from 0.1.0 to migrate.

Install the tag as a dependency with `pnpm add 'git+https://github.com/alfredo-petri/morphic.git#v0.2.0'`. The installed package also brings the documentation server's dependencies. Configurations start at `schemaVersion` 1 with pattern versions `1.0.0`; future versions will document conversions here and keep the original until you confirm an irreversible change.

Four version numbers are independent: `schemaVersion` (configuration), each pattern version (rules), your host's revision per organization and surface, and the package SemVer. Rolling back the package by pinning the previous tag does not roll back host revisions.

## 0.1.0

First release: read-only MCP and skill. No previous configuration to migrate. Pin the Git tag rather than tracking a branch.

## Upgrade

Use a clean checkout of the selected release, install the frozen dependencies and run the coverage test. Restart the stdio process and check `docs_version`. Keep previous checkouts to roll back. The manual follows the host package version, not the version of an unrelated client.
