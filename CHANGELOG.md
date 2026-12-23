# Releases

## 0.8.1 — 2026-12-23

### Patch Changes

- Close the review follow-ups for the rendering adapters and headless editor, preserving 0.8.0 results for valid inputs outside the intentional differences listed in `docs/releases.md`. Selector grammar only refuses a type selector outside the start of a compound (`&section`, `[data-x]main`) and a prefix glued to `&` when `scope.surface` starts with a type (`main.surface`, `main > .site`); with a class, ID, attribute or pseudo-class root, prefix-`&` forms and `main&` keep the 0.8.0 CSS. `:where(.dark) &` is documented instead of `:where(.dark &)`, which zeroes the whole rule's specificity. `toCssText` refuses partial variable maps (missing required variables) and non-zero duration in reduced maps, and `toCssVariables` emits only the five known color roles, ignoring extra `tokens.color` keys as in 0.8.0. `referenceManifest` stays `DesignManifest` (assignment, defaults and string indexing keep compiling; the literal typing is planned for 0.9.0). The React runtime resolves theme, motion and an ancestor `.dark` synchronously before the first layout write on client mount and hydration, never writes a transient light map or a full duration before knowing the preference, reads only own properties in variable/attribute maps, keeps variables visible to children's layout effects across updates and unmount, documents the mount/StrictMode/`as` limits, gives distinct hook errors and non-empty surface attribute errors, rerenders `useMorpheus` consumers on system theme changes, ignores unrelated class mutations with `inherit`, follows a `.dark` ancestor without `matchMedia`, and documents Server Components, the React 18 SSR recipe with surface attributes and `dangerouslySetInnerHTML`/nonce, final layout/hydration behavior, `matchMedia` fallback, Tailwind variants and comma limits; add the executable React example, keep the public bundle within budget with the `./react` ceiling at 1600 B and total 6000 B, Node 26.15.1 in `.node-version`, and type-check the rendering fixture in CI; the compatibility suite compares React `setProperty`/attribute sequences with the published 0.8.0 dist and fails or warns clearly when the tag is unavailable outside CI. `diffDesign` ignores explicit `undefined` object keys. Tests cover exact reduced-motion blocks, color sweep failure paths, hydration errors without `matchMedia`, combinators/commas inside `:where`/`:is`/`:not`, a comparison suite running scenarios against the published 0.8.0 `dist/`, and React 18/19 sequence checks against that dist.
- Editor and MCP follow-ups: structural comparisons ignore object keys whose value is `undefined` (JSON round-trip repositories keep `dirty: false` and preset merge/replace succeed); only truly neutral preference signals (equal inputs) keep the resolved reference and diagnostics without notifying, while obsolete-width and locale-fallback diagnostics notify and corrections remove them; a new lock in the organization layer ignores only the locked key; rejected promises from telemetry and subscribe listeners are absorbed; the skill requires showing every sensitive action's confirmation summary and user approval before resending a token, a new session after `unexpected-result`, `design_state` before `design_reload`, and an opaque `actor` that never is a name or e-mail; manual corrections cover the publication limits, disabled `design.migrate` ordering, confirmation reuse and `ToolCatalog.has()`; coverage excludes CLI-only command scripts and the SDK 2.5.0 rehearsal scope is stated accurately.
- No stored configuration, revision, event or PostgreSQL schema object needs migration for 0.8.1, and no stored data is rewritten. Rollback to 0.8.0 is simply pinning the previous tag with existing data.

## 0.8.0 — 2026-12-23

### Minor Changes

