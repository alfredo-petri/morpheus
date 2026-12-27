# Rendering adapters: CSS, Tailwind, React and Astro

Available since v0.7.0. This guide covers the host-facing rendering layer: converting brand hex colors, generating a host-scoped stylesheet from a resolution, deriving surface attributes, mapping section variants to static Tailwind classes, and applying a resolution in React or Astro without a theme or motion flash. The headless editor session and MCP design tools shipped since v0.8.0 ([editor guide](editor.md), [design MCP](design-mcp.md)); the React editor components and preview are available since v0.9.0 ([visual editor guide](editor-ui.md), [preview guide](preview.md)).

## Installation

```sh
pnpm add 'git+https://github.com/alfredo-petri/morpheus.git#v0.9.0'
```

The package still has five production packages. `react` and `react-dom` are optional peers in `^18.2.0 || ^19.0.0`; use `./react` with React 18 or 19 installed by the host, and install `@types/react` and `@types/react-dom` in TypeScript hosts. `./core`, `./css` and `./tailwind` do not depend on React; `./astro` is for Astro frontmatter in Node. The public browser budget is verified in `pnpm test:bundle`: `./css` ≤ 4 kB, `./tailwind` ≤ 0.5 kB, `./react` ≤ 1.7 kB (1700 B) and the public total ≤ 6 kB gzip, with `zod` external and reported separately.

| Entry point | Exports |
| --- | --- |
| `@alfredo-petri/morpheus/core` | Adds `fromSrgbHex` and `FromSrgbHexResult` to the [core](core.md) exports |
| `@alfredo-petri/morpheus/css` | Adds `toCssText`, `surfaceAttributes` and the `CssTextScope`, `DarkScope`, `ReducedMotionScope` types |
| `@alfredo-petri/morpheus/tailwind` | `defineVariantClasses`, `variantClass`, `VariantClassMap`, `VariantClasses` |
| `@alfredo-petri/morpheus/tailwind/theme.css` | Tailwind v4 `@theme inline` tokens as utilities |
| `@alfredo-petri/morpheus/react` | `MorpheusSurface`, `useMorpheus`, `useSectionVariant` and prop types |
| `@alfredo-petri/morpheus/astro` | `surfaceProps`, `surfaceStyleSheet` |

## `fromSrgbHex`

`fromSrgbHex(hex: unknown): FromSrgbHexResult` accepts only strings in exact `#rrggbb` form (six digits with `#`, upper or lower case). It never throws: invalid input returns `{ ok: false, errors }` with one `schema.invalid` error, `path: []` and `reason: { expected: "#rrggbb", gotType: typeof hex, issue: "format" | "not-string" }`; the received text is never echoed. `#rgb`, `#rrggbbaa`, `rgb(...)`, color names, whitespace, non-strings and missing `#` are refused. A valid input returns `{ ok: true, value }` with `l` in 0–1, `c` in 0–0.5 and `h` in 0–360.

The conversion decodes each 8-bit channel to linear sRGB and applies only the inverse of the matrices and operations of `toSrgbHex`; no new forward constants exist. It round-trips through `toSrgbHex` at the first precision level from `(6,6,4)`, `(7,7,5)`, `(8,8,6)`, `(9,9,7)`, `(10,10,8)` that matches, with half-away-from-zero rounding, normalizing `-0`, `c = 0 → h = 0` and `h ≥ 360 → 0`; if no level matches it returns the normalized exact inverse without neighbor search. Fixed values include `#000000 → { l: 0, c: 0, h: 0 }`, `#808080 → { l: 0.599871, c: 0, h: 0 }`, `#ff0000 → { l: 0.627955, c: 0.257683, h: 29.2339 }`, `#06b6d4 → { l: 0.714837, c: 0.125737, h: 215.2209 }`; `#0001ff` first matches at `(7,7,5)` as `{ l: 0.4523378, c: 0.3129928, h: 264.05752 }`. `toSrgbHex(fromSrgbHex(hex).value) === hex.toLowerCase()` holds for every 8-bit value.

`pnpm test` samples all grays, primaries, secondaries, borders, `#0001ff` and a deterministic 4096-color sample. The exhaustive 16,777,216-color sweep is separate: `pnpm test:colors --shard=s/32` (or `MORPHEUS_COLOR_SHARD=s/32`) runs 32 deterministic shards over `n = 0xrrggbb ∈ [s·524288, (s+1)·524288)`, checks a 5-minute per-shard budget, writes the complete `colors-report-s.json` report (no truncation), and fails on any divergence. The CI colors job groups all 32 shards into 2 `fail-fast: false` jobs of 16, each with `timeout-minutes: 10`, preserving every shard's `colors-report-s.json` artifact and summary row; `pnpm test` does not run the exhaustive sweep.

