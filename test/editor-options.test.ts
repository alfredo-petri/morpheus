import { describe, expect, it } from "vitest"
import { referenceManifest, resolveDesign } from "../src/core/index.ts"
import type { DesignConfig, DesignManifest, HostCapabilities } from "../src/core/index.ts"
import { designOptions } from "../src/editor/index.ts"
import { capabilities, context, deepFreeze, identity, profiles } from "./fixtures.ts"

const productBase: DesignConfig = deepFreeze({
  schemaVersion: 1,
  context,
  identity,
  activePattern: "product",
  patterns: { editorial: "1.0.0", product: "1.0.0" },
  preferences: { product: { controls: { density: "compact", previewEffects: "off" } } },
})

describe("C8: applicable options with reasons", () => {
  it("projects choice controls with constraint reasons and range controls without values", () => {
    const narrow: HostCapabilities = { ...capabilities, renderers: { ...capabilities.renderers, projects: ["list", "grid"] } }
    const result = designOptions({ context, capabilities: narrow, manifest: referenceManifest, config: productBase })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.controls.density).toMatchObject({ kind: "choice", effective: "compact", stored: "compact" })
    const density = result.value.controls.density
    if (density?.kind === "choice") {
      expect(density.values).toEqual([
        { value: "comfortable", allowed: true },
        { value: "compact", allowed: true },
      ])
    }
    const effects = result.value.controls.previewEffects
    expect(effects).toMatchObject({ kind: "choice", effective: "off", stored: "off" })
    if (effects?.kind === "choice") {
      expect(effects.values).toContainEqual({
        value: "on",
        allowed: false,
        code: "constraint.violated",
        reason: { control: "density", equals: "compact", allowed: ["off"] },
      })
      expect(effects.values).toContainEqual({ value: "off", allowed: true })
    }
    expect(result.value.sections.work).toMatchObject({ type: "projects", effective: "grid" })
    expect(result.value.sections.notes).toMatchObject({ type: "articles", effective: "cards" })
    expect(result.value.sections.work?.values).toContainEqual(
      { variant: "bento", allowed: false, code: "variant.unsupported", reason: { type: "projects", offered: ["list", "grid"] } },
    )
    expect(result.value.contrast).toHaveLength(8)
    expect(result.value.contrast[0]).toMatchObject({ theme: "light", pair: expect.any(String), ratio: expect.any(Number) })
    expect(result.value.fonts).toEqual([{ id: "serif-sans", available: true }])
  })

  it("flags variants the renderer does not draw without hiding them", () => {
    const narrow: HostCapabilities = { ...capabilities, renderers: { ...capabilities.renderers, projects: ["grid", "list"] } }
    const result = designOptions({ context, capabilities: narrow, manifest: referenceManifest, config: productBase })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.sections.work?.values).toEqual([
      { variant: "grid", allowed: true },
      { variant: "bento", allowed: false, code: "variant.unsupported", reason: { type: "projects", offered: ["grid", "list"] } },
    ])
  })

  it("keeps suspended preferences visible with their stored values", () => {
    const config: DesignConfig = deepFreeze({
      ...productBase,
      preferences: {
        product: { controls: { density: "compact", previewEffects: "off" } },
        editorial: { controls: { readingWidth: 72 } },
      },
    })
    const result = designOptions({ context, capabilities, manifest: referenceManifest, config })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.suspended).toEqual([
      { pattern: "editorial", controls: { readingWidth: 72 } },
    ])
  })

  it("evaluates Hybrid section options per (pattern, variant) pair", () => {
    const hybridConfig: DesignConfig = deepFreeze({
      ...productBase,
      activePattern: "hybrid",
      patterns: { editorial: "1.0.0", product: "1.0.0", hybrid: "1.0.0" },
      preferences: {
        hybrid: { sections: { work: { pattern: "product", variant: "grid" } } },
        editorial: { controls: { readingWidth: 70 } },
      },
    })
    const result = designOptions({ context, capabilities, manifest: referenceManifest, config: hybridConfig })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.sections.work).toMatchObject({ effective: "grid", pattern: "product" })
    expect(result.value.sections.work?.values).toEqual([
      { pattern: "editorial", variant: "list", allowed: true },
      { pattern: "product", variant: "grid", allowed: true },
      { pattern: "product", variant: "bento", allowed: true },
    ])
    const narrow: HostCapabilities = { ...capabilities, renderers: { ...capabilities.renderers, projects: ["grid", "list"] } }
    const blocked = designOptions({ context, capabilities: narrow, manifest: referenceManifest, config: hybridConfig })
    expect(blocked.ok).toBe(true)
    if (!blocked.ok) return
    expect(blocked.value.sections.work?.values).toEqual([
      { pattern: "editorial", variant: "list", allowed: true },
      { pattern: "product", variant: "grid", allowed: true },
      { pattern: "product", variant: "bento", allowed: false, code: "variant.unsupported", reason: { type: "projects", offered: ["grid", "list"] } },
    ])
    expect(blocked.value.suspended).toEqual([
      { pattern: "editorial", controls: { readingWidth: 70 } },
    ])
  })

  it("tags suspended section preferences with the section type", () => {
    const result = designOptions({ context, capabilities, manifest: referenceManifest, config: profiles })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.suspended).toEqual([
      { pattern: "product", sections: { work: { type: "projects", variant: "bento" } } },
    ])
  })

  it("bounds a huge range without enumerating values and rejects an invalid stored config", () => {
    const manifest: DesignManifest = deepFreeze({
      patterns: [{
        kind: "concrete",
        id: "range-pattern",
        version: "1.0.0",
        controls: { width: { kind: "range", min: 0, max: 1_000_000_000, step: 1, unit: "px", default: 10 } },
        constraints: [],
        sections: { hero: { variants: ["only"], default: "only" } },
      }],
    })
    const host: HostCapabilities = {
      sections: [{ id: "intro", type: "hero" }],
      renderers: { hero: ["only"] },
      fonts: { "serif-sans": capabilities.fonts["serif-sans"]! },
    }
    const config: DesignConfig = deepFreeze({
      schemaVersion: 1,
      context,
      identity,
      activePattern: "range-pattern",
      patterns: { "range-pattern": "1.0.0" },
      preferences: {},
    })
    const result = designOptions({ context, capabilities: host, manifest, config })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.controls.width).toEqual({
      kind: "range", effective: 10, min: 0, max: 1_000_000_000, step: 1, unit: "px",
    })
    expect("values" in (result.value.controls.width ?? {})).toBe(false)
    expect(JSON.stringify(result.value).length).toBeLessThan(2000)

    const invalid = designOptions({ context, capabilities, manifest: referenceManifest, config: { ...profiles, schemaVersion: 2 } })
    expect(invalid.ok).toBe(false)
    if (!invalid.ok) expect(invalid.error.errors[0]?.code).toBe("schema.unsupported-version")
  })

  it("matches what resolveDesign accepts and refuses for offered values", () => {
    const result = designOptions({ context, capabilities, manifest: referenceManifest, config: productBase })
    if (!result.ok) throw new Error("fixture must project")
    for (const value of result.value.controls.density && result.value.controls.density.kind === "choice" ? result.value.controls.density.values : []) {
      const config: DesignConfig = deepFreeze({
        ...productBase,
        preferences: { product: { controls: { density: String(value.value), previewEffects: "off" } } },
      })
      const resolved = resolveDesign({ context, capabilities, manifest: referenceManifest, config })
      expect(resolved.ok, JSON.stringify(value)).toBe(value.allowed)
    }
  })
})
