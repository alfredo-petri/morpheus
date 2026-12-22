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