## Host stylesheet `toCssText`

`toCssText(sets, scope)` revalidates all four maps of `CssVariableSets` with the common T15 validator, then emits CSS only under the host container selector `scope.surface`; it never emits `:root` and rejects invalid selectors or values with `TypeError` before returning CSS. The output contains no selector that the host did not write.

The selector grammar validates syntax only: host-authored selectors such as `:not(&)` (or class selectors outside the container) can match elements beyond the intended surface and remain the host's responsibility; the host should anchor selectors to its container. `scope.surface` is a complex selector without `&` or a top-level comma: `[data-morpheus-org="acme"][data-morpheus-surface="public"]`, `main > section[data-morpheus-surface="public"]`, `:where(.site) .surface`, `:is(.a, .b)`, `:not(.x)` are valid. The grammar allows lower-case types, classes, IDs, `data-*`/`aria-*`/`role` attributes with double-quoted values and `:where`, `:is`, `:not`; commas only inside `:where`/`:is`; `>` and descendant combinators. A type selector is allowed only at the start of a compound. `&` can start a compound or follow a simple-selector prefix, except when `scope.surface` starts with a type selector (`main.surface`, `main > .site`), because substituting `&` there would glue the root type after a prefix and produce invalid or different CSS. Thus `&section` and `[data-x]main` always throw `TypeError`, and every prefix-`&` form (`.dark&`, `[data-theme="dark"]&`, `:where(.dark)&`, `:not(.light)&`, `main&`) throws when the surface starts with a type, while it keeps the 0.8.0 CSS when the surface root is a class, ID, attribute or pseudo-class. It refuses uppercase or reserved types (`html`, `body`, `head`, `style`, `script` in any case, including inside `:where`/`:is`/`:not`), `&` in `surface`, top-level commas, `+`, `~`, `*`, `::`, `:has`, other pseudo-classes, `{`, `}`, `;`, `@`, `/`, `<`, `\`, backticks, comments, `url(`, single or free quotes, attributes outside `data-*`/`aria-*`/`role` and attribute-value characters outside the allowed class. `</style>` and `<script` cannot cross. Use `:where(.dark) &`, not `:where(.dark &)`: `:where(.dark &)` wraps the entire rule including the surface root, zeroes its specificity and lets the light rule win; `:where(.dark) &` zeroes only the ancestor hook and keeps the host selector's specificity.

`scope.dark` is either a relative selector containing `&` exactly once (for example `:where(.dark) &` or `&[data-color-scheme="dark"]`) or a structured object with `selector` and/or `media`. `{}`, a selector without `&`, `media: false`, a string `media`, or any media other than exactly `{ prefersColorScheme: "dark" }` throws. Media-only dark (`{ media: { prefersColorScheme: "dark" } }`) applies the dark map directly under `@media (prefers-color-scheme: dark)` with `scope.surface` as root; selector and media together nest both, which is the recipe for a `system` theme (`{ selector: '[data-morpheus-theme="system"] &', media: { prefersColorScheme: "dark" } }`).

