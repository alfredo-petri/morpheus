import { describe, expect, it } from "vitest"
import type { DesignError, DesignInput, DesignManifest, PatternDefinition } from "../src/core/index.ts"
import { referenceManifest, resolveDesign } from "../src/core/index.ts"
import { capabilities, deepFreeze, input, profiles } from "./fixtures.ts"

function errors(value: DesignInput): readonly DesignError[] {
  const before = structuredClone(value)
  const result = resolveDesign(value)
  expect(value).toEqual(before)
  if (result.ok) throw new Error("Expected failure")
  expect(Object.keys(result)).toEqual(["ok", "errors"])
  return result.errors
}

const error = (code: string, path: readonly (string | number)[]) =>
  expect.objectContaining({ code, path, reason: expect.any(Object) })

const manifestWith = (change: (pattern: PatternDefinition) => PatternDefinition): DesignManifest =>
  deepFreeze({ patterns: referenceManifest.patterns.map(change) })

describe("suspended versus requested", () => {
  it("keeps bento suspended in Editorial but refuses bento requested by the Editorial profile", () => {
    const resolved = resolveDesign(input(profiles))
    expect(resolved.ok && resolved.value.suspended).toContainEqual({ pattern: "product", kind: "section", id: "work" })
    const requested = { ...profiles, preferences: { editorial: { sections: { work: { variant: "bento" } } } } }
    expect(errors(input(requested))).toEqual([
      { code: "variant.not-allowed", path: ["preferences", "editorial", "sections", "work", "variant"], reason: { pattern: "editorial", type: "projects", allowed: ["list"] } },
    ])
  })
})

describe("inconsistent manifest", () => {
  it("rejects a default outside its values, unknown targets, duplicates and empty domains", () => {
    const manifest = manifestWith(pattern => {
      if (pattern.kind !== "concrete") return pattern
      if (pattern.id === "editorial") {
        return { ...pattern, controls: { ...pattern.controls, motion: { kind: "choice", values: ["subtle"], default: "fast" } } }
      }
      return {
        ...pattern,
        constraints: [{ control: "density", equals: "compact", target: "missing", allowed: ["off"] }],
        sections: { ...pattern.sections, projects: { variants: [], default: "grid" } },
      }
    })
    const found = errors(input(profiles, { manifest }))
    expect(found).toContainEqual(error("manifest.invalid", ["manifest", "patterns", 0, "controls", "motion", "default"]))
    expect(found).toContainEqual(error("manifest.invalid", ["manifest", "patterns", 1, "constraints", 0, "target"]))
    expect(found).toContainEqual(error("manifest.invalid", ["manifest", "patterns", 1, "sections", "projects", "variants"]))
  })

  it("rejects duplicate pattern IDs and hybrid sources that are not concrete patterns", () => {
    const [editorial, , hybrid] = referenceManifest.patterns
    const manifest = deepFreeze({
      patterns: [editorial!, editorial!, { ...hybrid!, sources: ["editorial", "hybrid"] } as PatternDefinition],
    })
    const found = errors(input(profiles, { manifest }))
    expect(found).toContainEqual(error("manifest.invalid", ["manifest", "patterns", 1, "id"]))
    expect(found).toContainEqual(error("hybrid.cycle", ["manifest", "patterns", 2, "sources", 1]))
  })
})

describe("incompatible controls and identity", () => {
  it("refuses unknown controls, out-of-domain values and violated constraints in any profile", () => {
    const config = {
      ...profiles,
      preferences: {
        editorial: { controls: { readingWidth: 90, typo: 1 } },
        product: { controls: { density: "compact", previewEffects: "on" } },
      },
    }
    const found = errors(input(config))
    expect(found).toContainEqual(error("control.invalid", ["preferences", "editorial", "controls", "readingWidth"]))
    expect(found).toContainEqual(error("control.unknown", ["preferences", "editorial", "controls", "typo"]))
    expect(found).toContainEqual(error("constraint.violated", ["preferences", "product", "controls", "previewEffects"]))
  })

  it("rejects non-integer steps and wrong value types", () => {
    const config = { ...profiles, preferences: { editorial: { controls: { readingWidth: 70.5, motion: 1 } } } }
    const found = errors(input(config))
    expect(found).toContainEqual(error("control.invalid", ["preferences", "editorial", "controls", "readingWidth"]))
    expect(found).toContainEqual(error("control.invalid", ["preferences", "editorial", "controls", "motion"]))
  })

  it("reports an identity the active pattern does not accept", () => {
    const config = { ...profiles, identity: { ...profiles.identity, radius: 24 } }
    expect(errors(input(config))).toContainEqual(error("identity.incompatible", ["identity", "radius"]))
    const product = resolveDesign(input({ ...config, activePattern: "product" }))
    expect(product.ok).toBe(true)
  })

  it("refuses a font pair the host has not registered", () => {
    const config = { ...profiles, identity: { ...profiles.identity, fonts: "mono" } }
    expect(errors(input(config))).toEqual([
      { code: "font.unavailable", path: ["identity", "fonts"], reason: { available: ["serif-sans"] } },
    ])
  })
})

