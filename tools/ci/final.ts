// Final CI gate: only this check decides. It rejects failures, cancellations, unexpected skips,
// missing shard reports, failed tests and incomplete color coverage, then publishes a summary.
import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { appendSummary, seconds, type CiReport } from "./report.ts"
import {
  BROWSER_PROJECT,
  COLOR_COVERAGE,
  VITEST_PROJECTS,
  ciReportName,
  colorGroupErrors,
  repeatCommand,
} from "./projects.ts"

interface NeedResult {
  readonly result?: string
}

interface ColorReport {
  readonly shard: number
  readonly totalShards: number
  readonly from: number
  readonly to: number
  readonly checked: number
  readonly divergences: readonly unknown[]
  readonly durationMs: number
  readonly budgetMs: number
  readonly status: string
}

const root = resolve(import.meta.dirname, "../..")
const reportsDir = resolve(process.env.CI_REPORTS_DIR ?? join(root, "reports"))
const needsRaw = process.env.CI_NEEDS
if (!needsRaw) {
  console.error("CI_NEEDS is required (pass ${{ toJSON(needs) }})")
  process.exit(1)
}
const needs = JSON.parse(needsRaw) as Record<string, NeedResult>
const event = process.env.CI_EVENT ?? ""
const ref = process.env.CI_REF ?? ""
const errors: string[] = []
const expectedJobs = [
  "package",
  ...new Set(VITEST_PROJECTS.map(project => project.job)),
  BROWSER_PROJECT.job,
  "browser-promotion",
  "colors",
]
const promotionExpected = event === "workflow_dispatch" || (event === "push" && ref.startsWith("refs/tags/v"))

for (const job of expectedJobs) {
  const result = needs[job]?.result
  if (result === "success") continue
  if (job === "browser-promotion" && result === "skipped" && !promotionExpected) continue
  if (result === undefined) errors.push(`job ${job} is missing from needs`)
  else if (result === "skipped" && job === "browser-promotion") errors.push(`browser-promotion was skipped on ${event} ${ref}`)
  else errors.push(`job ${job} result is ${result}`)
}

