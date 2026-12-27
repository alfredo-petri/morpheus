import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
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
  projectFiles,
  testId,
  unexpectedSkipErrors,
  type MembershipProject,
} from "./projects.ts"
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

  it("compares discovered test IDs with main: additions pass, removals need an explicit reason", () => {
    const baseline = ["test/a.test.ts > old", "test/a.test.ts > kept"]
    expect(baselineComparisonErrors(baseline, [...baseline, "test/a.test.ts > added"], [])).toEqual([])
    expect(baselineComparisonErrors(baseline, ["test/a.test.ts > kept"], []))
      .toEqual(["test missing compared to main (declare an explicit removal with reason): test/a.test.ts > old"])
    const explicit = [{ id: "test/a.test.ts > old", reason: "removed on purpose (covered elsewhere)" }]
    expect(baselineComparisonErrors(baseline, ["test/a.test.ts > kept"], explicit)).toEqual([])
    expect(baselineComparisonErrors(baseline, baseline, explicit)).toContain("declared removed test still runs: test/a.test.ts > old")
    expect(baselineComparisonErrors(baseline, baseline, [{ id: "test/a.test.ts > old", reason: "" }]))
      .toContain("removed test test/a.test.ts > old needs a reason")
    expect(REMOVED_TESTS).toEqual([])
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
