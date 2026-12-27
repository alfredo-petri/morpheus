import { globSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { COLOR_SHARDS, TOTAL_COLORS } from "../colors/run.ts"
import {
  BROWSER_PROJECT,
  COLOR_COVERAGE,
  VITEST_PROJECTS,
  colorGroupErrors,
  membershipErrors,
  type MembershipProject,
} from "./projects.ts"

const root = resolve(import.meta.dirname, "../..")
const normalize = (files: string[]) => files.map(file => file.replaceAll("\\", "/")).sort()

function vitestFiles(): string[] {
  return normalize(globSync(["test/**/*.test.ts", "test/**/*.test.tsx", "tools/**/*.test.ts"], { cwd: root }))
}

function browserFiles(): string[] {
  return normalize(globSync("fixtures/rendering/tests/**/*.spec.ts", { cwd: root }))
}

describe("test project membership guard", () => {
  it("assigns every Vitest test file to exactly one project and one shard with no empty project or shard", () => {
    expect(VITEST_PROJECTS.map(project => project.name).sort()).toEqual(["core", "docs-mcp", "dom", "postgres"])
    expect(membershipErrors(vitestFiles(), VITEST_PROJECTS)).toEqual([])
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

  it("assigns every Playwright spec to exactly one browser shard and rejects an empty browser shard", () => {
    expect(BROWSER_PROJECT.shards.length).toBeGreaterThan(0)
    expect(membershipErrors(browserFiles(), [BROWSER_PROJECT])).toEqual([])
    expect(membershipErrors([], [{ name: "browser", shards: [{ id: 0, files: [] }] }]))
      .toContain("project browser shard 0 is empty")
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
