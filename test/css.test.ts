import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import type { DesignResolution, DesignResult } from "../src/core/index.ts"
import { referenceManifest, resolveDesign } from "../src/core/index.ts"
import type { CssVariables, StyleTarget } from "../src/css/index.ts"
import { applyCssVariables, surfaceAttributes, toCssVariables } from "../src/css/index.ts"
import { deepFreeze, input, profiles, withActive } from "./fixtures.ts"

function ok(result: DesignResult): DesignResolution {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

/** Minimal stand-in for a surface container's style declaration. */
class Surface implements StyleTarget {
  readonly properties = new Map<string, string>()
  setProperty(name: string, value: string) { this.properties.set(name, value) }
  removeProperty(name: string) { this.properties.delete(name) }
  snapshot() { return Object.fromEntries(this.properties) }
}

const VALUE = /^(#[0-9a-f]{6}|\d+(\.\d+)?(px|ms|ch)|("[\p{L}\p{N} -]+"|[a-z-]+)(, ("[\p{L}\p{N} -]+"|[a-z-]+))*)$/u

describe("variable maps", () => {
  const editorial = ok(resolveDesign(input(profiles)))

  it("returns maps per theme and motion with stable semantic names and typed values", () => {
    const sets = toCssVariables(editorial)
    expect(Object.keys(sets)).toEqual(["light", "dark"])
    const light = sets.light.full
    expect(light).toMatchObject({
      "--morpheus-color-background": editorial.tokens.color.light.background.$value.hex,
      "--morpheus-color-on-brand": editorial.tokens.color.light.onBrand.$value.hex,
      "--morpheus-font-heading": "\"Fraunces\", serif",
      "--morpheus-space-m": "16px",
      "--morpheus-radius": "6px",
      "--morpheus-duration": "200ms",
      "--morpheus-control-reading-width": "72ch",
    })
    expect(sets.dark.full["--morpheus-color-text"]).toBe(editorial.tokens.color.dark.text.$value.hex)
    expect(sets.light.reduced["--morpheus-duration"]).toBe("0ms")
    for (const theme of [sets.light, sets.dark]) {
      for (const map of [theme.full, theme.reduced]) {
        expect(Object.keys(map).sort()).toEqual(Object.keys(light).sort())
        for (const [name, value] of Object.entries(map)) {
          expect(name).toMatch(/^--morpheus-[a-z0-9]+(-[a-z0-9]+)*$/)
          expect(value).toMatch(VALUE)
        }
      }
    }
  })

  it("does not emit choice controls or the controls of other patterns", () => {
    const product = toCssVariables(ok(resolveDesign(input(withActive(profiles, "product")))))
    expect(Object.keys(product.light.full).filter(name => name.startsWith("--morpheus-control-"))).toEqual([])
  })

  it("emits only the five known color roles and ignores extra tokens.color fields", () => {
    const resolved = structuredClone(editorial) as unknown as {
      tokens: { color: { light: Record<string, unknown>; dark: Record<string, unknown> } }
    }
    for (const theme of [resolved.tokens.color.light, resolved.tokens.color.dark]) {
      theme.highlight = { $type: "color", $value: { colorSpace: "oklch", components: [0.7, 0.1, 40], alpha: 1, hex: "#b45309" } }
      theme.note = "host metadata"
    }
    const sets = toCssVariables(resolved as unknown as DesignResolution)
    for (const map of [sets.light.full, sets.light.reduced, sets.dark.full, sets.dark.reduced]) {
      expect(Object.keys(map).filter(name => name.startsWith("--morpheus-color-")).sort()).toEqual([
        "--morpheus-color-background", "--morpheus-color-brand", "--morpheus-color-focus",
        "--morpheus-color-on-brand", "--morpheus-color-text",
      ])
    }
  })

  it("emits a negative range control the manifest allows", () => {
    const manifest = deepFreeze({
      patterns: referenceManifest.patterns.map(pattern => pattern.id !== "editorial" ? pattern : {
        ...pattern,
        controls: { ...pattern.controls, offset: { kind: "range" as const, min: -8, max: 8, step: 1, unit: "px" as const, default: -2 } },
      }),
    })
    const resolution = ok(resolveDesign(input(profiles, { manifest })))
    expect(toCssVariables(resolution).light.full["--morpheus-control-offset"]).toBe("-2px")
  })


  it("reads only own variables, controls and spacing steps", () => {
    const source = structuredClone(editorial) as unknown as {
      tokens: { space: Record<string, unknown> }
      controls: Record<string, unknown>
    }
    const inheritedSpace = Object.create({ inherited: { $value: { value: 77, unit: "px" } } }) as Record<string, unknown>
    Object.assign(inheritedSpace, source.tokens.space)
    source.tokens.space = inheritedSpace
    const inheritedControls = Object.create({
      inheritedRule: { kind: "range", value: 9, unit: "px" },
      inheritedChoice: { kind: "choice", value: "x" },
    }) as Record<string, unknown>
    Object.assign(inheritedControls, source.controls)
    source.controls = inheritedControls
    const resolution = source as unknown as DesignResolution
    const sets = toCssVariables(resolution)
    const names = Object.keys(sets.light.full)
    expect(names).not.toContain("--morpheus-space-inherited")
    expect(names).not.toContain("--morpheus-control-inherited-rule")
    expect(sets.light.full["--morpheus-space-m"]).toBe("16px")

    const attributes = surfaceAttributes(resolution)
    expect(attributes).not.toHaveProperty("data-morpheus-control-inherited-rule")
    expect(attributes).not.toHaveProperty("data-morpheus-control-inherited-choice")
  })

  it("removes stale variables even when the next map inherits that name", () => {
    const target = new Surface()
    const stale = { "--morpheus-radius": "6px" } as CssVariables
    target.setProperty("--morpheus-radius", "6px")
    const next = Object.create({ "--morpheus-radius": "12px" }) as CssVariables
    applyCssVariables(target, next, stale)
    expect(target.properties.has("--morpheus-radius")).toBe(false)
    expect(target.snapshot()).toEqual({})
    expect(() => applyCssVariables(new Surface(), Object.assign(Object.create({ "--morpheus-ok": "1px" }), {}), {})).not.toThrow()
  })

  it("does not let inherited attribute names collide with choice attribute names", () => {
    const key = "data-morpheus-control-motion"
    Object.defineProperty(Object.prototype, key, { value: "leak", enumerable: false, writable: true, configurable: true })
    try {
      const attributes = surfaceAttributes(editorial)
      expect(attributes["data-morpheus-control-motion"]).toBe("subtle")
      expect(attributes["data-morpheus-pattern"]).toBe("editorial")
    } finally {
      delete (Object.prototype as unknown as Record<string, unknown>)[key]
    }
  })

  it("rejects the former prefix so no alias survives the rename", () => {
    const target = new Surface()
    const name = `--${["mor", "phic"].join("")}-duration`
    expect(() => applyCssVariables(target, { [name]: "0ms" } as unknown as CssVariables)).toThrow(/--morpheus-/)
  })

  it("accepts only a valid resolution", () => {
    const failed = resolveDesign(input({ ...profiles, schemaVersion: 2 }))
    expect(() => toCssVariables(failed as unknown as DesignResolution)).toThrow(TypeError)
    const injected = structuredClone(editorial) as { tokens: { color: { light: { brand: { $value: { hex: string } } } } } }
    injected.tokens.color.light.brand.$value.hex = "red; background: url(x)"
    expect(() => toCssVariables(injected as unknown as DesignResolution)).toThrow(TypeError)
    const faded = structuredClone(editorial) as { tokens: { color: { dark: { text: { $value: { hex: string } } } } } }
    faded.tokens.color.dark.text.$value.hex = "#333333"
    expect(() => toCssVariables(faded as unknown as DesignResolution)).toThrow(/contrast/)
  })
})

describe("surfaces", () => {
  it("switches theme, motion and pattern on one surface while the other stays intact", () => {
    const globals = Object.keys(globalThis).sort()
    const acme = deepFreeze(ok(resolveDesign(input(profiles))))
    const globexConfig = { ...profiles, context: { organization: "globex", surface: "admin" as const } }
    const globex = ok(resolveDesign(input(globexConfig, { context: globexConfig.context })))
    const first = new Surface()
    const second = new Surface()

    let current: CssVariables = toCssVariables(acme).light.full
    applyCssVariables(first, current)
    applyCssVariables(second, toCssVariables(globex).dark.full)
    const untouched = second.snapshot()

    for (const next of [toCssVariables(acme).dark.full, toCssVariables(acme).dark.reduced]) {
      applyCssVariables(first, next, current)
      current = next
      expect(first.snapshot()).toEqual(next)
      expect(second.snapshot()).toEqual(untouched)
    }
    expect(first.properties.get("--morpheus-duration")).toBe("0ms")

    const product = toCssVariables(ok(resolveDesign(input(withActive(profiles, "product"))))).dark.reduced
    applyCssVariables(first, product, current)
    expect(first.snapshot()).toEqual(product)
    expect(first.properties.has("--morpheus-control-reading-width")).toBe(false)
    expect(second.snapshot()).toEqual(untouched)
    expect(Object.keys(globalThis).sort()).toEqual(globals)
  })
})

describe("import graph", () => {
  const sources = (folder: string) => readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter(file => file.endsWith(".ts"))
    .map(file => readFileSync(join(folder, file), "utf8"))

  it("keeps the core and the adapter free of the MCP SDK, file system and frameworks", () => {
    const specifiers = ["src/core", "src/css"].flatMap(sources)
      .flatMap(text => [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map(match => match[1]))
    expect(specifiers.length).toBeGreaterThan(0)
    for (const specifier of specifiers) expect(specifier).toMatch(/^(\.\.?\/|zod$)/)
  })
})
