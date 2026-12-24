# Design core and CSS adapter

Available since v0.2.0; comparison, presets and migrations since v0.3.0; see [rendering adapters](rendering.md) for CSS, Tailwind, React and Astro. The core resolves a page's active pattern, identity tokens and section variants from declarative data. The CSS adapter turns a resolution into custom-property maps. Neither imports a framework, the DOM, the file system or the MCP SDK. For drafts, revisions and publishing, see [design publication](publication.md).

## Installation

Use Node 26 LTS and pnpm 11.8.0. Morpheus is distributed through Git tags, not a package registry. Pin a release tag, never a branch:

```sh
pnpm add 'git+https://github.com/alfredo-petri/morpheus.git#v0.9.0'
```

The tag contains compiled JavaScript and type declarations, so no build step runs on install. Commit your lockfile and install with `pnpm install --frozen-lockfile`.

Installing the package also installs the dependencies of the documentation server, because both ship from one root package: `zod`, `marked` and `@modelcontextprotocol/server` with `@modelcontextprotocol/core` and `@opentelemetry/api`, five production packages. The core, the adapters and the publication entry points only import `zod` at runtime; the other packages are installed but never loaded by these entry points.

## Imports

| Entry point | Exports |
| --- | --- |
| `@alfredo-petri/morpheus/core` | `resolveDesign`, `diffDesign`, `applyPreset`, `planMigration`, `applyMigration`, `referenceManifest`, `referenceManifestLiteral`, `ERROR_CODES`, `PRESET_ERROR_CODES`, `MIGRATION_ERROR_CODES`, `contrastRatio`, `meetsContrast`, `toSrgbHex`, `fromSrgbHex` and the types `DesignConfig`, `DesignInput`, `DesignResult`, `DesignResolution`, `DesignError`, `HostCapabilities`, `DesignManifest`, `Identity`, `DesignChange`, `Preset`, `PresetRegistry`, `MigrationRegistry`, `MigrationPlan`, `FromSrgbHexResult` and related types |
| `@alfredo-petri/morpheus/css` | `toCssVariables`, `applyCssVariables`, `toCssText`, `surfaceAttributes` and the types `CssVariables`, `CssVariableSets`, `StyleTarget`, `CssTextScope`, `DarkScope`, `ReducedMotionScope` |

Both are ES modules with TypeScript declarations. There is no root entry point.

## Example

Switch from Product to Editorial and back. The bento layout chosen for Product is suspended while Editorial is active and returns unchanged. Then replace the CSS variables of one surface.

```ts
import assert from "node:assert/strict"
import { referenceManifest, resolveDesign, type DesignConfig, type HostCapabilities } from "@alfredo-petri/morpheus/core"
import { applyCssVariables, toCssVariables, type StyleTarget } from "@alfredo-petri/morpheus/css"

const context = { organization: "example-org", surface: "public" } as const

const capabilities: HostCapabilities = {
  sections: [
    { id: "intro", type: "hero" },
    { id: "notes", type: "articles" },
    { id: "work", type: "projects" },
  ],
  renderers: {
    hero: ["typographic", "showcase"],
    articles: ["list", "cards"],
    projects: ["list", "grid", "bento"],
  },
  fonts: { editorial: { heading: ["Fraunces", "serif"], body: ["Inter", "sans-serif"] } },
}

const config: DesignConfig = {
  schemaVersion: 1,
  context,
  identity: { brand: { l: 0.55, c: 0.15, h: 220 }, contrast: "standard", fonts: "editorial", space: 4, radius: 6, motion: 200 },
  activePattern: "product",
  patterns: { editorial: "1.0.0", product: "1.0.0" },
  preferences: {
    editorial: { controls: { readingWidth: 72 } },
    product: { sections: { work: { variant: "bento" } } },
  },
}

function resolve(activePattern: string) {
  const result = resolveDesign({ context, capabilities, manifest: referenceManifest, config: { ...config, activePattern } })
  if (!result.ok) throw new Error(result.errors.map(error => `${error.code} at ${error.path.join(".")}`).join("\n"))
  return result.value
}

const product = resolve("product")
const editorial = resolve("editorial")
assert.equal(editorial.sections.find(section => section.id === "work")?.variant, "list")
const back = resolve("product")
assert.deepEqual(back, product)
assert.equal(back.sections.find(section => section.id === "work")?.variant, "bento")

// In a browser, pass the surface container's element.style instead of this map.
const style = new Map<string, string>()
const target: StyleTarget = {
  setProperty: (name, value) => { style.set(name, value) },
  removeProperty: name => style.delete(name),
}
const before = toCssVariables(editorial).light.full
applyCssVariables(target, before)
const after = toCssVariables(back).dark.reduced
applyCssVariables(target, after, before)
assert.equal(style.has("--morpheus-control-reading-width"), false)
console.log(Object.fromEntries(style))
```