describe("unknown references", () => {
  it("refuses unknown patterns, sections and variants the renderer does not offer", () => {
    const config = {
      ...profiles,
      activePattern: "brutalist",
      patterns: { ...profiles.patterns, brutalist: "1.0.0" },
      preferences: { product: { sections: { footer: { variant: "grid" } } } },
    }
    const found = errors(input(config))
    expect(found).toContainEqual(error("pattern.unknown", ["activePattern"]))
    expect(found).toContainEqual(error("pattern.unknown", ["patterns", "brutalist"]))
    expect(found).toContainEqual(error("section.unknown", ["preferences", "product", "sections", "footer"]))
    const narrow = deepFreeze({ ...capabilities, renderers: { ...capabilities.renderers, projects: ["list", "grid"] } })
    expect(errors(input(profiles, { capabilities: narrow }))).toContainEqual(
      error("variant.unsupported", ["preferences", "product", "sections", "work", "variant"]),
    )
  })

  it("refuses an active default the renderer cannot draw unless the profile chooses another variant", () => {
    const narrow = deepFreeze({ ...capabilities, renderers: { ...capabilities.renderers, articles: ["list"] } })
    const product = { ...profiles, activePattern: "product" }
    expect(errors(input(product, { capabilities: narrow }))).toEqual([{
      code: "variant.unsupported",
      path: ["preferences", "product", "sections", "notes"],
      reason: { type: "articles", offered: ["list"], default: "cards" },
    }])
    const chosen = { ...product, preferences: { product: { sections: { notes: { variant: "list" } } } } }
    expect(resolveDesign(input(chosen, { capabilities: narrow })).ok).toBe(true)
    expect(resolveDesign(input(profiles, { capabilities: narrow })).ok).toBe(true)
  })

  it("refuses a pattern field in a concrete profile", () => {
    const config = { ...profiles, preferences: { product: { sections: { work: { variant: "bento", pattern: "product" } } } } }
    expect(errors(input(config))).toContainEqual(
      error("schema.invalid", ["preferences", "product", "sections", "work", "pattern"]),
    )
  })
})

describe("schema boundary", () => {
  it.each([
    ["extra key", { ...profiles, css: "body{}" }, [], "unrecognized_keys"],
    ["non-finite chroma", { ...profiles, identity: { ...profiles.identity, brand: { l: 0.5, c: Number.NaN, h: 1 } } }, ["identity", "brand", "c"], "invalid_type"],
    ["unknown surface", { ...profiles, context: { ...profiles.context, surface: "private" } }, ["context", "surface"], "invalid_value"],
    ["script as variant", { ...profiles, preferences: { product: { sections: { work: { variant: "<script>" } } } } }, ["preferences", "product", "sections", "work", "variant"], "invalid_format"],
  ])("rejects %s without echoing input", (_name, config, path, issue) => {
    const found = errors(input(config))
    expect(found).toContainEqual({ code: "schema.invalid", path, reason: { issue } })
    expect(JSON.stringify(found)).not.toContain("script")
    expect(JSON.stringify(found)).not.toContain("body{}")
  })

  it("rejects non-object input and an unsupported schema version", () => {
    expect(errors(input(null))).toContainEqual(expect.objectContaining({ code: "schema.invalid", path: [] }))
    expect(errors(input({ ...profiles, schemaVersion: 2 }))).toEqual([
      { code: "schema.unsupported-version", path: ["schemaVersion"], reason: { supported: [1] } },
    ])
  })
})

