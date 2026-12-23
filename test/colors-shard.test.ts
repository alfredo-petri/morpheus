import { describe, expect, it } from "vitest"
import { COLOR_SHARDS, parseColorShard, runColorShard, shardRange, TOTAL_COLORS } from "../tools/colors/run.ts"

describe("color coverage shards", () => {
  it("partitions every #rrggbb integer exactly once across 32 deterministic shards", () => {
    expect(COLOR_SHARDS).toBe(32)
    expect(TOTAL_COLORS).toBe(0x1000000)
    expect(TOTAL_COLORS / COLOR_SHARDS).toBe(524288)
    const ranges = Array.from({ length: COLOR_SHARDS }, (_, shard) => shardRange(shard))
    expect(ranges[0]).toEqual({ shard: 0, from: 0, to: 524288, count: 524288 })
    expect(ranges[31]).toEqual({ shard: 31, from: 31 * 524288, to: 0x1000000, count: 524288 })
    for (let index = 1; index < ranges.length; index++) {
      expect(ranges[index]!.from).toBe(ranges[index - 1]!.to)
    }
    expect(ranges.reduce((sum, range) => sum + range.count, 0)).toBe(TOTAL_COLORS)
    expect(new Set(ranges.flatMap(range => [range.from, range.to])).size).toBe(COLOR_SHARDS + 1)
  })

  it("rejects shards outside the matrix", () => {
    for (const value of [-1, 32, 1.5, Number.NaN]) expect(() => shardRange(value)).toThrow(RangeError)
  })

  it("parses --shard=s/32 or MORPHEUS_COLOR_SHARD=s/32", () => {
    expect(parseColorShard(["--shard=7/32"], {})).toEqual({ shard: 7, total: 32 })
    expect(parseColorShard([], { MORPHEUS_COLOR_SHARD: "7/32" })).toEqual({ shard: 7, total: 32 })
    expect(parseColorShard(["--shard=7/32"], { MORPHEUS_COLOR_SHARD: "7/32" })).toEqual({ shard: 7, total: 32 })
    expect(() => parseColorShard([], {})).toThrow(/shard/)
    expect(() => parseColorShard(["--shard=7/16"], {})).toThrow(/shard/)
    expect(() => parseColorShard(["--shard=32/32"], {})).toThrow(/shard/)
    expect(() => parseColorShard(["--shard=7/32"], { MORPHEUS_COLOR_SHARD: "8/32" })).toThrow(/shard/)
    expect(() => parseColorShard(["--other"], {})).toThrow(/shard/)
  })
})

describe("color coverage failure paths", () => {
  it("marks a shard budget-exceeded and stops early when its duration budget runs out", () => {
    const times = [0, 10, 10]
    let call = 0
    const report = runColorShard(0, {
      budgetMs: 5,
      now: () => times[Math.min(call++, times.length - 1)]!,
    })
    expect(report.status).toBe("budget-exceeded")
    expect(report.checked).toBe(16384)
    expect(report.durationMs).toBe(10)
    expect(report.budgetMs).toBe(5)
    expect(report.divergences).toEqual([])
  })

  it("marks a shard failed on a round-trip divergence and records the hex and actual value", () => {
    let first = true
    const report = runColorShard(0, {
      fromSrgbHex: hex => ({ ok: true, value: hex as never }),
      toSrgbHex: value => {
        if (first) { first = false; return "#000001" }
        return String(value)
      },
    })
    expect(report.status).toBe("failed")
    expect(report.checked).toBe(524288)
    expect(report.divergences).toEqual([{ hex: "#000000", expected: "#000000", actual: "#000001" }])
  })

  it("marks a shard failed when the converter refuses a value", () => {
    const errors = [{ code: "schema.invalid" as const, path: [], reason: { expected: "#rrggbb", gotType: "string", issue: "format" } }]
    const report = runColorShard(0, {
      fromSrgbHex: hex => hex === "#000000" ? { ok: false, errors } : { ok: true, value: hex as never },
      toSrgbHex: value => String(value),
    })
    expect(report.status).toBe("failed")
    expect(report.divergences).toEqual([{ hex: "#000000", expected: "#000000", actual: null, error: errors }])
  })
})
