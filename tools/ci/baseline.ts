// Discover the test IDs on one baseline commit in a temporary worktree without a real database.
// Usage: node tools/ci/baseline.ts [--base=<sha>] [--output=baseline-tests.json]
// CI passes event data via env: CI_EVENT_NAME, CI_REF, CI_PR_BASE_SHA, CI_BEFORE_SHA,
// CI_HEAD_SHA and CI_INPUT_BASE. No moving origin/main is used.
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"
import {
  BASELINE_DATABASE_URL,
  isCommitSha,
  mergeVitestDiscovery,
  resolveBaselineSelection,
  type BaselineInputs,
  type NamedTest,
} from "./baseline-logic.ts"
import { collectPlaywrightCases, type PlaywrightReport } from "./playwright.ts"
import { parseRemovedTests, testId, type RemovedTest } from "./projects.ts"

interface ListedVitest {
  readonly name: string
  readonly file: string
  readonly projectName?: string
}

const root = resolve(import.meta.dirname, "../..")
const parent = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "morpheus-baseline-"))
const work = join(parent, "main")
const args = process.argv.slice(2)
if (args.some(arg => !arg.startsWith("--base=") && !arg.startsWith("--output="))) {
  console.error("Usage: node tools/ci/baseline.ts [--base=<sha>] [--output=baseline-tests.json]")
  process.exit(2)
}
const explicitBase = args.find(arg => arg.startsWith("--base="))?.slice("--base=".length)
const outputPath = resolve(root, args.find(arg => arg.startsWith("--output="))?.slice("--output=".length) ?? "baseline-tests.json")

