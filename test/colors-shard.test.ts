import { describe, expect, it } from "vitest"
import { COLOR_SHARDS, parseColorShard, shardRange, TOTAL_COLORS } from "../tools/colors/run.ts"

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