Save the projection only for display. Store the configuration with all profiles; never overwrite it with a resolution.

## Inputs

`resolveDesign({ context, capabilities, manifest, config })` is pure: it never mutates its input, keeps no state and returns `{ ok: true, value }` or `{ ok: false, errors }`, never a partial result. Only `config` is treated as untrusted data; the input object comes from your host code, and if it is not an object with these fields `resolveDesign` throws a `TypeError` instead of returning errors.

- **context**: the trusted organization and surface (`public` or `admin`) from your session, not from the stored data. The configuration's `context` must match it exactly.
- **capabilities**: section instances in page order (unique `id` and a `type`), the variants each renderer can draw, and font pairs by ID. Font family names are letters, digits, spaces and hyphens. Texts, translations and order stay in your page model.
- **manifest**: pass `referenceManifest` to register Editorial, Product and Hybrid (all `1.0.0`), or your own manifest with the same shape. `referenceManifestLiteral` is the same frozen value with a literal type for `defineVariantClasses`; `referenceManifest` keeps the wide `DesignManifest` type for reassignment, defaults and string indexing (0.9.0 adds the literal option without changing it). Every registered pattern must cover every section type in your capabilities, even a pattern the configuration does not use; register only the patterns your page can render.
- **config**: `unknown` at runtime, validated in full, including deserialized JSON. `schemaVersion` is `1`. `patterns` maps every pattern used by the active pattern or a stored profile to its exact version, including each source named in a `hybrid` profile, active or not (required since v0.3.0). `preferences` holds one profile per pattern: `controls` by control ID and `sections` by section ID. In the `hybrid` profile each section names its concrete source: `{ "pattern": "product", "variant": "bento" }`.

| Pattern | Controls | Sections (default first) |
| --- | --- | --- |
| `editorial` | `readingWidth` 56–80 ch, step 1 (68); `motion`: `subtle`, `none` | hero `typographic`; articles `list`; projects `list`. Requires `radius` ≤ 16 |
| `product` | `density`: `comfortable`, `compact`; `previewEffects`: `on`, `off`. Compact density requires `previewEffects` `off` | hero `showcase`, `text`; articles `cards`, `list`; projects `grid`, `bento` |
| `hybrid` | `readingWidth` 56–80 ch (68) | Per section from `editorial` or `product`. Defaults: hero Product `showcase`, articles Editorial `list`, projects Product `grid` |

The resolution contains `context`, `pattern`, a copy of `identity`, `tokens`, `contrast` checks, `sections` in page order with the concrete `pattern` and `variant`, the active pattern's `controls` with their applicable values, and `suspended` preferences of inactive profiles.

## Constraints

- Every stored profile is validated, active or not. A suspended preference is kept; an invalid one is an error. Requesting bento in the Editorial profile fails; keeping bento in the Product profile while Editorial is active succeeds.
- Defaults fill absent choices only. They never replace an invalid choice. If the renderer cannot draw a default the active pattern needs, choose a drawable variant in the profile.
- Versions are exact. A configuration that names another pattern version or schema version is blocked until you migrate it explicitly.
- Hybrid never references itself or another hybrid. Its own controls apply; the profiles of its sources are suspended. The shared identity prevails: identity requirements of a source pattern, such as the Editorial `radius` limit, apply only when that pattern is active, not to its sections inside Hybrid. Typography and rhythm come from the shared identity.
- Configuration never contains code, free CSS, unknown keys or non-finite numbers. IDs start with a letter and use letters, digits, `_` and `-`.
- Contrast is measured on the emitted 8-bit sRGB colors in both themes and compared unrounded: text on background and text on brand at 4.5:1, brand used as large text on background at 3:1, and the focus indicator on the background at 3:1. A failing pair rejects the identity; colors are never adjusted automatically.

## Error codes

Errors in the trusted context, the manifest or the capabilities stop validation before the configuration is checked, so fix host inputs first. Each error has a stable `code`, a `path` into the configuration (or into `manifest`, `capabilities` or the trusted `context` when prefixed) and a structured `reason`. Reasons hold IDs, limits and measurements, never free text from the input. Localize messages in your host.