- Add the 0.8.0 headless editor and design MCP contract (spec 005 M3b): `./editor` exports `designOptions`, `DESIGN_COMMANDS`, `createEditorSession`, `resolveEditorPreferences`, `editorMessages`, `formatDesignError` and `EDITOR_ERROR_CODES` with frozen snapshots, layered preferences, session/FIFO lifecycle, local history, persisted commands, conflicts, reload, presets, restore, session-only migrations, confirmation tokens (session and HMAC with `ConfirmationStore`), typed infrastructure failures without exception messages, and the new `editor.infrastructure-failed` code. `./mcp` exports `registerDesignTools`, `designToolDefinitions`, `DESIGN_TOOL_CATALOG`, `DESIGN_TOOL_NAMES`, `designSkill` and `DesignToolRegistrationError`, with generated `src/mcp/skill.generated.ts` and the distributed `dist/skills/morpheus-design/SKILL.md` asset, validated against `@modelcontextprotocol/server` 2.6.0 and 2.5.0. Add the English `editor.md` and `design-mcp.md` guides and executable examples; existing core, CSS, publication, PostgreSQL and rendering contracts are preserved.
- The editor session copies the manifest, presets, migrations and other host data when it is created; changing them needs a new session. Every command asks the policy again right before it returns, consumes a token or writes, settles its result before notifying, and does nothing after the session closes.
- `applyPreset` in the publication service accepts an optional `expected`. It still computes the result from its own registry and only compares; a different expectation is refused with `draft.conflict` (`reason.issue: "unexpected-result"`) without writing anything. Calls without it behave as in 0.7.0.
- A lock added after the user stored preferences ignores only the locked keys, with a diagnostic. MCP results carry the localized text and, in a second text block, the JSON of `structuredContent` for clients that only read `content`.

## 0.7.0 — 2026-12-22

### Minor Changes

- Add the 0.7.0 rendering adapters (spec 005 M3a): `fromSrgbHex` in `./core`; `toCssText` with the restricted selector grammar and common T15 validator, plus `surfaceAttributes` in `./css`; typed variant classes in `./tailwind` and the built `./tailwind/theme.css` asset; `MorpheusSurface`, `useMorpheus` and `useSectionVariant` in `./react` (React 18/19 optional peer); and `surfaceProps`/`surfaceStyleSheet` in `./astro`. Add the sharded exhaustive `pnpm test:colors` coverage, the bundle budget measurement, the independent Astro/React/Tailwind Chromium fixture, and the 0.6.0 PostgreSQL empty-schema recovery guidance.

## 0.6.0 — 2026-12-22

### Minor Changes

