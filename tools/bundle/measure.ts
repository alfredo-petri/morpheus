// Q23/C7 bundle budget: esbuild ESM, minified, gzip -9, zod external/reported separately.
import { existsSync } from "node:fs"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
import { build } from "esbuild"

export const BUDGETS = { css: 4000, tailwind: 500, react: 1700, total: 6000 } as const
/** Proposed ceiling for the administrative visual editor entry, measured apart from the public budget (Q23). */
export const PROPOSED_ADMIN_CEILINGS = { "react/editor": 30000 } as const

export interface EntryMeasurement {
  readonly name: string
  readonly rawBytes: number
  readonly gzipBytes: number
  readonly baselineGzipBytes: number
  readonly deltaGzipBytes: number
  readonly limitGzipBytes: number | null
  readonly withinBudget: boolean
  readonly inputs: readonly string[]
}

export interface BundleReport {
  readonly entries: readonly EntryMeasurement[]
  readonly others: readonly { readonly name: string; readonly rawBytes: number; readonly gzipBytes: number; readonly proposedCeilingGzipBytes?: number; readonly withinProposedCeiling?: boolean }[]
  readonly totalGzipBytes: number
  readonly totalLimitGzipBytes: number
  readonly baselineTotalGzipBytes: number
  readonly deltaTotalGzipBytes: number
  readonly publicWithZodGzipBytes: number
  readonly reactZodReachable: boolean
  readonly ok: boolean
  readonly failures: readonly string[]
}

interface RawMeasurement {
  readonly rawBytes: number
  readonly gzipBytes: number
  readonly inputs: readonly string[]
}

async function measureEntry(entry: string, external: readonly string[], resolveDir: string): Promise<RawMeasurement> {
  const result = await build({
    absWorkingDir: resolveDir,
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    minify: true,
    platform: "browser",
    target: "es2022",
    external: [...external],
    write: false,
    metafile: true,
    logLevel: "silent",
  })
  const output = result.outputFiles[0]?.text ?? ""
  const inputs = Object.keys(Object.values(result.metafile.outputs)[0]?.inputs ?? {})
  return { rawBytes: Buffer.byteLength(output), gzipBytes: gzipSync(output, { level: 9 }).length, inputs }
}

async function measureStdin(contents: string, external: readonly string[], resolveDir: string): Promise<RawMeasurement> {
  const result = await build({
    absWorkingDir: resolveDir,
    stdin: { contents, resolveDir, loader: "js" },
    bundle: true,
    format: "esm",
    minify: true,
    platform: "browser",
    target: "es2022",
    external: [...external],
    write: false,
    metafile: true,
    logLevel: "silent",
  })
  const output = result.outputFiles[0]?.text ?? ""
  const inputs = Object.keys(Object.values(result.metafile.outputs)[0]?.inputs ?? {})
  return { rawBytes: Buffer.byteLength(output), gzipBytes: gzipSync(output, { level: 9 }).length, inputs }
}

