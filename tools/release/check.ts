// Release gate: compiled output matches the commit, and the version is either pending in a
// changeset or already prepared with notes. Usage: node tools/release/check.ts [base-ref]
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { copyAssets } from "../build/copy-assets.ts"
import { parseSkillFrontmatter, renderSkillModule, SKILL_MODULE, SKILL_SOURCE } from "../build/generate-skill.ts"
import { ENTRY_POINTS } from "./lib.ts"

const root = join(import.meta.dirname, "../..")
const base = process.argv[2] ?? "origin/main"
const run = (command: string, args: string[]) =>
  execFileSync(command, args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] })
const failures: string[] = []

// 1. dist/ is ignored by default; prove the compiled files tracked in HEAD are a clean build.
const tracked = run("git", ["ls-files", "dist"]).split("\n").filter(Boolean).sort()
const out = mkdtempSync(join(tmpdir(), "morpheus-build-"))
try {
  run(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.build.json", "--outDir", out])
  copyAssets(out)
  const built = readdirSync(out, { recursive: true, encoding: "utf8" })
    .filter(file => file.endsWith(".js") || file.endsWith(".d.ts") || file.endsWith(".css") || file.endsWith(".md"))
    .map(file => join("dist", relative(out, join(out, file))).replaceAll("\\", "/"))
    .sort()
  if (JSON.stringify(built) !== JSON.stringify(tracked)) failures.push(`dist/ files differ from a clean build:\n  tracked ${tracked.join(", ")}\n  built ${built.join(", ")}`)
  for (const file of built) {
    const committed = run("git", ["show", `HEAD:${file}`])
    if (committed !== readFileSync(join(out, file.slice(5)), "utf8")) failures.push(`${file} in HEAD is not the clean build`)
  }
  for (const entry of ENTRY_POINTS) {
    if (!tracked.includes(entry)) failures.push(`${entry} is not committed`)
  }
  // The embedded skill module is generated from SKILL.md; both tracked copies must match it.
  const skillSource = readFileSync(join(root, SKILL_SOURCE), "utf8")
  let expectedModule: string | undefined
  try {
    expectedModule = renderSkillModule(skillSource, parseSkillFrontmatter(skillSource))
  } catch (error) {
    failures.push(`SKILL.md is invalid: ${(error as Error).message}`)
  }
  if (expectedModule !== undefined) {
    const committedModule = run("git", ["show", `HEAD:${SKILL_MODULE}`])
    if (committedModule !== expectedModule) failures.push(`${SKILL_MODULE} in HEAD differs from the module generated from SKILL.md`)
    const committedDistSkill = run("git", ["show", "HEAD:dist/skills/morpheus-design/SKILL.md"])
    if (committedDistSkill !== skillSource) failures.push("dist/skills/morpheus-design/SKILL.md in HEAD differs from SKILL.md")
  }
} finally {
  rmSync(out, { recursive: true, force: true })
}

// 2. A pending changeset, or a prepared version with release notes.
const pkg: { version: string } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const pending = readdirSync(join(root, ".changeset")).filter(file => file.endsWith(".md") && file !== "README.md")
if (pending.length > 0) {
  try {
    run(process.execPath, [join(root, "node_modules/@changesets/cli/bin.js"), "status", `--since=${base}`])
  } catch {
    failures.push("changeset status failed")
  }
} else {
  // On the base itself (main after merge, or a tag on it) only the notes can be checked.
  const sameCommit = run("git", ["rev-parse", base]) === run("git", ["rev-parse", "HEAD"])
  const previous: { version: string } = JSON.parse(run("git", ["show", `${base}:package.json`]))
  const heading = new RegExp(`^## ${pkg.version.replaceAll(".", "\\.")}\\b`, "m")
  if (!sameCommit && previous.version === pkg.version) failures.push(`No changeset and version ${pkg.version} equals ${base}`)
  if (!heading.test(readFileSync(join(root, "CHANGELOG.md"), "utf8"))) failures.push(`CHANGELOG.md lacks ## ${pkg.version}`)
  if (!heading.test(readFileSync(join(root, "docs/releases.md"), "utf8"))) failures.push(`docs/releases.md lacks ## ${pkg.version}`)
}

if (failures.length > 0) {
  console.error(failures.join("\n"))
  process.exit(1)
}
console.log(`release check passed: ${tracked.length} compiled files match HEAD; ${pending.length > 0 ? `${pending.length} pending changeset(s)` : `version ${pkg.version} prepared`}`)
