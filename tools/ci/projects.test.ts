import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { COLOR_SHARDS, TOTAL_COLORS } from "../colors/run.ts"
import {
  BROWSER_PROJECT,
  COLOR_COVERAGE,
  EXPECTED_SKIPS,
  REMOVED_TESTS,
  VITEST_PROJECTS,
  baselineComparisonErrors,
  colorGroupErrors,
  conditionalJobSkipAllowed,
  expectedSkipErrors,
  expectedSkipReason,
  membershipErrors,
  newTestCount,
  parseRemovedTests,
  projectFiles,
  testId,
  unexpectedSkipErrors,
  type MembershipProject,
} from "./projects.ts"
import { finalVerdictLines } from "./report.ts"
import { mergeVitestDiscovery, resolveBaselineSelection } from "./baseline-logic.ts"
import { selectChangedTests } from "./changed-logic.ts"
import {
  isMcpSdkDependency,
  isPostgresDriverDependency,
  isReactOrDomDependency,
  runtimeDependencies,
  vitestEnvironment,
} from "./dependencies.ts"

const root = resolve(import.meta.dirname, "../..")
const normalize = (files: string[]) => files.map(file => file.replaceAll("\\", "/")).sort()

function isTestLikePath(path: string): boolean {
  const normalized = path.replaceAll("\\", "/")
  const base = normalized.split("/").at(-1) ?? ""
  return /\.(?:test|spec)\.[^.]+$/.test(base)
    || /(?:^|\/)__tests__\//.test(normalized)
    || normalized.startsWith("fixtures/rendering/tests/")
}

