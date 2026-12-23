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
