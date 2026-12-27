// Run one Vitest project shard from the manifest, write a normalized JSON report and a job summary.
// Usage: node tools/ci/run-shard.ts <core|dom|docs-mcp|postgres> <shard>
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"
import { performance } from "node:perf_hooks"
import { appendSummary, failureFor, summaryMarkdown, type CiCase, type CiFailure, type CiReport } from "./report.ts"
import { ciReportName, expectedSkipReason, projectShard, testId, vitestProject } from "./projects.ts"

interface JsonAssertion {
  readonly ancestorTitles: readonly string[]
  readonly fullName: string
  readonly status: "passed" | "failed" | "skipped" | "pending" | "todo" | "disabled"
  readonly title: string
}

interface JsonTestFile {
  readonly message: string
  readonly name: string
  readonly status: "passed" | "failed"
  readonly assertionResults: readonly JsonAssertion[]
}

interface JsonReport {
  readonly testResults: readonly JsonTestFile[]
  readonly success: boolean
}

const root = resolve(import.meta.dirname, "../..")
const projectName = process.argv[2] ?? ""
const shardId = Number(process.argv[3])
if (!projectName || !Number.isInteger(shardId)) {
  console.error("Usage: node tools/ci/run-shard.ts <core|dom|docs-mcp|postgres> <shard>")
  process.exit(2)
}

const project = vitestProject(projectName)
const shard = projectShard(project, shardId)
const reportPath = join(root, ciReportName(project.name, shard.id))
const temp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "morpheus-shard-"))
const rawPath = join(temp, "vitest.json")
const started = performance.now()
let status: number | null = 0
let stdoutError = ""
try {
  const result = spawnSync(process.execPath, [
    join(root, "node_modules/vitest/vitest.mjs"),
    "run",
    "--config",
    "vitest.config.ts",
    "--project",
    project.name,
    "--reporter=json",
    `--outputFile=${rawPath}`,
    ...shard.files,
  ], { cwd: root, env: { ...process.env, CI: process.env.CI ?? "true" }, encoding: "utf8" })
  status = result.status
  if (result.error) stdoutError = String(result.error)
  if (result.stderr) process.stderr.write(result.stderr)
  if (result.stdout) process.stdout.write(result.stdout)
  if (stdoutError) {
    console.error(stdoutError)
    status = 1
  }
} finally {
  // keep the temp path until the report is parsed below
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
let parsed: JsonReport | undefined

try {
  const raw = readFileSync(rawPath, "utf8")
  parsed = JSON.parse(raw) as JsonReport
} catch (error) {
  failures.push({
    file: shard.files.join(", "),
    test: `shard report unavailable: ${error instanceof Error ? error.message : String(error)}`,
    command: `pnpm ${project.script} ${shard.files.join(" ")}`,
  })
  reportOk = false
} finally {
  rmSync(temp, { recursive: true, force: true })
}

if (parsed) {
  const expected = [...shard.files].sort()
  for (const fileResult of parsed.testResults) {
    const file = relative(root, resolve(root, fileResult.name)).replaceAll("\\", "/")
    actualFiles.push(file)
    for (const assertion of fileResult.assertionResults) {
      const name = assertion.ancestorTitles.length > 0 ? `${assertion.ancestorTitles.join(" > ")} > ${assertion.title}` : assertion.title
      const display = assertion.ancestorTitles.length > 0 ? `${assertion.ancestorTitles.join(" › ")} › ${assertion.title}` : assertion.title
      tests++
      if (assertion.status === "passed") {
        passed++
        cases.push({ id: testId(file, name), file, name, status: "passed" })
      } else if (assertion.status === "failed") {
        failed++
        cases.push({ id: testId(file, name), file, name, status: "failed" })
        failures.push(failureFor(project.name, file, display))
      } else {
        skipped++
        cases.push({ id: testId(file, name), file, name, status: "skipped" })
        if (!expectedSkipReason(file, name)) {
          failures.push(failureFor(project.name, file, `unexpected skipped test: ${display}`))
          reportOk = false
        }
      }
    }
    if (fileResult.status === "failed" && !fileResult.assertionResults.some(assertion => assertion.status === "failed")) {
      failed++
      failures.push(failureFor(project.name, file, `file failed: ${fileResult.message.split("\n")[0] ?? fileResult.status}`))
    }
  }
  const missing = expected.filter(file => !actualFiles.includes(file))
  for (const file of missing) failures.push(failureFor(project.name, file, "expected file did not run"))
  if (missing.length > 0) reportOk = false
  if (!parsed.success) reportOk = false
  if (failed > 0) reportOk = false
  if (status !== 0) reportOk = false
}

const report: CiReport = {
  kind: "vitest",
  project: project.name,
  shard: shard.id,
  shardCount: project.shards.length,
  files: [...actualFiles].sort(),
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
process.exitCode = reportOk ? 0 : (status !== null && status !== 0 ? status : 1)
