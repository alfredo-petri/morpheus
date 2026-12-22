import { describe, expect, it } from "vitest"
import type { FromSrgbHexResult } from "../src/core/index.ts"
import { ERROR_CODES, fromSrgbHex, toSrgbHex } from "../src/core/index.ts"

function color(result: FromSrgbHexResult) {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

function hex(n: number): string {
  return `#${n.toString(16).padStart(6, "0")}`
}

const SAMPLED = 4096

/** Deterministic sample: all corners, primaries, secondaries, #0001ff and evenly spaced integers. */
function sample(): string[] {
  const list = new Set<string>([
    "#000000", "#ffffff", "#010000", "#000001", "#fffffe", "#feffff",
    "#ff0000", "#00ff00", "#0000ff", "#ffff00", "#00ffff", "#ff00ff",
    "#0001ff", "#808080", "#7f7f7f",
  ])
  for (let index = 0; index < SAMPLED; index++) list.add(hex(Math.floor((index * 0x1000000) / SAMPLED)))
  return [...list]
}

describe("fromSrgbHex", () => {
  it("returns the fixed implementation vectors", () => {
    expect(color(fromSrgbHex("#000000"))).toEqual({ l: 0, c: 0, h: 0 })
    expect(color(fromSrgbHex("#ffffff"))).toEqual({ l: 1, c: 0, h: 0 })
    expect(color(fromSrgbHex("#808080"))).toEqual({ l: 0.599871, c: 0, h: 0 })
    expect(color(fromSrgbHex("#ff0000"))).toEqual({ l: 0.627955, c: 0.257683, h: 29.2339 })
    expect(color(fromSrgbHex("#FF0000"))).toEqual({ l: 0.627955, c: 0.257683, h: 29.2339 })
    expect(color(fromSrgbHex("#06b6d4"))).toEqual({ l: 0.714837, c: 0.125737, h: 215.2209 })
    // The first precision level that round-trips is 7/7/5, not 6/6/4.
    expect(color(fromSrgbHex("#0001ff"))).toEqual({ l: 0.4523378, c: 0.3129928, h: 264.05752 })
  })

  it("keeps every sample within the schema ranges with neutrals at c 0 and h 0", () => {
    for (const value of sample()) {
      const parsed = color(fromSrgbHex(value))
      expect(parsed.l).toBeGreaterThanOrEqual(0)
      expect(parsed.l).toBeLessThanOrEqual(1)
      expect(parsed.c).toBeGreaterThanOrEqual(0)
      expect(parsed.c).toBeLessThanOrEqual(0.5)
      expect(parsed.h).toBeGreaterThanOrEqual(0)
      expect(parsed.h).toBeLessThan(360)
      expect(Object.is(parsed.l, -0)).toBe(false)
      expect(Object.is(parsed.c, -0)).toBe(false)
      expect(Object.is(parsed.h, -0)).toBe(false)
    }
  })

  it("round-trips all grays, primaries, secondaries, borders and the deterministic sample", () => {
    expect(Object.keys(color(fromSrgbHex("#123456"))).sort()).toEqual(["c", "h", "l"])
    for (let value = 0; value <= 255; value++) {
      const gray = `#${value.toString(16).padStart(2, "0").repeat(3)}`
      const parsed = color(fromSrgbHex(gray))
      expect(parsed.c, gray).toBe(0)
      expect(parsed.h, gray).toBe(0)
      expect(toSrgbHex(parsed), gray).toBe(gray)
    }
    const variants = sample()
    expect(variants.length).toBeGreaterThanOrEqual(SAMPLED)
    for (const value of variants) {
      const lower = value.toLowerCase()
      const parsed = color(fromSrgbHex(value))
      expect(toSrgbHex(parsed), value).toBe(lower)
    }
    // Uppercase input resolves to the same lowercase render.
    expect(toSrgbHex(color(fromSrgbHex("#FF0000")))).toBe("#ff0000")
  })

  it.each([
    [123, "number", "not-string"],
    [null, "object", "not-string"],
    [[], "object", "not-string"],
    [{ hex: "#ff0000" }, "object", "not-string"],
    [undefined, "undefined", "not-string"],
    [true, "boolean", "not-string"],
    ["#abc", "string", "format"],
    ["#zzzzzz", "string", "format"],
    ["#ff0000ff", "string", "format"],
    ["ff0000", "string", "format"],
    [" #ff0000", "string", "format"],
    ["#ff0000 ", "string", "format"],
    ["#FF00", "string", "format"],
    ["rgb(255, 0, 0)", "string", "format"],
    ["red", "string", "format"],
    ["", "string", "format"],
  ])("refuses %j as a single schema.invalid error without echoing it", (value, gotType, issue) => {
    const result = fromSrgbHex(value)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toEqual({
      code: "schema.invalid",
      path: [],
      reason: { expected: "#rrggbb", gotType, issue },
    })
    if (typeof value === "string" && value.length > 0) {
      expect(JSON.stringify(result)).not.toContain(value)
    }
  })

  it("does not add or rename an error code", () => {
    expect(ERROR_CODES).toContain("schema.invalid")
    expect(ERROR_CODES).toHaveLength(18)
  })
})
