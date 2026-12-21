# Releases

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
