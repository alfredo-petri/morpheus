// Discover the test IDs on the main baseline in a temporary worktree and write baseline-tests.json.
// Usage: node tools/ci/baseline.ts (CI checks out full history and installs root + fixture dependencies).
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"
import { collectPlaywrightCases, type PlaywrightReport } from "./playwright.ts"
import { testId } from "./projects.ts"

interface ListedVitest {
  readonly name: string
  readonly file: string
  readonly projectName?: string
}

const root = resolve(import.meta.dirname, "../..")
const base = process.env.CI_BASE_REF ?? "origin/main"
const parent = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "morpheus-baseline-"))
const work = join(parent, "main")

function run(command: string, args: string[], cwd: string, env: Record<string, string | undefined>, allowFailure = false): string {
  const result = spawnSync(command, args, { cwd, env: { ...process.env, CI: "true", ...env }, encoding: "utf8" })
  if (result.error) throw result.error
  if (result.status !== 0 && !allowFailure) {
    throw new Error(`${command} ${args.join(" ")} failed (${result.status})\n${result.stdout}\n${result.stderr}`)
  }
  return result.stdout
}

function parseJsonOutput(text: string): unknown {
  const trimmed = text.trim()
  try {
    return JSON.parse(trimmed)
  } catch {
    const start = trimmed.indexOf("{")
    const end = trimmed.lastIndexOf("}")
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1))
    throw new Error(`No JSON found in reporter output: ${trimmed.slice(0, 400)}`)
  }
}

let added = false
try {
  run("git", ["worktree", "add", "--detach", work, base], root, {})
  added = true
  symlinkSync(join(root, "node_modules"), join(work, "node_modules"), "dir")
  const fixtureModules = join(root, "fixtures/rendering/node_modules")
  if (!existsSync(fixtureModules)) throw new Error("fixtures/rendering/node_modules must be installed for baseline discovery")
  symlinkSync(fixtureModules, join(work, "fixtures/rendering/node_modules"), "dir")

  const vitestOut = join(parent, "vitest.json")
  const vitestPgOut = join(parent, "vitest-postgres.json")
  run(process.execPath, [join(root, "node_modules/vitest/vitest.mjs"), "list", "--config", "vitest.config.ts", `--json=${vitestOut}`], work, {})
  run(process.execPath, [join(root, "node_modules/vitest/vitest.mjs"), "list", "--config", "vitest.postgres.config.ts", `--json=${vitestPgOut}`], work, {
    MORPHEUS_TEST_DATABASE_URL: "postgres://baseline@127.0.0.1/baseline",
  })
  const listedVitest = [
    ...JSON.parse(readFileSync(vitestOut, "utf8")) as ListedVitest[],
    ...JSON.parse(readFileSync(vitestPgOut, "utf8")) as ListedVitest[],
  ]

  const playwrightOut = join(parent, "playwright.json")
  const playwrightStdout = run(
    process.execPath,
    [join(root, "fixtures/rendering/node_modules/@playwright/test/cli.js"), "test", "--list", "--reporter=json"],
    join(work, "fixtures/rendering"),
    { PLAYWRIGHT_JSON_OUTPUT_NAME: playwrightOut },
  )
  const playwrightRaw = existsSync(playwrightOut)
    ? readFileSync(playwrightOut, "utf8")
    : playwrightStdout
  const playwrightReport = parseJsonOutput(playwrightRaw) as PlaywrightReport
  const playwrightCases = collectPlaywrightCases(playwrightReport, work, join(work, "fixtures/rendering"))

  const entries = [
    ...listedVitest.map(entry => ({
      kind: "vitest",
      file: relative(work, resolve(work, entry.file)).replaceAll("\\", "/"),
      name: entry.name,
      id: testId(relative(work, resolve(work, entry.file)).replaceAll("\\", "/"), entry.name),
    })),
    ...playwrightCases.cases.map(entry => ({
      kind: "playwright",
      file: entry.file,
      name: entry.title,
      id: testId(entry.file, entry.title),
    })),
  ].sort((left, right) => left.id.localeCompare(right.id))

  const duplicateIds = entries.map(entry => entry.id).filter((id, index, all) => all.indexOf(id) !== index)
  if (duplicateIds.length > 0) throw new Error(`Duplicate baseline test IDs: ${[...new Set(duplicateIds)].join(", ")}`)
  if (entries.length === 0) throw new Error(`No tests discovered on ${base}`)

  const sha = run("git", ["rev-parse", base], root, {}).trim()
  const artifact = { base, sha, tests: entries }
  writeFileSync(join(root, "baseline-tests.json"), `${JSON.stringify(artifact, null, 2)}\n`)
  console.log(`baseline ${sha}: ${entries.filter(entry => entry.kind === "vitest").length} Vitest + ${entries.filter(entry => entry.kind === "playwright").length} Playwright tests`)
} finally {
  if (added) {
    const remove = spawnSync("git", ["worktree", "remove", "--force", work], { cwd: root, encoding: "utf8" })
    if (remove.status !== 0) spawnSync("git", ["worktree", "prune"], { cwd: root, encoding: "utf8" })
  }
  rmSync(parent, { recursive: true, force: true })
}