| Code | Meaning |
| --- | --- |
| `schema.invalid` | Shape, type, range or format outside the schema |
| `schema.unsupported-version` | `schemaVersion` is not supported by this release |
| `context.invalid` | The trusted context passed by the host is malformed |
| `context.mismatch` | Organization or surface differs from the trusted context; `reason.fields` names which |
| `manifest.invalid` | Duplicate IDs, impossible defaults, unknown references or empty domains in the manifest |
| `capabilities.invalid` | Duplicate section IDs or a section type without a renderer |
| `pattern.unknown` | The pattern is not registered, or is not a source of the hybrid pattern |
| `pattern.version-mismatch` | The stored version differs from the registered one, or is missing |
| `control.unknown` | The pattern has no such control |
| `control.invalid` | The value is outside the control's domain |
| `constraint.violated` | A combination of control values is not allowed |
| `section.unknown` | The section ID or type is not available for the pattern |
| `variant.not-allowed` | The pattern does not offer the variant for that section type |
| `variant.unsupported` | Your renderer cannot draw the variant |
| `hybrid.cycle` | A hybrid references a hybrid pattern |
| `identity.incompatible` | The identity breaks a requirement of the active pattern |
| `font.unavailable` | The font pair is not registered in the capabilities |
| `contrast.insufficient` | A required pair fails. The path is always `identity.brand`, the input every palette derives from; `reason` has theme, pair (`foreground`, `background`), use, minimum and ratio |

## Hex color entry

`fromSrgbHex(hex: unknown): FromSrgbHexResult` converts an exact `#rrggbb` string (upper or lower case) to OKLCH using only the inverse of `toSrgbHex`'s matrices and operations, repairing quantization at the fixed precision levels `(6,6,4)` through `(10,10,8)` and returning the first candidate whose `toSrgbHex` round-trips, or the normalized exact inverse if none does. Invalid input never throws: it returns a single `schema.invalid` error with `path: []` and `reason: { expected: "#rrggbb", gotType: typeof hex, issue: "format" | "not-string" }` without echoing the text. `ERROR_CODES` is unchanged. All 16,777,216 values are checked by the separate `pnpm test:colors --shard=s/32`; the default `pnpm test` covers deterministic samples. See [rendering adapters](rendering.md#fromsrgbhex) for the grammar, fixed vectors and exhaustive shard report.

## Comparison

`diffDesign(before, after, options?)` compares two stored configurations of the same organization, surface, schema and pattern versions. It returns `{ ok: true, value }` with changes sorted by path, each `{ path, kind, before?, after?, effective }`, where `kind` is `added`, `removed` or `changed`. A change stops at the first level missing on one side, such as a whole new profile. `effective` is true for identity, `activePattern`, versions and the profile of the active pattern; a change to a suspended profile is not effective.

Since v0.5.0 you may pass `options` as `{ manifest }`. With an active Hybrid, `effective` is also true for changes to the profiles of the sources used by its sections: those named by the Hybrid's section defaults in the manifest or chosen in the Hybrid profile's `sections`. A control the Hybrid defines itself prevails over a source control with the same ID, so a per-control change to that shadowed ID is not effective. A whole `controls` object added or removed is effective only when at least one of its IDs is not shadowed; if every ID is shadowed, or the object is empty, it is not effective. Changes to a source profile's `sections` and to the whole profile of a used source are effective. The shared identity keeps its priority. Without `manifest`, or with a concrete active pattern, a profile other than the active one is never effective; `resolveDesign` and its `suspended` list are not affected.

Different contexts return `context.mismatch`. A different `schemaVersion`, or one pattern at two versions, returns `migration.required`; migrate first. A `schemaVersion` newer than this release returns `schema.unsupported-version`.

## Presets and migrations

`applyPreset({ context, capabilities, manifest, config, presets, preset: { id, version }, mode })` materializes a preset in the profile of its pattern and returns `{ config, changes }`. A preset is declarative data in your registry, `{ presets: [{ id, version, pattern, patternVersion, activate, controls?, sections? }] }`, and never contains identity. `merge` keeps the profile's other choices; `replace` replaces the profile. `activate` makes the pattern active. Missing versions of the pattern and of the sources its Hybrid sections name are added from the manifest. The result goes through `resolveDesign`, so an incompatible identity returns `identity.incompatible` and the brand is never changed. Store the returned configuration; it does not refer to the preset.

`planMigration({ config, manifest, migrations })` plans the conversion of a stored configuration to the pattern versions in `manifest`. Your registry lists `{ patterns: [{ pattern, from, to, steps }] }` with the steps `renameControl`, `mapControlValue`, `mapVariant`, `dropControl` and `dropVariant`, kept apart from the manifest. Versions are exact and chained in order; section steps also apply to Hybrid sections that name the pattern. The plan holds a copy of the original (`from`), the migrated `config`, the `steps` and the `losses`: dropped choices and values merged by many-to-one mappings. `applyMigration(plan)` returns the configuration only when there are no losses or you pass their exact list, `applyMigration(plan, { losses: plan.losses })`; the list is compared structurally, so a confirmation read back from storage with reordered keys still matches (since v0.4.0). The original is never changed. Only `schemaVersion` 1 exists, so there are no schema conversions yet.

Versions are classified the same way everywhere: older than this release or manifest → `migration.required` (or a plan); newer → `schema.unsupported-version`. `resolveDesign` itself is unchanged and still reports `pattern.version-mismatch`.