`scope.reducedMotion` is optional and defaults to `{ media: true }`. `media` accepts `true` or `{ prefersReducedMotion: "reduce" }`; `false`, strings and other shapes throw. `@media (prefers-reduced-motion: reduce)` is always emitted once as a floor and wraps the reduced maps. An optional simple relative `selector` (class, attribute or allowed pseudo-class; no type, `&`, ID, combinator, comma — including inside `:where`/`:is`/`:not` — braces, `@`, `<` or `\`) extends the floor for explicit hosts and is always emitted as `:is(<surface><selector>, <selector> <surface>)`, never bare, so a rule for one organization/surface cannot leak to another.

The T15 validator accepts exactly what `toCssVariables` 0.6.0 emits: every map contains all required `--morpheus-*` variables (the five colors, both fonts, radius, the five spacing steps and duration) and each reduced map has `--morpheus-duration: 0ms`; values use lowercase `#rrggbb` colors, finite non-negative `px` lengths and `ms` durations, range controls with optional negative sign and `ch`/`px` (`-2px` is accepted), and the exact font-list grammar. Missing required variables and non-zero duration in a reduced map throw `TypeError` before any CSS is emitted. `<font-list>` separates families with exactly comma plus one space; `<font-family>` is an unquoted lower-case generic from `serif`, `sans-serif`, `monospace`, `cursive`, `fantasy`, `system-ui`, `math`, `emoji`, `fangsong`, `ui-serif`, `ui-sans-serif`, `ui-monospace`, `ui-rounded` or a double-quoted name matching `^[\p{L}\p{N}][\p{L}\p{N} -]{0,63}$` in Unicode. Quoted names equal to a lower-case generic (`"serif"`, `"system-ui"`) are refused, while quoted capitalizations emitted by the adapter (`"Sans-Serif"`, `"Serif"`, `"SYSTEM-UI"`) are accepted. Fonts are never escaped. The round-trip test runs `toCssVariables` → validator → `toCssText`; `./core` and `./css` do not change their 0.6.0 behavior.

## Surface attributes

`surfaceAttributes(resolution)` returns a frozen object with `data-morpheus-pattern` for the active pattern and one `data-morpheus-control-<kebab>` for each **choice** control of that pattern. Range controls stay CSS custom properties, and identity is never emitted. A choice control named `pattern` produces `data-morpheus-control-pattern` next to `data-morpheus-pattern`, without collision. The adapter uses the same kebab conversion as `controlProperty`; two choice controls that collide (`fooBar` and `foo_bar`) or IDs that cannot form a distinct kebab name (`foo_`, `x-`, `foo__bar`) throw `TypeError` before emitting any attribute. The core still accepts such a manifest (only range control CSS names are validated there), so `resolveDesign` is unchanged and `surfaceAttributes` performs the refusal.

## Tailwind v4

`./tailwind/theme.css` is a build asset (copied to `dist/tailwind/theme.css`) and contains only `@theme inline` tokens in valid Tailwind v4 namespaces pointing to Morpheus variables: `--color-morpheus-background|text|brand|on-brand|focus`, `--font-morpheus-heading|body`, `--radius-morpheus` and `--spacing-morpheus-xs|s|m|l|xl`. It generates utilities such as `bg-morpheus-brand`, `text-morpheus-on-brand`, `font-morpheus-heading`, `rounded-morpheus` and `p-morpheus-m`. Duration is **not** a Tailwind v4 theme namespace, so `theme.css` declares no duration key; use the documented host utility:

```css
@utility duration-morpheus {
  transition-duration: var(--morpheus-duration);
}
```

or `duration-[var(--morpheus-duration)]` / `[transition-duration:var(--morpheus-duration)]`. Because it reads the variable, the reduced map (`--morpheus-duration: 0ms`) suppresses motion automatically. The theme does not redefine host utilities or host variables. For explicit non-media reduction, combine the utility with the Tailwind variants in host markup:

```html
<div class="transition-colors duration-morpheus motion-reduce:duration-[0ms] data-[morpheus-motion=reduced]:duration-[0ms]">
```


For a shadcn/ui bridge, map the host variables to the Morpheus variables on the surface and let Tailwind expose them; this test recipe is exercised by the rendering fixture with AA contrast for body and reason text and `axe` WCAG 2.2 in both themes and languages:

```css
@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-ring: var(--ring);
}
.morpheus-surface {
  --background: var(--morpheus-color-background);
  --foreground: var(--morpheus-color-text);
  --primary: var(--morpheus-color-brand);
  --primary-foreground: var(--morpheus-color-on-brand);
  --ring: var(--morpheus-color-focus);
}
```

`defineVariantClasses(manifest, classes)` requires a literal manifest written `as const satisfies DesignManifest`, so the variant types are derived at compile time: every section type and every variant from the manifest must have a string entry and unknown ones are rejected both in types and at runtime (`TypeError`). The exported `referenceManifest` keeps its `DesignManifest` type, so it remains assignable, usable as a default value and indexable by string; for a direct `defineVariantClasses(referenceManifestLiteral, { ... })`, 0.9.0 adds `referenceManifestLiteral`, the same frozen reference manifest typed as a literal (its pattern IDs, section types and variants stay literal) without changing `referenceManifest`. The returned frozen map works with `variantClass(classes, section)` using a `ResolvedSection`. Keep classes in host source files so Tailwind's scanner reads them without `@source` for `node_modules`.

## React

`<MorpheusSurface resolution={resolution} theme="light" | "dark" | "system" | "inherit" motion="full" | "reduced" | "system" as="div">` applies one variable map and the `surfaceAttributes` on its own element, removes stale variables and attributes on each change and on unmount, and never writes classes in the host tree, `localStorage` or global document state. `useMorpheus()` returns `{ resolution, theme, motion }` with the requested values (`system`/`inherit` stay as written); `useSectionVariant(sectionId)` returns the live `ResolvedSection`. Defaults are `theme="system"`, `motion="system"`, `as="div"`.

- `system` follows `matchMedia("(prefers-color-scheme: dark)")` with a change listener; `inherit` reads the `dark` class on an ancestor through a `MutationObserver` without writing the class or storage. Both are resolved synchronously before the layout write on client mount and hydration, so the first committed color map is correct (dark or light) and never a transient light map.
- Motion floor (React): the server HTML writes no inline variables, `style` attribute or full duration. In the browser, the layout commit (client mount and hydration) reads `matchMedia("(prefers-reduced-motion: reduce)")` and resolves the theme and ancestor before writing, and re-reads the media before paint on every subscription (including when it returns from a hidden Activity): it never writes a transient light map or a full duration before knowing the preference (when the media is unavailable it writes no inline duration and leaves the stylesheet in charge). When the media does not request reduction and `motion` allows it, it applies the full map/duration before paint so a React-only page without a stylesheet still has motion; when media requests reduction, or changes to request it, it applies `0ms` immediately. It observes changes in both directions and removes listeners on unmount. Use the explicit prop `motion="reduced"` for explicit non-media reduction in React, because the component's inline `--morpheus-duration` wins over the stylesheet's reduced selector/attribute. The media floor is enforced by the component in `matchMedia` and by the stylesheet `@media (prefers-reduced-motion: reduce)`. Without a stylesheet, the server HTML has no inline map and can paint before hydration, so a theme or motion flash before hydration cannot be prevented; the first layout commit after hydration applies variables and attributes before the browser paints the hydrated commit.
- No theme/motion selection in the editor changes the site's personal preference; the component has no storage side effects.
- Without `matchMedia` (SSR or a browser without the API), no media listener is observed: `theme="system"` falls back to `light`, `theme="inherit"` still follows an ancestor `.dark` class through its observer, `motion="full"`/`"system"` write no inline duration so the stylesheet remains the authority, and `motion="reduced"` still writes `0ms`.
- **Cleanup guarantee and limits:** layout cleanup never clears variables or attributes, so during updates and unmount children's layout effects see the previous/last non-empty values; unmount removal runs in a passive effect after children's layout cleanups. Limits: on initial mount children's layout effects run before the surface applies variables and see none on that commit; on an `as` change the new element's children see none on the swap commit while the old element is cleared and removed; in a React 19 `Activity`, going hidden runs the passive cleanup, so the variables and attributes of the hidden surface are removed and children's layout effects see none in the commit that shows it again, after which the surface applies them before the paint; in StrictMode development React re-runs effects and a child layout effect can observe the cleared values during the second invocation, after which the surface reapplies them (final state has variables and attributes, and unmount leaves the element empty).
- **Server Components:** `MorpheusSurface` uses hooks, so in a React Server Components environment import and render it from a Client Component marked with `"use client"` (you may still pass server-rendered children through it). The browser runtime does not run on the server; the server HTML contains no inline variables, `style` attribute or full duration.
- **React 18 SSR style recipe:** React 18 has no `Activity` and `renderToString`/`renderToStaticMarkup` do not run layout effects. Emit the host-scoped stylesheet with `toCssText(toCssVariables(resolution), scope)` or the Astro helper `surfaceStyleSheet`, and render `MorpheusSurface` with `theme="system"` or `theme="inherit"` so the stylesheet resolves the theme and the reduced-motion floor on the server's first paint before hydration; the component applies the inline map in its layout commit during hydration, before the browser paints the hydrated commit, and never writes a transient light map or full duration before resolving the preference. The surface element needs the `data-morpheus-org`/`data-morpheus-surface` attributes that match `scope.surface` (pass them as props). In React 18 plain text children inside `<style>` escape quotes to `&quot;`, so use `dangerouslySetInnerHTML` with the `nonce` attribute (the same works in React 19):

```tsx
import { toCssText, toCssVariables } from "@alfredo-petri/morpheus/css"
import { MorpheusSurface } from "@alfredo-petri/morpheus/react"

const scope = {
  surface: '[data-morpheus-org="example-org"][data-morpheus-surface="public"]',
  dark: { media: { prefersColorScheme: "dark" as const } },
  reducedMotion: { selector: '[data-morpheus-motion="reduced"]' },
}
const css = toCssText(toCssVariables(resolution), scope)
const page = (
  <div>
    <style nonce={nonce} dangerouslySetInnerHTML={{ __html: css }} />
    <MorpheusSurface
      resolution={resolution}
      theme="system"
      motion="system"
      data-morpheus-org="example-org"
      data-morpheus-surface="public"
    >…</MorpheusSurface>
  </div>
)
```

- **React example:** this executable example renders the server markup with React and checks the host stylesheet recipe:

```ts
import assert from "node:assert/strict"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { resolveDesign, type DesignConfig, type DesignManifest, type HostCapabilities } from "@alfredo-petri/morpheus/core"
import { toCssText, toCssVariables } from "@alfredo-petri/morpheus/css"
import { MorpheusSurface } from "@alfredo-petri/morpheus/react"

const manifest = {
  patterns: [{
    kind: "concrete",
    id: "editorial",
    version: "1.0.0",
    controls: {},
    constraints: [],
    sections: { hero: { variants: ["typographic"], default: "typographic" } },
  }],
} as const satisfies DesignManifest

const context = { organization: "example-org", surface: "public" } as const
const capabilities: HostCapabilities = {
  sections: [{ id: "intro", type: "hero" }],
  renderers: { hero: ["typographic"] },
  fonts: { editorial: { heading: ["Fraunces", "serif"], body: ["Inter", "sans-serif"] } },
}
const config: DesignConfig = {
  schemaVersion: 1,
  context,
  identity: { brand: { l: 0.55, c: 0.15, h: 220 }, contrast: "standard", fonts: "editorial", space: 4, radius: 6, motion: 200 },
  activePattern: "editorial",
  patterns: { editorial: "1.0.0" },
  preferences: { editorial: { controls: {} } },
}
const result = resolveDesign({ context, capabilities, manifest, config })
if (!result.ok) throw new Error("example configuration must resolve")
const resolution = result.value

const scope = {
  surface: '[data-morpheus-org="example-org"][data-morpheus-surface="public"]',
  dark: { media: { prefersColorScheme: "dark" as const } },
  reducedMotion: { selector: '[data-morpheus-motion="reduced"]' },
}
const css = toCssText(toCssVariables(resolution), scope)
assert.match(css, /@media \(prefers-reduced-motion: reduce\)/)

const markup = renderToStaticMarkup(createElement(MorpheusSurface, {
  resolution,
  theme: "system",
  motion: "full",
}, createElement("span", null, "content")))
assert.match(markup, />content</)
assert.doesNotMatch(markup, /style=|--morpheus-duration|200ms/)
console.log(`react example: server markup without inline styles and ${css.length}-character stylesheet`)
```

Balance is measured on the pinned Node 26.15.1 runtime with esbuild ESM minified and gzip -9, as in the CI workflow; check the report printed by `pnpm test:bundle`.

## Astro

`surfaceProps(resolution, options)` and `surfaceStyleSheet(resolution, scope)` are pure frontmatter helpers; the package bundles no Astro compiler. `surfaceProps` returns `{ style, ...data-morpheus-* }` for a surface. For concrete `theme: "light" | "dark"` it writes colors inline; for `theme: "system" | "inherit"` it leaves `--morpheus-color-*` to the stylesheet so `@media (prefers-color-scheme: dark)` or a `.dark` ancestor works without inline overrides. **It never writes a full duration inline** because it cannot know the system motion preference before paint: `motion: "full"` and `"system"` omit `--morpheus-duration`, `motion: "reduced"` writes `0ms`, and the stylesheet produced by `toCssText` (`surfaceStyleSheet`) supplies the full/reduced mapping with the `@media (prefers-reduced-motion: reduce)` floor. Invalid theme/motion/options throw `TypeError`. The `surfaceProps` attributes include `surfaceAttributes` (pattern and choice controls) and never identity.

Use both helpers together on the surface element and emit the stylesheet in `<style>`: the surface resolves colors before first paint, and the reduced-motion floor wins on the first paint with no JavaScript. Test the CSS media branch with unit assertions on `toCssText` (one `@media (prefers-reduced-motion: reduce)` block wrapping exactly the reduced map) and an explicit selector/attribute or `matchMedia` stub in the browser, not `emulateMedia`; the fixture exercises the selector/attribute and Tailwind `motion-reduce:`/`data-[morpheus-motion=reduced]:` recipe in Chromium.

## Example

```ts
import assert from "node:assert/strict"
import { fromSrgbHex, referenceManifest, resolveDesign, toSrgbHex, type DesignConfig, type DesignManifest, type HostCapabilities } from "@alfredo-petri/morpheus/core"
import { surfaceAttributes, toCssText, toCssVariables } from "@alfredo-petri/morpheus/css"
import { defineVariantClasses, variantClass } from "@alfredo-petri/morpheus/tailwind"
import { surfaceProps, surfaceStyleSheet } from "@alfredo-petri/morpheus/astro"

const manifest = {
  patterns: [{
    kind: "concrete",
    id: "editorial",
    version: "1.0.0",
    controls: {},
    constraints: [],
    sections: { hero: { variants: ["typographic", "showcase"], default: "typographic" } },
  }],
} as const satisfies DesignManifest

const context = { organization: "example-org", surface: "public" } as const
const capabilities: HostCapabilities = {
  sections: [{ id: "intro", type: "hero" }],
  renderers: { hero: ["typographic", "showcase"] },
  fonts: { editorial: { heading: ["Fraunces", "serif"], body: ["Inter", "sans-serif"] } },
}
const config: DesignConfig = {
  schemaVersion: 1,
  context,
  identity: { brand: { l: 0.55, c: 0.15, h: 220 }, contrast: "standard", fonts: "editorial", space: 4, radius: 6, motion: 200 },
  activePattern: "editorial",
  patterns: { editorial: "1.0.0" },
  preferences: { editorial: { controls: {} } },
}
const result = resolveDesign({ context, capabilities, manifest, config })
if (!result.ok) throw new Error("example configuration must resolve")
const resolution = result.value

const brand = fromSrgbHex("#06b6d4")
if (!brand.ok) throw new Error("valid hex must convert")
assert.deepEqual(brand.value, { l: 0.714837, c: 0.125737, h: 215.2209 })
assert.equal(toSrgbHex(brand.value), "#06b6d4")

const scope = {
  surface: '[data-morpheus-org="example-org"][data-morpheus-surface="public"]',
  dark: { media: { prefersColorScheme: "dark" as const } },
  reducedMotion: { selector: '[data-morpheus-motion="reduced"]' },
}
const sets = toCssVariables(resolution)
const css = toCssText(sets, scope)
assert.match(css, /@media \(prefers-reduced-motion: reduce\)/)
assert.deepEqual(surfaceAttributes(resolution), { "data-morpheus-pattern": "editorial" })

const props = surfaceProps(resolution, { theme: "system", motion: "full" })
assert.match(props.style, /--morpheus-radius: 6px;/)
assert.doesNotMatch(props.style, /--morpheus-duration/)
assert.equal(surfaceStyleSheet(resolution, scope), css)

const classes = defineVariantClasses(manifest, { hero: { typographic: "hero-typographic", showcase: "hero-showcase" } })
assert.equal(variantClass(classes, resolution.sections[0]!), "hero-typographic")
console.log(`rendering example: #0001ff -> ${toSrgbHex((fromSrgbHex("#0001ff") as { ok: true; value: { l: number; c: number; h: number } }).value)}`)
```

Save a projection only for display. Store the configuration with all profiles; never overwrite it with a resolution. The rendering fixture in `fixtures/rendering/` is an independent Astro + React + Tailwind v4 + shadcn-style consumer with its own lockfile; `pnpm test:bundle` and the Chromium CI job check the budget, imports, contrast and `axe` WCAG 2.2 in both themes and `en`/`pt-BR`.

## Accessibility checklist

- Keep one container per organization and surface; compose selectors with `toCssText` so no rule reaches another surface or `:root`.
- Use the host `lang` attribute and localized content in every page; run `axe` with `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22a` and `wcag22aa` in both themes and languages.
- Verify normal text and reason text contrast at 4.5:1 or more and focus indicators at 3:1; use the emitted brand/background/text/on-brand/focus tokens rather than adjusting colors automatically.
- Keep theme `system` and `inherit` resolution before first paint with `surfaceStyleSheet`/`surfaceProps`; do not write a full duration inline from Astro.
- Exercise reduced motion explicitly through the selector/attribute and `matchMedia` stub; the media floor must always win over `motion="full"`.
- Verify keyboard order, visible focus, labels and controls on the public page in the fixture or host integration; the core does not certify a page.