function run(command: string, args: string[], cwd: string, env: Record<string, string | undefined>): string {
  const result = spawnSync(command, args, { cwd, env: { ...process.env, CI: "true", ...env }, encoding: "utf8" })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed (${result.status})\n${result.stdout}\n${result.stderr}`)
  }
  return result.stdout
}

function git(...gitArgs: string[]): string {
  return run("git", gitArgs, root, {})
}

function gitCommitExists(sha: string): boolean {
  const result = spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd: root, encoding: "utf8" })
  return result.status === 0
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

function readList(path: string): ListedVitest[] {
  return JSON.parse(readFileSync(path, "utf8")) as ListedVitest[]
}

function normalizeVitest(worktree: string, entries: readonly ListedVitest[]): NamedTest[] {
  return entries.map(entry => ({
    file: relative(worktree, resolve(worktree, entry.file)).replaceAll("\\", "/"),
    name: entry.name,
  }))
}

function readBaselineRemovedTests(worktree: string): RemovedTest[] {
  const path = join(worktree, "tools/ci/removed-tests.json")
  if (!existsSync(path)) return []
  return parseRemovedTests(readFileSync(path, "utf8"), `${worktree}/tools/ci/removed-tests.json`)
}

const headSha = process.env.CI_HEAD_SHA ?? git("rev-parse", "HEAD").trim()
const inputs: BaselineInputs = {
  eventName: process.env.CI_EVENT_NAME ?? "",
  ref: process.env.CI_REF ?? "",
  pullRequestBaseSha: process.env.CI_PR_BASE_SHA,
  beforeSha: process.env.CI_BEFORE_SHA,
  headSha,
  inputBase: process.env.CI_INPUT_BASE,
}
let selection
if (explicitBase !== undefined) {
  if (!isCommitSha(explicitBase) || !gitCommitExists(explicitBase)) throw new Error(`--base ${explicitBase} is not an available commit`)
  selection = { sha: explicitBase.toLowerCase(), source: "cli --base", self: explicitBase.toLowerCase() === headSha.toLowerCase() }
} else {
  if (!inputs.eventName) throw new Error("CI_EVENT_NAME or --base=<sha> is required; origin/main is never used implicitly")
  selection = resolveBaselineSelection(inputs, gitCommitExists)
}

let added = false
try {
  git("worktree", "add", "--detach", work, selection.sha)
  added = true
  symlinkSync(join(root, "node_modules"), join(work, "node_modules"), "dir")
  const fixtureModules = join(root, "fixtures/rendering/node_modules")
  if (!existsSync(fixtureModules)) throw new Error("fixtures/rendering/node_modules must be installed for baseline discovery")
  symlinkSync(fixtureModules, join(work, "fixtures/rendering/node_modules"), "dir")

  // Always pass a fictitious URL: Vitest globalSetup only checks presence and never opens a socket.
  // Both old (root excludes postgres) and candidate (root projects include postgres) formats use it.
  const databaseEnv = { MORPHEUS_TEST_DATABASE_URL: BASELINE_DATABASE_URL }
  const vitestOut = join(parent, "vitest.json")
  const vitestPgOut = join(parent, "vitest-postgres.json")
  run(process.execPath, [join(root, "node_modules/vitest/vitest.mjs"), "list", "--config", "vitest.config.ts", `--json=${vitestOut}`], work, databaseEnv)
  run(process.execPath, [join(root, "node_modules/vitest/vitest.mjs"), "list", "--config", "vitest.postgres.config.ts", `--json=${vitestPgOut}`], work, databaseEnv)
  const vitestEntries = mergeVitestDiscovery(
    normalizeVitest(work, readList(vitestOut)),
    normalizeVitest(work, readList(vitestPgOut)),
  )

  const playwrightOut = join(parent, "playwright.json")
  const playwrightStdout = run(
    process.execPath,
    [join(root, "fixtures/rendering/node_modules/@playwright/test/cli.js"), "test", "--list", "--reporter=json"],
    join(work, "fixtures/rendering"),
    { PLAYWRIGHT_JSON_OUTPUT_NAME: playwrightOut },
  )
  const playwrightRaw = existsSync(playwrightOut) ? readFileSync(playwrightOut, "utf8") : playwrightStdout
  const playwrightCases = collectPlaywrightCases(parseJsonOutput(playwrightRaw) as PlaywrightReport, work, join(work, "fixtures/rendering"))

  const entries = [
    ...vitestEntries.map(entry => ({ kind: "vitest", ...entry, id: testId(entry.file, entry.name) })),
    ...playwrightCases.cases.map(entry => ({
      kind: "playwright",
      file: entry.file,
      name: entry.title,
      id: testId(entry.file, entry.title),
    })),
  ].sort((left, right) => left.id.localeCompare(right.id))
  const duplicates = entries.map(entry => entry.id).filter((id, index, all) => all.indexOf(id) !== index)
  if (duplicates.length > 0) throw new Error(`Duplicate baseline test IDs: ${[...new Set(duplicates)].join(", ")}`)
  if (entries.length === 0) throw new Error(`No tests discovered on ${selection.sha}`)

  const postgresEntries = entries.filter(entry => entry.file.startsWith("test/postgres/"))
  const playwrightEntries = entries.filter(entry => entry.kind === "playwright")
  const removedTests = readBaselineRemovedTests(work)
  const artifact = { base: selection.sha, sha: selection.sha, source: selection.source, removedTests, tests: entries }
  writeFileSync(outputPath, `${JSON.stringify(artifact, null, 2)}\n`)
  console.log(
    `baseline ${selection.sha} (${selection.source}; self=${selection.self}): `
    + `${entries.length - playwrightEntries.length} Vitest (${postgresEntries.length} PostgreSQL IDs, each once) `
    + `+ ${playwrightEntries.length} Playwright = ${entries.length} unique IDs`,
  )
} finally {
  if (added) {
    const remove = spawnSync("git", ["worktree", "remove", "--force", work], { cwd: root, encoding: "utf8" })
    if (remove.status !== 0) spawnSync("git", ["worktree", "prune"], { cwd: root, encoding: "utf8" })
  }
  rmSync(parent, { recursive: true, force: true })
}
