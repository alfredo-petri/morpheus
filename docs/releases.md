# Versions and migration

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

**Data:** stored configurations, revisions and events need no migration; they contain none of the renamed identifiers. The `design_revision`, `design_draft` and `design_outbox` tables, their rows, triggers, draft-row locks and JSON values stay unchanged. The token extension key and CSS maps are derived output, so rewrite them only if you persisted them yourself. If your PostgreSQL deployment uses the previous default schema, either rename it with `ALTER SCHEMA <previous name> RENAME TO morpheus` or pass that schema name explicitly to `postgresSchemaSql(schema)` and `createPostgresDesignRepository(client, { schema })`; table names and data do not change.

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
