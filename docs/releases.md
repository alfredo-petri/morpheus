# Versions and migration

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