/** Measure the built package directory (the repository root or an installed package). */
export async function measurePackage(packageDir: string): Promise<BundleReport> {
  const dist = join(packageDir, "dist")
  if (!existsSync(join(dist, "css/index.js"))) throw new Error("Build dist/ before measuring the bundle budget")
  const resolveDir = packageDir
  const entry = (path: string) => join(dist, path)
  const publicExternal = ["zod"]
  const reactExternal = ["react", "react/jsx-runtime"]

  const css = await measureEntry(entry("css/index.js"), publicExternal, resolveDir)
  const tailwind = await measureEntry(entry("tailwind/index.js"), [], resolveDir)
  const react = await measureEntry(entry("react/index.js"), reactExternal, resolveDir)
  const baseline = await measureStdin('export { toCssVariables, applyCssVariables } from "./css/index.js"', publicExternal, dist)

  const withLimit = (name: "css" | "tailwind" | "react", measured: RawMeasurement, baselineGzipBytes: number): EntryMeasurement => ({
    name,
    ...measured,
    baselineGzipBytes,
    deltaGzipBytes: measured.gzipBytes - baselineGzipBytes,
    limitGzipBytes: BUDGETS[name],
    withinBudget: measured.gzipBytes <= BUDGETS[name],
  })

  const entries: EntryMeasurement[] = [
    withLimit("css", css, baseline.gzipBytes),
    withLimit("tailwind", tailwind, 0),
    withLimit("react", react, 0),
  ]
  const totalGzipBytes = css.gzipBytes + tailwind.gzipBytes + react.gzipBytes
  const baselineTotalGzipBytes = baseline.gzipBytes

  const otherSpecs: readonly [string, string, readonly string[]][] = [
    ["core", "core/index.js", ["zod"]],
    ["astro", "astro/index.js", ["zod"]],
    ["publication", "publication/index.js", ["zod"]],
    ["publication/conformance", "publication/conformance.js", ["zod"]],
    ["postgres", "postgres/index.js", ["zod"]],
    ["editor", "editor/index.js", ["zod"]],
    ["mcp", "mcp/index.js", ["zod"]],
    ["preview", "preview/index.js", ["zod"]],
    ["preview/server", "preview/server.js", ["zod"]],
    ["preview/client", "preview/client.js", ["zod"]],
    ["react/editor", "react/editor/index.js", ["zod", "react", "react/jsx-runtime"]],
  ]
  const others: { name: string; rawBytes: number; gzipBytes: number; proposedCeilingGzipBytes?: number; withinProposedCeiling?: boolean }[] = []
  for (const [name, path, external] of otherSpecs) {
    if (!existsSync(entry(path))) continue
    const measured = await measureEntry(entry(path), external, resolveDir)
    const ceiling = PROPOSED_ADMIN_CEILINGS[name as keyof typeof PROPOSED_ADMIN_CEILINGS]
    others.push({
      name, rawBytes: measured.rawBytes, gzipBytes: measured.gzipBytes,
      ...(ceiling === undefined ? {} : { proposedCeilingGzipBytes: ceiling, withinProposedCeiling: measured.gzipBytes <= ceiling }),
    })
  }
  const publicWithZod = await measureStdin(
    'export * from "./css/index.js"; export * from "./tailwind/index.js"; export * from "./react/index.js";',
    reactExternal,
    dist,
  )
  const reactZodReachable = react.inputs.some(input => input.includes("zod")) || withZodInputsContainZod(react.inputs)
  const failures: string[] = []
  for (const measured of entries) {
    if (!measured.withinBudget) failures.push(`${measured.name} bundle ${measured.gzipBytes} B exceeds ${measured.limitGzipBytes} B`)
  }
  if (totalGzipBytes > BUDGETS.total) failures.push(`public JS total ${totalGzipBytes} B exceeds ${BUDGETS.total} B`)
  if (reactZodReachable) failures.push("the ./react runtime reaches Zod")
  for (const measured of others) {
    if (measured.proposedCeilingGzipBytes !== undefined && measured.withinProposedCeiling === false) {
      failures.push(`${measured.name} bundle ${measured.gzipBytes} B exceeds the proposed ceiling ${measured.proposedCeilingGzipBytes} B`)
    }
  }
  return {
    entries,
    others,
    totalGzipBytes,
    totalLimitGzipBytes: BUDGETS.total,
    baselineTotalGzipBytes,
    deltaTotalGzipBytes: totalGzipBytes - baselineTotalGzipBytes,
    publicWithZodGzipBytes: publicWithZod.gzipBytes,
    reactZodReachable,
    ok: failures.length === 0,
    failures,
  }
}

function withZodInputsContainZod(inputs: readonly string[]): boolean {
  return inputs.some(input => /(^|\/)zod\//.test(input) || input.endsWith("/zod.js") || input.includes("node_modules/zod"))
}

export function formatReport(report: BundleReport): string {
  const lines = ["Bundle budget (ESM minified, gzip -9; zod external):"]
  for (const entry of report.entries) {
    lines.push(`- ${entry.name}: ${entry.gzipBytes} B (raw ${entry.rawBytes} B), baseline ${entry.baselineGzipBytes} B, delta ${entry.deltaGzipBytes} B, limit ${entry.limitGzipBytes} B: ${entry.withinBudget ? "ok" : "OVER"}`)
  }
  lines.push(`- public total: ${report.totalGzipBytes} B / ${report.totalLimitGzipBytes} B; baseline ${report.baselineTotalGzipBytes} B; delta ${report.deltaTotalGzipBytes} B`)
  lines.push(`- public with zod (reported separately): ${report.publicWithZodGzipBytes} B`)
  for (const other of report.others) {
    const ceiling = other.proposedCeilingGzipBytes === undefined ? ""
      : `, proposed ceiling ${other.proposedCeilingGzipBytes} B: ${other.withinProposedCeiling ? "ok" : "OVER"}`
    lines.push(`- ${other.name} (server/admin, reported separately): ${other.gzipBytes} B (raw ${other.rawBytes} B)${ceiling}`)
  }
  for (const failure of report.failures) lines.push(`FAIL: ${failure}`)
  return lines.join("\n")
}

/** Small assertion helper shared with the release rehearsal. */
export function assertBundleBudget(report: BundleReport): void {
  if (!report.ok) throw new Error(`Bundle budget failed:\n${formatReport(report)}`)
}
