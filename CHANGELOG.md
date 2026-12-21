# Releases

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
