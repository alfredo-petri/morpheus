import { execFileSync } from "node:child_process"
import { globSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { dependencyCountFailures, ENTRY_POINTS, EXAMPLES, hasReleaseHeading, parseRehearsalArgs, REACT_EXAMPLES, readExample } from "./lib.ts"

it("rejects a source with a fragment, because the rehearsal appends the tag itself", () => {
  expect(parseRehearsalArgs(["--source=git+https://example.com/morpheus.git"]))
    .toEqual({ keep: false, source: "git+https://example.com/morpheus.git" })
  expect(() => parseRehearsalArgs(["--source=git+https://example.com/morpheus.git#v0.2.0"]))
    .toThrow(/fragment.*v<version>/)
})

it("reads each example from the rehearsed tag, not from the local checkout", () => {
  const work = mkdtempSync(join(tmpdir(), "morpheus-example-"))
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: work, stdio: "pipe" })
    git("init", "--quiet")
    mkdirSync(join(work, "examples"))
    writeFileSync(join(work, "examples/reversible.ts"), "console.log(\"from the tag\")\n")
    git("add", ".")
    git("-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", "example")
    git("tag", "v9.9.9")
    expect(readExample(work, "v9.9.9", "examples/reversible.ts")).toBe("console.log(\"from the tag\")\n")
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

it("compares the measured production dependencies with the number in the manual", () => {
  const manual = "the other packages, five production packages in v0.2.0. The core"
  expect(dependencyCountFailures(manual, 5)).toEqual([])
  expect(dependencyCountFailures(manual, 6)).toEqual(["docs/core.md states 5 production packages, the installation has 6"])
  expect(dependencyCountFailures("no count here", 5)).toEqual(["docs/core.md does not state the number of production packages"])
})

it("requires a dated section of the promoted version", () => {
  expect(hasReleaseHeading("## 0.3.0\n", "0.3.0")).toBe(true)
  expect(hasReleaseHeading("## 0.3.0\n", "0.3.0", { dated: true })).toBe(false)
  expect(hasReleaseHeading("## 0.3.0 — 2026-12-22\n", "0.3.0", { dated: true })).toBe(true)
  expect(hasReleaseHeading("## 0.3.0 — soon\n", "0.3.0", { dated: true })).toBe(false)
})

it("dates every released version in the changelog", () => {
  const changelog = readFileSync(join(import.meta.dirname, "../../CHANGELOG.md"), "utf8")
  const pkg: { version: string } = JSON.parse(readFileSync(join(import.meta.dirname, "../../package.json"), "utf8"))
  expect(changelog).toMatch(/^## 0\.2\.0 — 2026-12-20$/m)
  const headings = [...changelog.matchAll(/^## (\S+)(.*)$/gm)]
  for (const [, version, rest] of headings) {
    if (version === pkg.version) continue
    expect(rest, `## ${version}`).toMatch(/^ — \d{4}-\d{2}-\d{2}$/)
  }
})

it("gives every documented example its own marker and checks every exported entry point (C13)", () => {
  const root = join(import.meta.dirname, "../..")
  const all = { ...EXAMPLES, ...REACT_EXAMPLES }
  expect(Object.keys(all).sort()).toEqual(globSync("examples/*.ts", { cwd: root }).sort())
  for (const [file, marker] of Object.entries(all)) {
    expect(marker.length, file).toBeGreaterThan(0)
    expect(Object.entries(all).filter(([, other]) => other === marker), file).toHaveLength(1)
  }
  const pkg: { exports: Record<string, string | { types?: string; default?: string }> } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
  const declared = Object.values(pkg.exports).flatMap(target =>
    typeof target === "string" ? [target] : [target.default, target.types])
    .filter((file): file is string => !!file?.startsWith("./dist/"))
  const declaredEntries = declared.map(file => file.slice(2)).sort()
  for (const file of declaredEntries) expect(ENTRY_POINTS, file).toContain(file)
  for (const asset of ["dist/tailwind/theme.css", "dist/skills/morpheus-design/SKILL.md"]) {
    expect(ENTRY_POINTS, asset).toContain(asset)
  }
  expect([...ENTRY_POINTS].sort()).toEqual([...new Set([...declaredEntries, "dist/skills/morpheus-design/SKILL.md"])].sort())
})
