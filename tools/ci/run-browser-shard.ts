// Run one Playwright Chromium fixture shard, write a normalized JSON report and a job summary.
// Usage: node tools/ci/run-browser-shard.ts <shard>
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"
import { performance } from "node:perf_hooks"
import { appendSummary, failureFor, summaryMarkdown, type CiFailure, type CiReport } from "./report.ts"
import { BROWSER_PROJECT, ciReportName, projectShard } from "./projects.ts"

interface PlaywrightResult {
  readonly status: string
  readonly duration?: number
}

interface PlaywrightTest {
  readonly results?: readonly PlaywrightResult[]
  readonly status?: string
}

interface PlaywrightSpec {
  readonly title: string
  readonly ok?: boolean
  readonly tests?: readonly PlaywrightTest[]
}

interface PlaywrightSuite {
  readonly title: string
  readonly file?: string
  readonly specs?: readonly PlaywrightSpec[]
  readonly suites?: readonly PlaywrightSuite[]
}

interface PlaywrightReport {
  readonly suites: readonly PlaywrightSuite[]
  readonly stats?: {
    readonly expected?: number
    readonly unexpected?: number
    readonly skipped?: number
    readonly flaky?: number
    readonly duration?: number
  }
}

const root = resolve(import.meta.dirname, "../..")
const fixtureDir = join(root, "fixtures/rendering")
const shardId = Number(process.argv[2])
if (!Number.isInteger(shardId)) {
  console.error("Usage: node tools/ci/run-browser-shard.ts <shard>")
  process.exit(2)
}

const shard = projectShard(BROWSER_PROJECT, shardId)
const reportPath = join(root, ciReportName(BROWSER_PROJECT.name, shard.id))
const temp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "morpheus-browser-shard-"))
const rawPath = join(temp, "playwright.json")
const relativeFiles = shard.files.map(file => file.replace(/^fixtures\/rendering\//, ""))
const started = performance.now()
const result = spawnSync("pnpm", ["test", ...relativeFiles], {
  cwd: fixtureDir,
  env: { ...process.env, MORPHEUS_CI_REPORT: rawPath, CI: process.env.CI ?? "true" },
  stdio: ["ignore", "inherit", "inherit"],
})
let status = result.status ?? (result.error ? 1 : 0)
if (result.error) {
  console.error(String(result.error))
  status = 1
}
const durationMs = Math.round(performance.now() - started)
const failures: CiFailure[] = []
const actualFiles: string[] = []
let tests = 0
let passed = 0
let failed = 0
let skipped = 0
let reportOk = status === 0
let parsed: PlaywrightReport | undefined
try {
  parsed = JSON.parse(readFileSync(rawPath, "utf8")) as PlaywrightReport
} catch (error) {
  failures.push({
    file: shard.files.join(", "),
    test: `shard report unavailable: ${error instanceof Error ? error.message : String(error)}`,
    command: `pnpm --dir fixtures/rendering test ${relativeFiles.join(" ")}`,
  })
  reportOk = false
} finally {
  rmSync(temp, { recursive: true, force: true })
}

function normalizeFile(file: string | undefined): string | undefined {
  if (!file) return undefined
  const normalized = file.replaceAll("\\", "/")
  if (normalized.startsWith("fixtures/rendering/tests/")) return normalized
  const candidates = [
    relative(root, resolve(fixtureDir, normalized)),
    relative(root, resolve(fixtureDir, "tests", normalized)),
    relative(root, resolve(root, normalized)),
  ].map(candidate => candidate.replaceAll("\\", "/"))
  const matched = candidates.find(candidate => candidate.startsWith("fixtures/rendering/tests/"))
  if (matched) return matched
  if (candidates[0]?.startsWith("fixtures/rendering/")) return candidates[0]
  return `fixtures/rendering/tests/${normalized.replace(/^\.?\//, "")}`
}

function walk(suite: PlaywrightSuite, inheritedFile: string | undefined): void {
  const file = normalizeFile(suite.file) ?? inheritedFile
  if (file && !actualFiles.includes(file)) actualFiles.push(file)
  for (const spec of suite.specs ?? []) {
    const specFailed = spec.ok === false || (spec.tests ?? []).some(test => test.results?.some(item => item.status !== "passed" && item.status !== "skipped" && item.status !== "interrupted") && test.status !== "expected")
    if (specFailed && file) failures.push(failureFor(BROWSER_PROJECT.name, file, spec.title))
  }
  for (const child of suite.suites ?? []) walk(child, file)
}

if (parsed) {
  for (const suite of parsed.suites) walk(suite, undefined)
  const stats = parsed.stats ?? {}
  passed = stats.expected ?? 0
  failed = (stats.unexpected ?? 0) + (stats.flaky ?? 0)
  skipped = stats.skipped ?? 0
  tests = passed + failed + skipped
  const expected = [...shard.files].sort()
  const missing = expected.filter(file => !actualFiles.includes(file))
  for (const file of missing) failures.push(failureFor(BROWSER_PROJECT.name, file, "expected spec did not run"))
  if (missing.length > 0 || failed > 0 || parsed.stats === undefined) reportOk = false
  if (status !== 0) reportOk = false
}

const report: CiReport = {
  kind: "playwright",
  project: BROWSER_PROJECT.name,
  shard: shard.id,
  shardCount: BROWSER_PROJECT.shards.length,
  files: actualFiles.sort(),
  tests,
  passed,
  failed,
  skipped,
  durationMs,
  ok: reportOk,
  failures,
}
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)
appendSummary(summaryMarkdown(report))
process.exitCode = reportOk ? 0 : (status !== 0 ? status : 1)
