// Exhaustive color coverage, outside the default `pnpm test`: each shard converts and
// round-trips `n = 0xrrggbb` over [s·524288, (s+1)·524288). Usage:
//   node tools/colors/run.ts --shard=0/32 [--report=colors-report-0.json]
// or MORPHEUS_COLOR_SHARD=0/32. Fails on any divergence or when a shard exceeds its 5 min budget.
import { appendFileSync, writeFileSync } from "node:fs"
import { performance } from "node:perf_hooks"
import { fromSrgbHex, toSrgbHex } from "../../src/core/index.ts"

export const COLOR_SHARDS = 32
export const TOTAL_COLORS = 0x1000000
export const SHARD_SIZE = TOTAL_COLORS / COLOR_SHARDS
/** Fixed per-shard duration budget (5 minutes); the CI job timeout is 10 minutes. */
export const SHARD_BUDGET_MS = 5 * 60 * 1000

export interface ShardRange {
  readonly shard: number
  readonly from: number
  readonly to: number
  readonly count: number
}

export function shardRange(shard: number): ShardRange {
  if (!Number.isInteger(shard) || shard < 0 || shard >= COLOR_SHARDS) {
    throw new RangeError(`Shard must be an integer in [0, ${COLOR_SHARDS - 1}]`)
  }
  const from = shard * SHARD_SIZE
  const to = from + SHARD_SIZE
  return { shard, from, to, count: SHARD_SIZE }
}

export interface ParsedShard {
  readonly shard: number
  readonly total: number
}

export function parseColorShard(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): ParsedShard {
  const arg = argv.find(value => value.startsWith("--shard="))
  if (argv.some(value => !value.startsWith("--shard="))) throw new Error("Only --shard=s/32 is accepted as an argument")
  const text = arg?.slice("--shard=".length) ?? env.MORPHEUS_COLOR_SHARD
  if (!text) throw new Error("Missing shard: pass --shard=s/32 or set MORPHEUS_COLOR_SHARD=s/32")
  const match = /^(\d+)\/(\d+)$/.exec(text)
  const shard = Number(match?.[1])
  const total = Number(match?.[2])
  if (!match || total !== COLOR_SHARDS || !Number.isInteger(shard) || shard < 0 || shard >= COLOR_SHARDS) {
    throw new Error(`Invalid shard ${JSON.stringify(text)}: expected s/32 with s in [0, ${COLOR_SHARDS - 1}]`)
  }
  if (arg !== undefined && env.MORPHEUS_COLOR_SHARD !== undefined && env.MORPHEUS_COLOR_SHARD !== text) {
    throw new Error("--shard and MORPHEUS_COLOR_SHARD disagree")
  }
  return { shard, total }
}

export interface Divergence {
  readonly hex: string
  readonly expected: string
  readonly actual: string | null
  readonly error?: unknown
}

export interface ColorReport {
  readonly shard: number
  readonly totalShards: number
  readonly from: number
  readonly to: number
  readonly checked: number
  readonly divergences: readonly Divergence[]
  readonly durationMs: number
  readonly budgetMs: number
  readonly status: "passed" | "failed" | "budget-exceeded"
}

interface RunOptions {
  readonly now?: () => number
  readonly budgetMs?: number
  readonly onProgress?: (checked: number) => void
  readonly fromSrgbHex?: typeof fromSrgbHex
  readonly toSrgbHex?: typeof toSrgbHex
}

/** Run one shard and return its complete report, checking the budget between chunks. */
export function runColorShard(shard: number, options: RunOptions = {}): ColorReport {
  const { from, to, count } = shardRange(shard)
  const now = options.now ?? (() => performance.now())
  const budgetMs = options.budgetMs ?? SHARD_BUDGET_MS
  const started = now()
  const convert = options.fromSrgbHex ?? fromSrgbHex
  const roundTrip = options.toSrgbHex ?? toSrgbHex
  const divergences: Divergence[] = []
  let checked = 0
  let budgetExceeded = false
  const chunk = 16384
  for (let start = from; start < to; start += chunk) {
    const end = Math.min(start + chunk, to)
    for (let value = start; value < end; value++) {
      const hex = `#${value.toString(16).padStart(6, "0")}`
      const result = convert(hex)
      checked++
      if (!result.ok) {
        divergences.push({ hex, expected: hex, actual: null, error: result.errors })
      } else {
        const actual = roundTrip(result.value)
        if (actual !== hex) divergences.push({ hex, expected: hex, actual })
      }
    }
    options.onProgress?.(checked)
    if (now() - started > budgetMs) {
      budgetExceeded = true
      break
    }
  }
  const durationMs = Math.max(0, Math.round(now() - started))
  const status = budgetExceeded ? "budget-exceeded" : divergences.length > 0 ? "failed" : checked === count ? "passed" : "budget-exceeded"
  return { shard, totalShards: COLOR_SHARDS, from, to, checked, divergences, durationMs, budgetMs, status }
}

function main(): number {
  const args = process.argv.slice(2)
  const reportArg = args.find(value => value.startsWith("--report="))
  const passthrough = args.filter(value => !value.startsWith("--report="))
  const { shard, total } = parseColorShard(passthrough, process.env)
  const range = shardRange(shard)
  const report = runColorShard(shard)
  const path = reportArg?.slice("--report=".length) ?? `colors-report-${shard}.json`
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`)
  console.log(`shard ${shard}/${total} (${range.from}..${range.to}): ${report.checked} colors, ${report.divergences.length} divergences, ${report.durationMs} ms of ${report.budgetMs} ms budget: ${report.status}`)
  for (const divergence of report.divergences) {
    const detail = divergence.actual === null ? `error ${JSON.stringify(divergence.error)}` : `got ${divergence.actual}`
    console.log(`${divergence.hex}: expected ${divergence.expected}, ${detail}`)
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `| shard ${shard}/${total} | ${report.checked} colors | ${report.durationMs} ms | ${report.budgetMs} ms | ${report.divergences.length} | ${report.status} |\n`)
  }
  return report.status === "passed" ? 0 : 1
}

if (import.meta.main) process.exitCode = main()
