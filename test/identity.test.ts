import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { postgresSchemaSql } from "../src/postgres/index.ts"

const root = join(import.meta.dirname, "..")
// Spell the former name in parts so this guard never matches itself.
const former = ["mor", "phic"].join("")
const formerPattern = new RegExp(former, "i")
const pkg: { name: string } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))

// D-040 renamed every current reference. Only recorded history and the migration mapping may keep the former name:
// - specs 001–004 document contracts approved before D-040;
// - CHANGELOG.md and docs/releases.md record versions 0.1.0 to 0.5.0;
// - test/compat/0.2.0.json is the output recorded with the v0.2.0 tag;
// - docs/releases.md section 0.6.0 keeps the mapping table and its schema migration commands.
// The 0.6.0 exception is anchored to that release, not to the currently installed package version.
const HISTORICAL_VERSIONS = new Set(["0.5.0", "0.4.0", "0.3.0", "0.2.0", "0.1.0"])
const HISTORICAL_FILES = new Set([
  "specs/001-foundation.md",
  "specs/002-design-core.md",
  "specs/003-design-publication.md",
  "specs/004-design-follow-ups.md",
  "test/compat/0.2.0.json",
])

function trackedFiles(): string[] {
  return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter(Boolean)
    .filter(file => existsSync(join(root, file)))
}

function offendingLines(path: string, text: string): string[] {
  if (HISTORICAL_FILES.has(path)) return []
  const lines = text.split("\n")
  if (path === "CHANGELOG.md" || path === "docs/releases.md") {
    let section = ""
    let subsection = ""
    const bad: string[] = []
    lines.forEach((line, index) => {
      const heading = /^## (\S+)/.exec(line)
      if (heading) {
        section = heading[1] ?? ""
        subsection = ""
      } else {
        const subheading = /^### (.+?)\s*$/.exec(line)
        if (subheading) subsection = subheading[1] ?? ""
      }
      if (!formerPattern.test(line)) return
      if (HISTORICAL_VERSIONS.has(section)) return
      const migrationMapping = path === "docs/releases.md" && section === "0.6.0"
        && line.trim().startsWith("|") && /morpheus/i.test(line)
      const migrationCommands = path === "docs/releases.md" && section === "0.6.0"
        && subsection === "Default PostgreSQL schema migration"
      if (!migrationMapping && !migrationCommands) bad.push(`${path}:${index + 1}: ${line}`)
    })
    return bad
  }
  return lines.flatMap((line, index) => formerPattern.test(line) ? [`${path}:${index + 1}: ${line}`] : [])
}

it("keeps the former name out of every path", () => {
  expect(trackedFiles().filter(file => formerPattern.test(file))).toEqual([])
})

it("keeps the former name only in explicit historical records and migration mappings", () => {
  const failures = trackedFiles().flatMap(file => {
    const content = readFileSync(join(root, file))
    if (content.includes(0)) return []
    return offendingLines(file, content.toString("utf8"))
  })
  expect(failures).toEqual([])
})

it("anchors the migration exception to 0.6.0 and its schema migration excerpt, not the installed version", () => {
  const row = `| Package and imports | \`@alfredo-petri/${former}\` | \`@alfredo-petri/morpheus\` |`
  const guide = `## 0.6.0\n${row}\n\n### Default PostgreSQL schema migration\nALTER SCHEMA ${former} RENAME TO morpheus;\n`
  expect(offendingLines("docs/releases.md", guide)).toEqual([])
  expect(offendingLines("docs/releases.md", guide.replace("## 0.6.0", "## 0.7.0"))).toHaveLength(2)
})

it("documents the real default-schema migration commands and links the warnings", () => {
  const releases = readFileSync(join(root, "docs/releases.md"), "utf8")
  const start = releases.indexOf("## 0.6.0\n")
  const end = releases.indexOf("\n## 0.5.0", start)
  const guide = releases.slice(start, end)
  expect(guide).toContain(`ALTER SCHEMA ${former} RENAME TO morpheus;`)
  expect(guide).toContain(`ALTER SCHEMA morpheus RENAME TO ${former};`)
  expect(guide).toContain(`postgresSchemaSql("${former}")`)
  expect(guide).toContain(`{ schema: "${former}" }`)
  expect(guide).not.toContain("<previous name>")
  expect(guide).toContain("before applying")
  expect(readFileSync(join(root, "docs/postgres.md"), "utf8")).toContain("(releases.md#060)")
  const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8")
  const changelogSection = changelog.slice(changelog.indexOf("## 0.6.0"), changelog.indexOf("\n## 0.5.0"))
  expect(changelogSection).toContain("(docs/releases.md#060)")
})

it("documents mutually exclusive rollback options with the explicit option free of the rename", () => {
  const releases = readFileSync(join(root, "docs/releases.md"), "utf8")
  const guide = releases.slice(releases.indexOf("## 0.6.0\n"), releases.indexOf("\n## 0.5.0"))
  const rollback = guide.slice(guide.indexOf("**Rollback to 0.5.0.**"), guide.indexOf("Install with"))
  const option1 = rollback.indexOf("**Option 1")
  const option2 = rollback.indexOf("**Option 2")
  expect(option1).toBeGreaterThanOrEqual(0)
  expect(option2).toBeGreaterThan(option1)
  expect(rollback).toContain("only one")
  const first = rollback.slice(option1, option2)
  const second = rollback.slice(option2)
  expect(first).toContain(`ALTER SCHEMA morpheus RENAME TO ${former};`)
  expect(second).toContain(`postgresSchemaSql("morpheus")`)
  expect(second).toContain(`{ schema: "morpheus" }`)
  expect(second).not.toContain("ALTER SCHEMA")
})

it("publishes the new package identity and default PostgreSQL schema", () => {
  expect(pkg.name).toBe("@alfredo-petri/morpheus")
  const ddl = postgresSchemaSql()
  expect(ddl).toContain('CREATE SCHEMA IF NOT EXISTS "morpheus";')
  expect(ddl).toContain('"morpheus".design_revision')
  expect(ddl).not.toMatch(formerPattern)
})
