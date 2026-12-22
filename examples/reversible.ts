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