function importsTestRunner(path: string): boolean {
  if (!/\.(?:ts|tsx|js|mjs|cjs)$/.test(path)) return false
  const text = readFileSync(join(root, path), "utf8")
  const importsRunner = /(?:from\s+|import\s*\(\s*)["'](?:vitest|@playwright\/test)["']/.test(text)
  const declaresTests = /(?:^|[^\w.])(?:it|test|describe)(?:\.(?:each|skip|only|concurrent|todo|fixme|serial))?\s*\(/m.test(text)
  return importsRunner && declaresTests
}

function allTestSourceFiles(): string[] {
  const result = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8" })
  expect(result.status, result.stderr).toBe(0)
  return normalize(result.stdout.split("\0").filter(Boolean)
    .filter(file => existsSync(join(root, file)))
    .filter(file => isTestLikePath(file) || importsTestRunner(file)))
}

function vitestFiles(): string[] {
  return allTestSourceFiles().filter(file => !file.startsWith("fixtures/rendering/tests/"))
}

function browserFiles(): string[] {
  return allTestSourceFiles().filter(file => file.startsWith("fixtures/rendering/tests/"))
}

function projectDependencyErrors(): string[] {
  const errors: string[] = []
  for (const project of VITEST_PROJECTS) {
    for (const file of projectFiles(project)) {
      const deps = runtimeDependencies(root, file)
      const environment = vitestEnvironment(join(root, file))
      const react = [...deps].some(isReactOrDomDependency) || environment === "happy-dom"
      const pg = [...deps].some(isPostgresDriverDependency)
      const mcp = [...deps].some(isMcpSdkDependency)
      if (project.name === "core" && (react || pg || mcp)) {
        errors.push(`${file} belongs to core but reaches ${[react && "React/DOM", pg && "pg", mcp && "MCP SDK"].filter(Boolean).join(", ")}`)
      }
      if (project.name === "dom" && (!react || pg || mcp)) {
        errors.push(`${file} belongs to dom but ${!react ? "does not reach React/DOM" : `reaches ${[pg && "pg", mcp && "MCP SDK"].filter(Boolean).join(", ")}`}`)
      }
      if (project.name === "docs-mcp" && (pg || environment === "happy-dom")) {
        errors.push(`${file} belongs to docs-mcp but reaches ${pg ? "pg" : "a happy-dom environment"}`)
      }
      if (project.name === "postgres" && (!pg || react || mcp)) {
        errors.push(`${file} belongs to postgres but ${!pg ? "does not reach pg" : `reaches ${[react && "React/DOM", mcp && "MCP SDK"].filter(Boolean).join(", ")}`}`)
      }
    }
  }
  return errors
}

describe("test project membership guard", () => {
  it("assigns every test-like Vitest file to exactly one project and one shard with no empty project or shard", () => {
    expect(VITEST_PROJECTS.map(project => project.name).sort()).toEqual(["core", "docs-mcp", "dom", "postgres"])
    expect(membershipErrors(vitestFiles(), VITEST_PROJECTS)).toEqual([])
    expect(vitestFiles()).toEqual(expect.arrayContaining(["test/coverage-config.test.ts", "tools/ci/projects.test.ts"]))
  })

  it("discovers other test names, extensions and folders instead of silently leaving them out", () => {
    for (const path of ["test/new.test.tsx", "src/__tests__/x.ts", "test/foo.spec.ts", "tools/new.test.mjs", "fixtures/rendering/tests/helper.ts"]) {
      expect(isTestLikePath(path), path).toBe(true)
    }
    expect(isTestLikePath("test/fixtures.ts")).toBe(false)
    expect(importsTestRunner("test/coverage-config.test.ts")).toBe(true)
    expect(importsTestRunner("vitest.config.ts")).toBe(false)
    expect(membershipErrors(["test/foo.spec.ts"], [{ name: "core", shards: [{ id: 0, files: [] }] }]))
      .toEqual(expect.arrayContaining(["project core shard 0 is empty", "test file has no project: test/foo.spec.ts"]))
  })

  it("rejects an unowned file, duplicate membership, a stale file and an empty project or shard", () => {
    const projects: MembershipProject[] = [
      { name: "one", shards: [{ id: 0, files: ["test/a.test.ts"] }] },
      { name: "two", shards: [{ id: 0, files: ["test/b.test.ts"] }] },
    ]
    expect(membershipErrors(["test/a.test.ts", "test/b.test.ts"], projects)).toEqual([])
    expect(membershipErrors(["test/a.test.ts", "test/b.test.ts", "test/orphan.test.ts"], projects))
      .toContain("test file has no project: test/orphan.test.ts")
    expect(membershipErrors(["test/a.test.ts", "test/b.test.ts"], [
      { name: "one", shards: [{ id: 0, files: ["test/a.test.ts", "test/b.test.ts"] }] },
      { name: "two", shards: [{ id: 0, files: ["test/b.test.ts"] }] },
    ])).toContain("test file belongs to multiple project shards (one/0, two/0): test/b.test.ts")
    expect(membershipErrors(["test/a.test.ts"], [
      { name: "one", shards: [{ id: 0, files: ["test/a.test.ts", "test/gone.test.ts"] }] },
    ])).toContain("project one shard 0 lists missing file test/gone.test.ts")
    expect(membershipErrors(["test/a.test.ts"], [
      { name: "one", shards: [] },
      { name: "two", shards: [{ id: 0, files: [] }] },
    ])).toEqual(expect.arrayContaining(["project one has no shards", "project two shard 0 is empty"]))
  })

  it("classifies every test by its real direct and indirect runtime dependencies", () => {
    expect([...runtimeDependencies(root, "test/preview-coordinator.test.ts")]).toContain("react")
    expect(vitestEnvironment(join(root, "test/preview-connect.test.ts"))).toBe("happy-dom")
    expect(projectDependencyErrors()).toEqual([])
  })

  it("follows .mjs helpers and other accepted JS/TS extensions in dependency discovery", () => {
    const dir = mkdtempSync(join(tmpdir(), "morpheus-dependencies-"))
    try {
      writeFileSync(join(dir, "entry.ts"), 'import { value } from "./helper.mjs"\nvoid value\n')
      writeFileSync(join(dir, "helper.mjs"), 'import { createElement } from "react"\nexport const value = createElement\n')
      expect([...runtimeDependencies(dir, "entry.ts")]).toContain("react")
      writeFileSync(join(dir, "bridge.ts"), 'import "./helper.cjs"\n')
      writeFileSync(join(dir, "helper.cjs"), 'require("react")\n')
      expect([...runtimeDependencies(dir, "bridge.ts")]).toContain("react")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("merges old and projects-style Vitest inventories once each without hiding real duplicates", () => {
    const oldRoot = [{ file: "test/astro.test.ts", name: "old" }]
    const postgres = [{ file: "test/postgres/concurrency.test.ts", name: "pg" }]
    expect(mergeVitestDiscovery(oldRoot, postgres).map(entry => entry.name)).toEqual(["old", "pg"])
    const candidateRoot = [...oldRoot, ...postgres]
    expect(mergeVitestDiscovery(candidateRoot, postgres).map(entry => entry.name)).toEqual(["old", "pg"])
    expect(() => mergeVitestDiscovery([...oldRoot, ...oldRoot], postgres)).toThrow(/Duplicate baseline test IDs/)
    expect(() => mergeVitestDiscovery(oldRoot, [...postgres, ...postgres])).toThrow(/Duplicate baseline test IDs/)
  })

  it("resolves the baseline from the event without moving origin/main", () => {
    const head = "d".repeat(40)
    const prBase = "a".repeat(40)
    const before = "b".repeat(40)
    const unknown = "c".repeat(40)
    const valid = (sha: string) => [head, prBase, before].includes(sha)
    expect(resolveBaselineSelection({ eventName: "pull_request", ref: "refs/pull/17/merge", pullRequestBaseSha: prBase, headSha: head }, valid))
      .toEqual({ sha: prBase, source: "pull_request.base.sha", self: false })
    expect(resolveBaselineSelection({ eventName: "push", ref: "refs/heads/main", beforeSha: before, headSha: head }, valid))
      .toEqual({ sha: before, source: "push.before", self: false })
    expect(resolveBaselineSelection({ eventName: "push", ref: "refs/heads/main", beforeSha: "0".repeat(40), headSha: head }, valid).sha).toBe(head)
    expect(resolveBaselineSelection({ eventName: "push", ref: "refs/heads/main", beforeSha: unknown, headSha: head }, valid).sha).toBe(head)
    expect(resolveBaselineSelection({ eventName: "workflow_dispatch", ref: "refs/heads/main", inputBase: prBase, headSha: head }, valid).sha).toBe(prBase)
    expect(resolveBaselineSelection({ eventName: "workflow_dispatch", ref: "refs/heads/main", headSha: head }, valid).sha).toBe(head)
    expect(resolveBaselineSelection({ eventName: "push", ref: "refs/tags/v1.0.0", headSha: head }, valid).sha).toBe(head)
    expect(() => resolveBaselineSelection({ eventName: "pull_request", ref: "refs/pull/1/merge", headSha: head }, valid)).toThrow(/pull_request.*base/i)
  })

  it("uses directed config slices instead of empty success or the full local suite", () => {
    const vitest = selectChangedTests(["vitest.config.ts"])
    expect(vitest.vitestFiles.map(entry => entry.file)).toEqual(["test/coverage-config.test.ts", "tools/ci/projects.test.ts"])
    expect(vitest.vitestFiles.length).toBeLessThan(5)
    expect(vitest.configTriggers).toEqual(["vitest.config.ts"])
    const playwright = selectChangedTests(["fixtures/rendering/playwright.config.ts"])
    expect(playwright.browserFiles).toEqual(["fixtures/rendering/tests/rendering.spec.ts"])
    expect(playwright.vitestFiles).toEqual([])
    const filtered = selectChangedTests(["vitest.config.ts"], "dom")
    expect(filtered.vitestFiles).toEqual([])
    expect(filtered.guidance.join("\n")).toContain("pnpm test:core tools/ci/projects.test.ts test/coverage-config.test.ts")
    const manifest = selectChangedTests(["tools/ci/projects.ts"])
    expect(manifest.vitestFiles.length).toBeLessThan(10)
    expect(manifest.vitestFiles.map(entry => entry.file)).not.toContain("test/editor-interruptions.test.ts")
  })

  it("prints the gate verdict and causes in the summary and counts new cases independently", () => {
    expect(finalVerdictLines([])).toEqual(["Verdict: **PASSED**"])
    const failed = finalVerdictLines(["missing shard report ci-report-core-1.json", "job browser result is cancelled"])
    expect(failed.join("\n")).toContain("Verdict: **FAILED**")
    expect(failed.join("\n")).toContain("## Gate failures")
    expect(failed.join("\n")).toContain("missing shard report ci-report-core-1.json")
    expect(failed.join("\n")).toContain("job browser result is cancelled")
    expect(newTestCount(["test/a > kept", "test/a > missing"], ["test/a > kept", "test/b > new", "test/c > new"])).toBe(2)
  })

  it("assigns every Playwright spec to exactly one browser shard and rejects an empty browser shard", () => {
    expect(BROWSER_PROJECT.shards.length).toBeGreaterThan(0)
    expect(membershipErrors(browserFiles(), [BROWSER_PROJECT])).toEqual([])
    expect(membershipErrors([], [{ name: "browser", shards: [{ id: 0, files: [] }] }]))
      .toContain("project browser shard 0 is empty")
  })

  it("allows only declared skipped tests with a reason and rejects unexpected skips", () => {
    expect(expectedSkipErrors()).toEqual([])
    expect(expectedSkipErrors([{ file: "a", test: "b", reason: " " }])).toContain("expected skip a > b needs a reason")
    const declared = { file: "fixtures/rendering/tests/editor.spec.ts", name: "captures editor screenshots in both languages, themes and widths", status: "skipped" }
    expect(expectedSkipReason(declared.file, declared.name)).toBe(EXPECTED_SKIPS[0]?.reason)
    expect(unexpectedSkipErrors([declared])).toEqual([])
    expect(unexpectedSkipErrors([{ file: "test/astro.test.ts", name: "new skipped test", status: "skipped" }]))
      .toEqual([`unexpected skipped test: ${testId("test/astro.test.ts", "new skipped test")}`])
  })

  it("compares discovered test IDs with main and runs the removal lifecycle across simulated bases", () => {
    const kept = "test/a.test.ts > kept"
    const old = "test/a.test.ts > old"
    const added = "test/a.test.ts > added"
    const explicit = [{ id: old, reason: "removed on purpose (covered elsewhere)" }]
    expect(baselineComparisonErrors([kept], [kept, added], [])).toEqual([])
    expect(baselineComparisonErrors([old, kept], [kept], []))
      .toEqual(["test missing compared to main (declare an explicit removal with reason): test/a.test.ts > old"])
    // PR against the old main and push main whose before is the old main: new declaration passes.
    expect(baselineComparisonErrors([old, kept], [kept], explicit, [])).toEqual([])
    // Next PR after merge keeps the stale declaration with no immediate cleanup: zero base, zero current.
    expect(baselineComparisonErrors([kept], [kept], explicit, explicit)).toEqual([])
    // Reintroduction keeps the dead declaration but the case exists again: stale entry must not error.
    expect(baselineComparisonErrors([kept], [kept, old], explicit, explicit)).toEqual([])
    // Removing the reintroduced case again with the same historical authorization must fail.
    expect(baselineComparisonErrors([kept, old], [kept], explicit, explicit))
      .toEqual([expect.stringContaining("historical removal authorization")])
    // A fresh reason is an explicit new authorization; a blank reason still fails.
    expect(baselineComparisonErrors([kept, old], [kept], [{ id: old, reason: "new removal reason" }], explicit)).toEqual([])
    expect(baselineComparisonErrors([kept, old], [kept], [{ id: old, reason: " " }], []))
      .toContain("removed test test/a.test.ts > old needs a reason")
    expect(baselineComparisonErrors([old, kept], [old, kept], explicit, []))
      .toContain("declared removed test still runs: test/a.test.ts > old")
    expect(REMOVED_TESTS.some(entry => !entry.reason.trim())).toBe(false)
    expect(() => parseRemovedTests('[{"id":"test/a.test.ts > old","reason":" "}]')).toThrow(/reason/)
  })

  it("allows skips only for declared conditional jobs outside their activation event", () => {
    expect(conditionalJobSkipAllowed("browser-promotion", "pull_request", "refs/pull/1/merge")).toBe(true)
    expect(conditionalJobSkipAllowed("browser-promotion", "push", "refs/heads/main")).toBe(true)
    expect(conditionalJobSkipAllowed("browser-promotion", "push", "refs/tags/v1.0.0")).toBe(false)
    expect(conditionalJobSkipAllowed("browser-promotion", "workflow_dispatch", "refs/heads/main")).toBe(false)
    expect(conditionalJobSkipAllowed("core", "pull_request", "refs/pull/1/merge")).toBe(false)
  })

  it("groups all deterministic color shards exactly once and matches the color tool constants", () => {
    expect(COLOR_COVERAGE.shards).toBe(COLOR_SHARDS)
    expect(COLOR_COVERAGE.totalColors).toBe(TOTAL_COLORS)
    expect(colorGroupErrors(COLOR_COVERAGE.groups)).toEqual([])
    const errors = colorGroupErrors([{ id: 0, shards: [0, 1, 1] }, { id: 1, shards: [] }])
    expect(errors).toContain("color group 1 is empty")
    expect(errors).toContain("color shard 1 appears in multiple CI groups")
    expect(errors).toContain("color shard 2 is missing from the CI groups")
    expect(errors).toContain("color shard 31 is missing from the CI groups")
    expect(errors).not.toContain("color shard 0 is missing from the CI groups")
  })
})
