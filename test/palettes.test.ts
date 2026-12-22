import { describe, expect, it } from "vitest"
import type { ColorToken, DesignResolution, DesignResult, OklchColor } from "../src/core/index.ts"
import { resolveDesign, toSrgbHex } from "../src/core/index.ts"
import { input, profiles } from "./fixtures.ts"

function ok(result: DesignResult): DesignResolution {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

/** Independent sRGB → OKLCH (Ottosson's inverse matrices), used only to check the core. */
function hexToOklch(hex: string): OklchColor {
  const [r, g, b] = [1, 3, 5].map(index => {
    const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    c: Math.hypot(a, bb),
    h: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360,
  }
}

const hueDistance = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)

describe("sRGB output", () => {
  // CSS Color 4 named colors and their published OKLCH coordinates.
  it.each([
    [{ l: 0.627955, c: 0.257683, h: 29.2339 }, "#ff0000"],
    [{ l: 0.519752, c: 0.176858, h: 142.4953 }, "#008000"],
    [{ l: 0.452014, c: 0.313214, h: 264.052 }, "#0000ff"],
    [{ l: 1, c: 0, h: 0 }, "#ffffff"],
    [{ l: 0, c: 0, h: 0 }, "#000000"],
  ])("converts reference vector %o to %s", (color, hex) => {
    expect(toSrgbHex(color)).toBe(hex)
  })

  it("reduces chroma of an out-of-gamut color keeping lightness and hue", () => {
    const requested = { l: 0.7, c: 0.4, h: 145 }
    const hex = toSrgbHex(requested)
    const rendered = hexToOklch(hex)
    expect(rendered.l).toBeCloseTo(0.7, 2)
    expect(hueDistance(rendered.h, 145)).toBeLessThan(1.5)
    expect(rendered.c).toBeLessThan(0.4)
    expect(hex.slice(1).match(/../g)?.some((channel: string) => channel === "00" || channel === "ff")).toBe(true)
  })
})

describe("palettes", () => {
  const isDtcgColor = (token: ColorToken) => {
    const { $value } = token
    expect(token.$type).toBe("color")
    expect(Object.keys($value).sort()).toEqual(["alpha", "colorSpace", "components", "hex"])
    expect($value.colorSpace).toBe("oklch")
    expect($value.alpha).toBe(1)
    expect($value.hex).toMatch(/^#[0-9a-f]{6}$/)
    const [l, c, h] = $value.components
    expect(l).toBeGreaterThanOrEqual(0)
    expect(l).toBeLessThanOrEqual(1)
    expect(c).toBeGreaterThanOrEqual(0)
    expect(h).toBeGreaterThanOrEqual(0)
    expect(h).toBeLessThan(360)
    expect(toSrgbHex({ l, c, h })).toBe($value.hex)
  }

  it("derives deterministic light and dark palettes typed as DTCG 2025.10", () => {
    const { tokens } = ok(resolveDesign(input(profiles)))
    expect(ok(resolveDesign(input(profiles))).tokens).toEqual(tokens)
    for (const theme of ["light", "dark"] as const) Object.values(tokens.color[theme]).forEach(isDtcgColor)
    const lightness = (hex: string) => hexToOklch(hex).l
    expect(lightness(tokens.color.light.background.$value.hex)).toBeGreaterThan(0.9)
    expect(lightness(tokens.color.dark.background.$value.hex)).toBeLessThan(0.3)
    expect(lightness(tokens.color.light.text.$value.hex)).toBeLessThan(lightness(tokens.color.dark.text.$value.hex))
    expect(tokens.space.m).toEqual({ $type: "dimension", $value: { value: 16, unit: "px" } })
    expect(tokens.radius).toEqual({ $type: "dimension", $value: { value: 6, unit: "px" } })
    expect(tokens.duration).toEqual({ $type: "duration", $value: { value: 200, unit: "ms" } })
    expect(tokens.font.heading).toEqual({ $type: "fontFamily", $value: ["Fraunces", "serif"] })
  })

  it("keeps the source brand when its rendering is gamut-mapped", () => {
    const brand = { l: 0.6, c: 0.3, h: 150 }
    const config = { ...profiles, identity: { ...profiles.identity, brand } }
    const resolution = ok(resolveDesign(input(config)))
    const token = resolution.tokens.color.light.brand
    expect(resolution.identity.brand).toEqual(brand)
    expect(token.$extensions).toEqual({ "io.github.alfredo-petri.morpheus": { source: brand } })
    expect(token.$value.components[0]).toBe(0.6)
    expect(token.$value.components[1]).toBeLessThan(0.3)
    expect(hueDistance(hexToOklch(token.$value.hex).h, 150)).toBeLessThan(1.5)
  })

  it("pushes text further from the background with high contrast", () => {
    const standard = ok(resolveDesign(input(profiles))).tokens.color
    const high = ok(resolveDesign(input({ ...profiles, identity: { ...profiles.identity, contrast: "high" } }))).tokens.color
    const l = (token: ColorToken) => hexToOklch(token.$value.hex).l
    expect(l(high.light.text)).toBeLessThan(l(standard.light.text))
    expect(l(high.dark.text)).toBeGreaterThan(l(standard.dark.text))
  })

  it.each([
    ["lightness above 1", { l: 1.2, c: 0.1, h: 10 }, "l"],
    ["negative chroma", { l: 0.5, c: -0.1, h: 10 }, "c"],
    ["hue of 360", { l: 0.5, c: 0.1, h: 360 }, "h"],
    ["infinite lightness", { l: Number.POSITIVE_INFINITY, c: 0.1, h: 10 }, "l"],
  ])("refuses %s", (_name, brand, component) => {
    const result = resolveDesign(input({ ...profiles, identity: { ...profiles.identity, brand } }))
    expect(!result.ok && result.errors).toContainEqual(
      expect.objectContaining({ code: "schema.invalid", path: ["identity", "brand", component] }),
    )
  })
})