- 2ca2a3b: Breaking: rename the package and public contract to Morpheus, with no aliases or coexistence period.
  
  - Package `@alfredo-petri/morpheus` (scope unchanged) and repository URL `https://github.com/alfredo-petri/morpheus`.
  - CSS custom properties use `--morpheus-*`; any `data-morpheus-*` attributes, identifiers, test and CI variables, the `.agents/skills/morpheus-docs` skill and the MCP server name and resource URIs (`morpheus://docs/...`) use the new name.
  - The DTCG brand token extension key is `io.github.alfredo-petri.morpheus`; the default PostgreSQL schema is `morpheus`.
  - Stored configurations, revisions, events and `design_*` rows do not migrate: table names, JSON values, locks and roles stay unchanged.
  - **PostgreSQL schema upgrade:** the default schema changed to `morpheus`. Deployments using the former default schema must rename it or pass the explicit `{ schema }` name to both calls **before applying `postgresSchemaSql()` or starting 0.6.0**. See the [0.6.0 migration guide](docs/releases.md#060), including detection and recovery when the new empty schema was created first and rollback steps.

## 0.5.0 — 2026-12-21

### Minor Changes

- fd91ec7: Apply the decisions on comparison and restores, and guard page arguments in the repositories.
  
  - `compare` in the publication service checks both snapshots against your manifest and returns `schema.unsupported-version` when either side has a pattern or schema version newer than this release, even if both sides agree. Each error carries `reason.side` (`from` or `to`). `diffDesign` keeps its pairwise version check and does not take a manifest for it.
  - The in-memory and PostgreSQL repositories return an empty page when `revisions` gets a `before` that is not a positive safe integer, or when `revisions` or `pendingEvents` gets a `limit` that is not a non-negative safe integer. PostgreSQL threw for a fractional `before`, and memory truncated a fractional `limit`. The exported conformance suite checks it. The service already rejected these values, so only direct repository calls change.
  - `restoredFrom` is documented and tested: it names the most recent restore, and edits, presets and migrations of the restored draft keep it until the revision and its event.
  - `diffDesign` accepts an optional third argument `{ manifest }`. With an active Hybrid, changes to the profiles of the sources used by its sections are marked `effective`; a control the Hybrid defines itself prevails over a source control with the same ID, and the shared identity keeps its priority. Without the manifest, or with a concrete active pattern, nothing changes. A control the Hybrid defines itself shadows the same ID in a source; a whole `controls` object added or removed is effective only when at least one of its IDs is not shadowed, and changes to a source profile's `sections` or to the whole used profile are effective. `resolveDesign` and `suspended` are unchanged. The publication service's `compare` always passes the manifest.

## 0.4.0 — 2026-12-21

### Minor Changes

- ec86724: Add the PostgreSQL reference repository and tighten page arguments.

  - `@alfredo-petri/morphic/postgres`: `createPostgresDesignRepository` over a `SqlClient` your host implements with its own driver, and `postgresSchemaSql` with idempotent DDL (immutable revisions by trigger, one draft row as the lock of each organization and surface, outbox in the same transaction). No new production dependency. It passes the exported conformance suite and is tested against PostgreSQL 18 with parallel first drafts, first publications and publications against the same head.
  - `applyMigration` compares confirmed losses structurally, regardless of key order.
  - `revisions` rejects a `limit` outside 1–1000 or a `before` that is not a positive safe integer with `publication.invalid`; `relayEvents` throws a `RangeError` for an invalid `limit`.

## 0.3.0 — 2026-12-21

### Minor Changes

- e358e4d: Add design publication and version tools.

  - `@alfredo-petri/morphic/publication`: host ports for revisions, policy, clock and events; one draft per organization and surface with a continuous `draftVersion`; immutable revisions published against the expected head with explicit conflicts; restore into a draft; `DesignRevisionPublished` stored with the revision and delivered at least once, with `relayEvents` for host infrastructure. Includes an in-memory repository.
  - `@alfredo-petri/morphic/publication/conformance`: `runDesignRepositoryConformance` checks a host repository against the port contract, comparing values regardless of key order.
  - Core: `diffDesign` compares stored configurations, `applyPreset` materializes host presets in a profile, `planMigration` and `applyMigration` convert older pattern versions with confirmed losses. Older stored versions need a migration; newer ones are unsupported.
  - Breaking: a source pattern named in a `hybrid` profile now needs its exact version in `patterns`, even when the profile is inactive. See the 0.3.0 migration notes.
  - The release rehearsal runs every example from the tag and checks the documented dependency count; GitHub Actions are pinned by commit SHA; the 0.2.0 changelog entry is dated.

## 0.2.0 — 2026-12-20

### Minor Changes

- e635b31: Add the design core (`@alfredo-petri/morphic/core`) and the CSS variable adapter (`@alfredo-petri/morphic/css`).
  - `resolveDesign` validates a declarative configuration per organization and surface and switches between Editorial, Product and Hybrid without losing inactive preferences. Errors have stable codes, paths and structured reasons.
  - `referenceManifest` registers the three reference patterns at version `1.0.0`.
  - Light and dark palettes are derived in OKLCH, gamut-mapped to sRGB, typed as DTCG 2025.10 tokens and rejected when a required pair fails WCAG 2.2 AA.
  - `toCssVariables` returns `--morphic-` variable maps per theme and motion; `applyCssVariables` replaces them on one surface container.
  - Typed ES modules are compiled into the Git tag. Installing the tag also installs the documentation server's dependencies. See the design core guide and the 0.2.0 migration notes.

## 0.1.0 — 2026-12-20

- Added the consumer manual, design contract and integration roadmap.
- Added a read-only documentation MCP server, resource discovery, section lookup, search and a Morphic reading skill.
- Added an end-to-end documentation coverage check for consumers of the shared reader.
