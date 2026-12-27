// Run only test files changed relative to the base branch (default origin/main), grouped by project.
// Changed Vitest/Playwright configuration or manifests select a small directed slice or print an
// explicit targeted command; they never run the full local suite (D-070).
// Usage: node tools/ci/changed.ts [--base=origin/main] [--project=core|dom|docs-mcp|postgres|browser]
import { spawnSync } from "node:child_process"
import { join, resolve } from "node:path"
import { selectChangedTests, CONFIG_SLICES } from "./changed-logic.ts"
import { VITEST_PROJECTS, vitestProject } from "./projects.ts"

const root = resolve(import.meta.dirname, "../..")
const fixtureDir = join(root, "fixtures/rendering")
const args = process.argv.slice(2)
const base = args.find(arg => arg.startsWith("--base="))?.slice("--base=".length) ?? "origin/main"
const filter = args.find(arg => arg.startsWith("--project="))?.slice("--project=".length)
if (args.some(arg => !arg.startsWith("--base=") && !arg.startsWith("--project="))) {
  console.error("Usage: node tools/ci/changed.ts [--base=origin/main] [--project=core|dom|docs-mcp|postgres|browser]")
  process.exit(2)
}

function git(...gitArgs: string[]): string {
  const result = spawnSync("git", gitArgs, { cwd: root, encoding: "utf8" })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(result.stderr || `git ${gitArgs.join(" ")} failed`)
  return result.stdout
}

const diff = git("diff", "--name-only", "--diff-filter=ACMR", base)
const untracked = git("ls-files", "--others", "--exclude-standard")
const changed = [...`${diff}\n${untracked}`.split("\n").map(file => file.replaceAll("\\", "/")).filter(Boolean)]

if (filter) {
  if (filter !== "browser" && !VITEST_PROJECTS.some(project => project.name === filter)) {
    console.error(`Unknown project ${filter}`)
    process.exit(2)
  }
}

const selection = selectChangedTests(changed, filter)
for (const path of selection.configTriggers) {
  const slice = CONFIG_SLICES.find(candidate => candidate.path === path)
  console.log(`[changed] config ${path}: ${slice?.reason ?? "configuration"} -> directed slice`)
}
const vitestToRun = selection.vitestFiles
const browserToRun = selection.browserFiles

if (vitestToRun.length === 0 && browserToRun.length === 0) {
  if (selection.guidance.length > 0) {
    console.error(selection.guidance.join("\n"))
    process.exit(1)
  }
  console.log(`No${filter ? ` ${filter}` : ""} test files changed relative to ${base}.`)
  process.exit(0)
}

let exitCode = 0
for (const project of VITEST_PROJECTS) {
  const files = vitestToRun.filter(entry => entry.project === project.name).map(entry => entry.file)
  if (files.length === 0) continue
  console.log(`[changed] ${project.name}: ${files.join(", ")}`)
  let result
  if (project.name === "postgres" && !process.env.MORPHEUS_TEST_DATABASE_URL) {
    result = spawnSync(process.execPath, [join(root, "tools/postgres/run.ts"), ...files], {
      cwd: root, stdio: "inherit",
    })
  } else {
    result = spawnSync(process.execPath, [
      join(root, "node_modules/vitest/vitest.mjs"),
      "run",
      "--config",
      "vitest.config.ts",
      "--project",
      vitestProject(project.name).name,
      ...files,
    ], { cwd: root, stdio: "inherit" })
  }
  if (result.error) {
    console.error(String(result.error))
    exitCode = 1
  } else if (result.status !== 0) {
    exitCode = result.status ?? 1
  }
  if (exitCode !== 0) break
}

if (exitCode === 0 && browserToRun.length > 0) {
  const relativeFiles = browserToRun.map(file => file.replace(/^fixtures\/rendering\//, ""))
  console.log(`[changed] browser: ${relativeFiles.join(", ")}`)
  const result = spawnSync("pnpm", ["test", ...relativeFiles], { cwd: fixtureDir, stdio: "inherit" })
  if (result.error) {
    console.error(String(result.error))
    exitCode = 1
  } else if (result.status !== 0) {
    exitCode = result.status ?? 1
  }
}

process.exitCode = exitCode
