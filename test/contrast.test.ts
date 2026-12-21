import { describe, expect, it } from "vitest"
import type { DesignResolution, DesignResult } from "../src/core/index.ts"
import { contrastRatio, meetsContrast, resolveDesign } from "../src/core/index.ts"
import { input, profiles } from "./fixtures.ts"

function ok(result: DesignResult): DesignResolution {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

/** Independent WCAG 2.2 relative luminance of an 8-bit sRGB hex color. */
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(index => {
    const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function ratio(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

describe("numeric comparison", () => {
  it("passes at equality and fails just below each threshold", () => {
    for (const minimum of [4.5, 3] as const) {
      expect(meetsContrast(minimum, minimum)).toBe(true)
      expect(meetsContrast(minimum - 1e-9, minimum)).toBe(false)
    }
  })

  it.each([
    ["#767676", 4.5, true],
    ["#777777", 4.5, false],
    ["#949494", 3, true],
    ["#959595", 3, false],
  ] as const)("measures %s on white against %s without rounding", (gray, minimum, passes) => {
    const measured = contrastRatio(gray, "#ffffff")
    expect(measured).toBeCloseTo(ratio(gray, "#ffffff"), 12)
    expect(contrastRatio("#ffffff", gray)).toBe(measured)
    expect(meetsContrast(measured, minimum)).toBe(passes)
    if (!passes) expect(Math.round(measured * 10) / 10).toBe(minimum)
  })

  it("spans 1 to 21", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBe(21)
    expect(contrastRatio("#123456", "#123456")).toBe(1)
  })
})

describe("emitted palettes", () => {
  it("reports every required pair in both themes, recomputed from the emitted colors", () => {
    const { tokens, contrast } = ok(resolveDesign(input(profiles)))
    const pairs = contrast.map(({ theme, foreground, background, use, minimum }) => [theme, foreground, background, use, minimum])
    expect(pairs).toEqual(["light", "dark"].flatMap(theme => [
      [theme, "text", "background", "text", 4.5],
      [theme, "onBrand", "brand", "text", 4.5],
      [theme, "brand", "background", "large-text", 3],
      [theme, "focus", "background", "indicator", 3],
    ]))
    for (const check of contrast) {
      const colors = tokens.color[check.theme]
      const measured = ratio(colors[check.foreground].$value.hex, colors[check.background].$value.hex)
      expect(check.ratio).toBeCloseTo(measured, 12)
      expect(measured).toBeGreaterThanOrEqual(check.minimum)
    }
  })

  it("chooses the text on brand with the higher contrast", () => {
    const light = { ...profiles, identity: { ...profiles.identity, brand: { l: 0.62, c: 0.12, h: 90 } } }
    const { tokens } = ok(resolveDesign(input(light)))
    expect(tokens.color.light.onBrand.$value.hex).toBe("#000000")
    expect(tokens.color.dark.onBrand.$value.hex).toBe("#000000")
    const { tokens: dark } = ok(resolveDesign(input(profiles)))
    expect(dark.color.light.onBrand.$value.hex).toBe("#ffffff")
  })

  it("uses pure black on a brand where near-black would fall just below 4.5:1", () => {
    const pink = { ...profiles, identity: { ...profiles.identity, brand: { l: 0.595, c: 0.15, h: 350 } } }
    const { tokens, contrast } = ok(resolveDesign(input(pink)))
    expect(tokens.color.light.brand.$value.hex).toBe("#be538b")
    expect(tokens.color.light.onBrand.$value.hex).toBe("#000000")
    expect(ratio("#0b0b0b", "#be538b")).toBeLessThan(4.5)
    expect(ratio("#ffffff", "#be538b")).toBeLessThan(4.5)
    const pair = contrast.find(check => check.theme === "light" && check.foreground === "onBrand")
    expect(pair?.ratio).toBeCloseTo(ratio("#000000", "#be538b"), 12)
    expect(pair?.ratio).toBeGreaterThanOrEqual(4.5)
  })

  it("rejects a brand that fails only in the dark theme, naming theme and pair", () => {
    const navy = { ...profiles, identity: { ...profiles.identity, brand: { l: 0.32, c: 0.1, h: 260 } } }
    const result = resolveDesign(input(navy))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(Object.keys(result)).toEqual(["ok", "errors"])
    expect(result.errors).toEqual([{
      code: "contrast.insufficient",
      path: ["identity", "brand"],
      reason: { theme: "dark", foreground: "brand", background: "background", use: "large-text", minimum: 3, ratio: expect.any(Number) },
    }])
    expect(result.errors[0]?.reason.ratio).toBeLessThan(3)
  })
})