describe("inherited property names as IDs (PRA-R1)", () => {
  const safely = (value: DesignInput) => {
    let result: ReturnType<typeof resolveDesign> | undefined
    expect(() => { result = resolveDesign(value) }).not.toThrow()
    if (!result || result.ok) throw new Error("Expected failure")
    return result.errors
  }

  it.each(["constructor", "toString", "hasOwnProperty"])("refuses font pair %s as unavailable", fonts => {
    expect(safely(input({ ...profiles, identity: { ...profiles.identity, fonts } }))).toEqual([
      { code: "font.unavailable", path: ["identity", "fonts"], reason: { available: ["serif-sans"] } },
    ])
  })

  it.each(["constructor", "toString"])("refuses control %s as unknown in active and stored profiles", id => {
    const config = { ...profiles, preferences: { editorial: { controls: { [id]: 1 } }, product: { controls: { [id]: "on" } } } }
    const found = safely(input(config))
    expect(found).toContainEqual(error("control.unknown", ["preferences", "editorial", "controls", id]))
    expect(found).toContainEqual(error("control.unknown", ["preferences", "product", "controls", id]))
  })

  it.each(["constructor", "toString"])("refuses section type %s without a renderer or pattern section", type => {
    const odd = deepFreeze({ ...capabilities, sections: [...capabilities.sections, { id: "extra", type }] })
    expect(safely(input(profiles, { capabilities: odd }))).toContainEqual(
      error("capabilities.invalid", ["capabilities", "renderers", type]),
    )
    const drawn = deepFreeze({ ...odd, renderers: { ...capabilities.renderers, [type]: ["list"] } })
    expect(safely(input(profiles, { capabilities: drawn }))).toContainEqual(
      error("section.unknown", ["capabilities", "sections", 3, "type"]),
    )
  })

  it.each(["constructor", "toString"])("checks the default of section %s with no stored choice", id => {
    const odd = deepFreeze({
      ...capabilities,
      sections: [{ id, type: "articles" }],
      renderers: { ...capabilities.renderers, articles: ["list"] },
    })
    expect(safely(input({ ...profiles, activePattern: "product", preferences: {} }, { capabilities: odd }))).toEqual([{
      code: "variant.unsupported",
      path: ["preferences", "product", "sections", id],
      reason: { type: "articles", offered: ["list"], default: "cards" },
    }])
  })

  it("requires a version entry even for a pattern named like an inherited property", () => {
    const manifest = deepFreeze({
      patterns: referenceManifest.patterns.map(pattern => pattern.id === "product" ? { ...pattern, id: "constructor" } : pattern)
        .filter(pattern => pattern.kind === "concrete"),
    })
    const config = {
      ...profiles,
      patterns: { editorial: "1.0.0" },
      preferences: { constructor: { controls: { density: "compact", previewEffects: "off" } } },
    }
    expect(safely(input(config, { manifest }))).toEqual([
      { code: "pattern.version-mismatch", path: ["patterns", "constructor"], reason: { expected: "1.0.0", issue: "missing" } },
    ])
  })
})

describe("review notes (PRA-R1)", () => {
  it("treats a non-numeric schema version as a schema error", () => {
    const found = errors(input({ ...profiles, schemaVersion: "abc" }))
    expect(found).toContainEqual(expect.objectContaining({ code: "schema.invalid", path: ["schemaVersion"] }))
    expect(found.map(item => item.code)).not.toContain("schema.unsupported-version")
  })

  it("rejects range control IDs that cannot become a CSS custom property name", () => {
    const manifest = manifestWith(pattern => pattern.id !== "editorial" ? pattern : {
      ...pattern,
      controls: { ...pattern.controls, reading__width: { kind: "range", min: 1, max: 2, step: 1, unit: "px", default: 1 }, gap_: { kind: "range", min: 1, max: 2, step: 1, unit: "px", default: 1 } },
    })
    const found = errors(input(profiles, { manifest }))
    expect(found).toContainEqual(error("manifest.invalid", ["manifest", "patterns", 0, "controls", "reading__width"]))
    expect(found).toContainEqual(error("manifest.invalid", ["manifest", "patterns", 0, "controls", "gap_"]))
  })
})