function readReport(name: string): unknown {
  const path = join(reportsDir, name)
  if (!existsSync(path)) {
    errors.push(`missing shard report ${name}`)
    return undefined
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    errors.push(`invalid shard report ${name}: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

const summaries: CiReport[] = []
const failures: { file: string; test: string; command: string }[] = []

function checkShard(project: string, shard: number, shardCount: number, expectedFiles: readonly string[]): void {
  const name = ciReportName(project, shard)
  const report = readReport(name) as CiReport | undefined
  if (!report) return
  if (report.project !== project || report.shard !== shard || report.shardCount !== shardCount) {
    errors.push(`${name} identifies ${report.project}/${report.shard}/${report.shardCount} instead of ${project}/${shard}/${shardCount}`)
  }
  const expected = [...expectedFiles].sort()
  if (JSON.stringify([...report.files].sort()) !== JSON.stringify(expected)) {
    errors.push(`${name} ran ${JSON.stringify(report.files)} instead of ${JSON.stringify(expected)}`)
  }
  if (!report.ok) errors.push(`${name} is not ok`)
  if (report.failed !== 0) errors.push(`${name} reports ${report.failed} failed test(s)`)
  if (report.tests <= 0) errors.push(`${name} ran no tests`)
  summaries.push(report)
  for (const failure of report.failures ?? []) failures.push(failure)
}

for (const project of VITEST_PROJECTS) {
  for (const shard of project.shards) checkShard(project.name, shard.id, project.shards.length, shard.files)
}
for (const shard of BROWSER_PROJECT.shards) checkShard(BROWSER_PROJECT.name, shard.id, BROWSER_PROJECT.shards.length, shard.files)

const colorRows: string[] = []
let totalChecked = 0
let totalColorDuration = 0
const colorStatuses: string[] = []
for (const group of COLOR_COVERAGE.groups) {
  for (const shard of group.shards) {
    const name = `colors-report-${shard}.json`
    const report = readReport(name) as ColorReport | undefined
    if (!report) continue
    const chunk = COLOR_COVERAGE.totalColors / COLOR_COVERAGE.shards
    if (report.shard !== shard || report.totalShards !== COLOR_COVERAGE.shards) errors.push(`${name} has wrong shard identity`)
    if (report.status !== "passed") errors.push(`${name} status is ${report.status}`)
    if (report.divergences.length !== 0) errors.push(`${name} reports ${report.divergences.length} divergence(s)`)
    if (report.from !== shard * chunk || report.to !== (shard + 1) * chunk || report.checked !== chunk) {
      errors.push(`${name} does not cover [${shard * chunk}, ${(shard + 1) * chunk}) with ${chunk} colors`)
    }
    totalChecked += report.checked
    totalColorDuration += report.durationMs
    colorStatuses.push(report.status)
    colorRows.push(`| ${shard}/${report.totalShards} | ${report.checked} | ${report.divergences.length} | ${seconds(report.durationMs)} | ${report.status} |`)
  }
}
for (const error of colorGroupErrors(COLOR_COVERAGE.groups)) errors.push(`color groups: ${error}`)
if (totalChecked !== COLOR_COVERAGE.totalColors) errors.push(`color coverage checked ${totalChecked} colors instead of ${COLOR_COVERAGE.totalColors}`)

const lines: string[] = ["# CI summary", ""]
lines.push("| Project | Shard | Files | Tests | Failed | Skipped | Duration | Status |")
lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |")
for (const report of summaries) {
  lines.push(`| ${report.project} | ${report.shard}/${report.shardCount} | ${report.files.length} | ${report.tests} | ${report.failed} | ${report.skipped} | ${seconds(report.durationMs)} | ${report.ok ? "passed" : "failed"} |`)
}
if (failures.length > 0) {
  lines.push("", "## Failed tests")
  for (const failure of failures) {
    lines.push(`- \`${failure.file}\` › ${failure.test}`, `  - repeat: \`${failure.command}\``)
  }
}
lines.push("", `| Color shard | Checked colors | Divergences | Duration | Status |`)
lines.push(`| --- | ---: | ---: | ---: | --- |`)
lines.push(...colorRows)
const vitestTotals = summaries.filter(report => report.kind === "vitest").reduce(
  (total, report) => ({ tests: total.tests + report.tests, passed: total.passed + report.passed, failed: total.failed + report.failed, skipped: total.skipped + report.skipped }),
  { tests: 0, passed: 0, failed: 0, skipped: 0 },
)
const browserTotals = summaries.filter(report => report.kind === "playwright").reduce(
  (total, report) => ({ tests: total.tests + report.tests, passed: total.passed + report.passed, failed: total.failed + report.failed, skipped: total.skipped + report.skipped }),
  { tests: 0, passed: 0, failed: 0, skipped: 0 },
)
lines.push("", `Vitest tests: ${vitestTotals.tests} (${vitestTotals.passed} passed, ${vitestTotals.failed} failed, ${vitestTotals.skipped} skipped)`)
lines.push(`Browser tests: ${browserTotals.tests} (${browserTotals.passed} passed, ${browserTotals.failed} failed, ${browserTotals.skipped} skipped)`)
lines.push(`Color shards passed: ${colorStatuses.filter(status => status === "passed").length}/${COLOR_COVERAGE.shards} (${totalChecked} colors, ${seconds(totalColorDuration)} summed shard time)`)
lines.push(`Color local repeat: \`${repeatCommand("colors")}\``)
appendSummary(`${lines.join("\n")}\n`)

if (errors.length > 0) {
  console.error("\nCI gate failures:")
  for (const error of errors) console.error(`- ${error}`)
  process.exit(1)
}
