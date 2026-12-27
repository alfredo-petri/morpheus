// Run one Playwright Chromium fixture shard, write a normalized JSON report and a job summary.
// Usage: node tools/ci/run-browser-shard.ts <shard>
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { performance } from "node:perf_hooks"
import { appendSummary, failureFor, summaryMarkdown, type CiCase, type CiFailure, type CiReport } from "./report.ts"
import { BROWSER_PROJECT, ciReportName, expectedSkipReason, projectShard, testId } from "./projects.ts"
import { collectPlaywrightCases, type PlaywrightReport } from "./playwright.ts"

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
const cases: CiCase[] = []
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

if (parsed) {
  const collected = collectPlaywrightCases(parsed, root, fixtureDir)
  for (const file of collected.files) actualFiles.push(file)
  for (const item of collected.cases) {
    const id = testId(item.file, item.title)
    cases.push({ id, file: item.file, name: item.title, status: item.status })
    if (item.status === "failed") {
      failed++
      failures.push(failureFor(BROWSER_PROJECT.name, item.file, item.title))
    } else if (item.status === "skipped") {
      skipped++
      if (!expectedSkipReason(item.file, item.title)) {
        failures.push(failureFor(BROWSER_PROJECT.name, item.file, `unexpected skipped test: ${item.title}`))
        reportOk = false
      }
    } else passed++
  }
  tests = passed + failed + skipped
  if ((parsed.errors ?? []).length > 0) {
    reportOk = false
    for (const error of parsed.errors ?? []) {
      failures.push(failureFor(BROWSER_PROJECT.name, shard.files[0] ?? BROWSER_PROJECT.name, `playwright error: ${typeof error === "string" ? error : JSON.stringify(error)}`))
    }
  }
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
  cases,
}
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)
appendSummary(summaryMarkdown(report))
process.exitCode = reportOk ? 0 : (status !== 0 ? status : 1)