## Preset and migration error codes

| Code | Meaning |
| --- | --- |
| `preset.unknown` | No preset with that ID; `reason.known` lists the IDs |
| `preset.version-mismatch` | The preset exists in other versions; `reason.registered` lists them |
| `preset.pattern-version-mismatch` | The preset was written for another version of its pattern |
| `preset.invalid` | The registry has unknown keys, identity, code, duplicates or an unknown pattern |
| `migration.required` | Stored data uses an older version; migrate it first |
| `migration.unavailable` | No migration leads from the stored version to the registered one |
| `migration.ambiguous` | More than one migration starts at the same version |
| `migration.loss-unconfirmed` | The plan drops or merges choices; pass `reason.losses` to confirm |

## Tokens

Tokens follow the [DTCG 2025.10](https://www.designtokens.org/tr/2025.10/) type model. Morpheus does not read or write DTCG files.

| Token | `$type` | `$value` |
| --- | --- | --- |
| `color.light.*`, `color.dark.*` | `color` | `{ colorSpace: "oklch", components: [l, c, h], alpha: 1, hex }` |
| `font.heading`, `font.body` | `fontFamily` | Array of family names |
| `space.xs` … `space.xl`, `radius` | `dimension` | `{ value, unit: "px" }`: space is 1, 2, 4, 6 and 10 times the identity unit |
| `duration` | `duration` | `{ value, unit: "ms" }` |

Color roles are `background`, `text`, `brand`, `onBrand` and `focus`. Both palettes derive from the same identity in OKLCH. A color outside sRGB keeps its lightness and hue while chroma is reduced; `components` hold the mapped color and `hex` the rendered one. The brand token keeps the requested color in `$extensions["io.github.alfredo-petri.morpheus"].source`. The text on brand is white (`#ffffff`) or black (`#000000`), whichever contrasts more; the brand itself is never changed.

## CSS scope

`toCssVariables(resolution)` returns four frozen maps: `light.full`, `light.reduced`, `dark.full` and `dark.reduced`. It throws a `TypeError` for anything but a successful resolution, including a modified one that fails contrast. Fields your host adds to a resolution are ignored, including extra keys in `tokens.color`: only the five known roles `background`, `text`, `brand`, `onBrand` and `focus` are emitted. Choose the theme and motion map in your host and call `applyCssVariables(element.style, next, previous)` on the container of one surface. It sets the new map and removes properties only the previous map had. Nothing is written to `:root`, no selector or media query is emitted and user CSS is never interpolated.

| Property | Value |
| --- | --- |
| `--morpheus-color-background` | Hex color |
| `--morpheus-color-text` | Hex color |
| `--morpheus-color-brand` | Hex color |
| `--morpheus-color-on-brand` | Hex color |
| `--morpheus-color-focus` | Hex color; draw the focus ring with an offset so it touches only the background |
| `--morpheus-font-heading` | Quoted family list with generic fallback |
| `--morpheus-font-body` | Quoted family list with generic fallback |
| `--morpheus-radius` | `px` |
| `--morpheus-space-xs` | `px` |
| `--morpheus-space-s` | `px` |
| `--morpheus-space-m` | `px` |
| `--morpheus-space-l` | `px` |
| `--morpheus-space-xl` | `px` |
| `--morpheus-duration` | `ms`; `0ms` in reduced maps, which suppress non-essential motion |
| `--morpheus-control-<id>` | Range control of the active pattern in kebab case, such as `--morpheus-control-reading-width: 72ch` |

Range control IDs must convert to a valid, distinct name (no `__` and no trailing `_` or `-`); otherwise `resolveDesign` rejects the manifest with `manifest.invalid`. Keep separate containers for each organization and surface so variables never inherit across them. Choice controls such as `density` are data for your renderers and are not emitted.

## Limits

The core does not certify a page. Keyboard order, real focus visibility, every locale, responsive layouts and rendering cost must be checked in your visual integration. Contrast covers opaque colors on the documented pairs only; transparency or arbitrary backgrounds need their own check. Authorization and storage belong to your host; [design publication](publication.md) defines the ports. Rolling back the package tag does not roll back your stored revisions.

## Planned

Not available yet: reference presets, DTCG file exchange and automatic contrast adjustment. Since v0.7.0 the CSS, Tailwind, React and Astro rendering adapters are available; since v0.8.0 the headless editor session and design commands are available in `./editor`, and the [design MCP tools](design-mcp.md) expose them alongside the read-only [documentation server](mcp.md); since v0.9.0 the [isolated preview](preview.md) server, window protocol and editor host are available in `./preview`, `./preview/server` and `./preview/client`, and the visual React editor and components are available in `./react/editor` ([visual editor guide](editor-ui.md)).
