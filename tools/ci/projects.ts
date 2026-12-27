// Source of truth for test project membership, shards, CI matrices and local repeat commands.
// Every test file belongs to exactly one project and one shard; guards and CI reject drift.
import { readFileSync } from "node:fs"

export interface ProjectShard {
  readonly id: number
  readonly files: readonly string[]
}

export interface MembershipProject {
  readonly name: string
  readonly shards: readonly ProjectShard[]
}

export interface VitestProject extends MembershipProject {
  readonly job: string
  readonly script: string
}

export interface BrowserProject extends MembershipProject {
  readonly job: string
}

export const VITEST_PROJECTS: readonly VitestProject[] = [
  {
    name: "core",
    job: "core",
    script: "test:core",
    shards: [
      { id: 0, files: ["test/editor-interruptions.test.ts"] },
      {
        id: 1,
        files: [
          "test/astro.test.ts",
          "test/bundle.test.ts",
          "test/colors-shard.test.ts",
          "test/colors.test.ts",
          "test/compat-080.test.ts",
          "test/compat-availability.test.ts",
          "test/compat/compat.test.ts",
          "test/conformance.test.ts",
          "test/constraints.test.ts",
          "test/contrast.test.ts",
          "test/coverage-config.test.ts",
          "test/css.test.ts",
          "test/diff.test.ts",
          "test/editor-commands.test.ts",
          "test/editor-confirmations.test.ts",
          "test/editor-effects.test.ts",
          "test/editor-json.test.ts",
          "test/editor-lifecycle.test.ts",
          "test/editor-neutral.test.ts",
          "test/editor-options.test.ts",
          "test/editor-persistence.test.ts",
          "test/editor-preferences.test.ts",
          "test/editor-round1.test.ts",
          "test/editor-round2.test.ts",
          "test/editor-session.test.ts",
          "test/editor-types.test.ts",
          "test/hybrid.test.ts",
          "test/isolation.test.ts",
          "test/kept.test.ts",
          "test/migration.test.ts",
          "test/palettes.test.ts",
          "test/preset.test.ts",
          "test/preview-authorize.test.ts",
          "test/preview-compare.test.ts",
          "test/preview-entries.test.ts",
          "test/preview-load.test.ts",
          "test/publication-service.test.ts",
          "test/publication.test.ts",
          "test/reference-types.test.ts",
          "test/rendering-css.test.ts",
          "test/switching.test.ts",
          "test/tailwind.test.ts",
          "tools/ci/projects.test.ts",
          "tools/release/lib.test.ts",
          "tools/release/workflows.test.ts",
        ],
      },
    ],
  },
  {
    name: "dom",
    job: "dom",
    script: "test:dom",
    shards: [
      {
        id: 0,
        files: [
          "test/compat-react.test.ts",
          "test/preview-connect.test.ts",
          "test/preview-coordinator.test.ts",
          "test/preview-host.test.ts",
          "test/react-activity.test.ts",
          "test/react-editor-hydration.test.tsx",
          "test/react-editor-ssr.test.ts",
          "test/react-editor.test.tsx",
          "test/react-hydration.test.ts",
          "test/react-ssr.test.ts",
          "test/react.test.ts",
        ],
      },
    ],
  },
  {
    name: "docs-mcp",
    job: "docs",
    script: "test:docs-mcp",
    shards: [
      {
        id: 0,
        files: [
          "test/editor-mcp.test.ts",
          "test/identity.test.ts",
          "test/manual.test.ts",
          "test/mcp-assets.test.ts",
          "test/react-editor-internal.test.ts",
          "tools/docs-mcp/links.test.ts",
          "tools/docs-mcp/server.test.ts",
        ],
      },
    ],
  },
  {
    name: "postgres",
    job: "postgres",
    script: "test:postgres",
    shards: [
      {
        id: 0,
        files: [
          "test/postgres/concurrency.test.ts",
          "test/postgres/example.test.ts",
          "test/postgres/roles.test.ts",
        ],
      },
      {
        id: 1,
        files: [
          "test/postgres/conformance.test.ts",
          "test/postgres/numbers.test.ts",
          "test/postgres/pagination.test.ts",
          "test/postgres/schema-rename.test.ts",
          "test/postgres/schema.test.ts",
        ],
      },
    ],
  },
]

export const BROWSER_PROJECT: BrowserProject = {
  name: "browser",
  job: "browser",
  shards: [
    { id: 0, files: ["fixtures/rendering/tests/preview.spec.ts"] },
    {
      id: 1,
      files: [
        "fixtures/rendering/tests/editor.spec.ts",
        "fixtures/rendering/tests/rendering.spec.ts",
      ],
    },
  ],
}

export interface ColorGroup {
  readonly id: number
  readonly shards: readonly number[]
}

export const COLOR_COVERAGE = {
  shards: 32,
  totalColors: 0x1000000,
  groups: [
    { id: 0, shards: Array.from({ length: 16 }, (_, index) => index) },
    { id: 1, shards: Array.from({ length: 16 }, (_, index) => index + 16) },
  ] as readonly ColorGroup[],
} as const

export function vitestProject(name: string): VitestProject {
  const project = VITEST_PROJECTS.find(candidate => candidate.name === name)
  if (!project) throw new Error(`Unknown Vitest project: ${name}`)
  return project
}

export function projectShard(project: MembershipProject, shard: number): ProjectShard {
  const found = project.shards.find(candidate => candidate.id === shard)
  if (!found) throw new Error(`Unknown shard ${shard} in project ${project.name}`)
  return found
}

/** Every Vitest file in the project, in manifest order. */
export function projectFiles(project: VitestProject): string[] {
  return project.shards.flatMap(shard => [...shard.files])
}

export function ciReportName(project: string, shard: number): string {
  return `ci-report-${project}-${shard}.json`
}

export function repeatCommand(project: string, file?: string): string {
  if (project === "colors") return "pnpm test:colors --shard=0/32"
  if (project === "browser") {
    const relative = file?.replace(/^fixtures\/rendering\//, "") ?? "tests"
    return `pnpm --dir fixtures/rendering test ${relative}`
  }
  const definition = vitestProject(project)
  if (project === "postgres") return `pnpm test:postgres:docker${file ? ` ${file}` : ""}`
  return `pnpm ${definition.script}${file ? ` ${file}` : ""}`
}

/** Reject files without a project/shard, duplicate membership, stale entries and empty projects/shards. */
export function membershipErrors(allFiles: readonly string[], projects: readonly MembershipProject[]): string[] {
  const errors: string[] = []
  const known = new Set(allFiles)
  const owners = new Map<string, string[]>()
  if (projects.length === 0) errors.push("no projects defined")
  for (const project of projects) {
    if (project.shards.length === 0) errors.push(`project ${project.name} has no shards`)
    const shardIds = new Set<number>()
    for (const shard of project.shards) {
      if (shardIds.has(shard.id)) errors.push(`project ${project.name} repeats shard ${shard.id}`)
      shardIds.add(shard.id)
      if (shard.files.length === 0) errors.push(`project ${project.name} shard ${shard.id} is empty`)
      for (const file of shard.files) {
        const owner = `${project.name}/${shard.id}`
        owners.set(file, [...(owners.get(file) ?? []), owner])
        if (!known.has(file)) errors.push(`project ${project.name} shard ${shard.id} lists missing file ${file}`)
      }
    }
  }
  for (const file of allFiles) {
    const assigned = owners.get(file) ?? []
    if (assigned.length === 0) errors.push(`test file has no project: ${file}`)
    else if (assigned.length > 1) errors.push(`test file belongs to multiple project shards (${assigned.join(", ")}): ${file}`)
  }
  return errors
}


export interface ExpectedSkip {
  readonly file: string
  readonly test: string
  readonly reason: string
}

/** Conditional skips explicitly allowed; any other skipped test fails the shard and the gate. */
export const EXPECTED_SKIPS: readonly ExpectedSkip[] = [
  {
    file: "fixtures/rendering/tests/editor.spec.ts",
    test: "captures editor screenshots in both languages, themes and widths",
    reason: "Screenshot capture is opt-in; the test skips in normal CI unless MORPHEUS_CAPTURE_DIR is set.",
  },
]

export interface RemovedTest {
  readonly id: string
  readonly reason: string
}

/** Intentional removals are declared in a small JSON manifest with a reason and an authorizing cycle. */
export function parseRemovedTests(source: string, label = "removed-tests.json"): RemovedTest[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!Array.isArray(parsed)) throw new TypeError(`${label} must be a JSON array`)
  return parsed.map((entry, index): RemovedTest => {
    if (entry === null || typeof entry !== "object") throw new TypeError(`${label}[${index}] must be an object`)
    const record = entry as Record<string, unknown>
    if (typeof record.id !== "string" || record.id.trim() === "") throw new TypeError(`${label}[${index}].id must be a non-empty string`)
    if (typeof record.reason !== "string" || record.reason.trim() === "") throw new TypeError(`${label}[${index}].reason must be a non-empty string`)
    return { id: record.id, reason: record.reason }
  })
}

export function loadRemovedTests(source = readFileSync(new URL("./removed-tests.json", import.meta.url), "utf8")): RemovedTest[] {
  return parseRemovedTests(source)
}

export const REMOVED_TESTS: readonly RemovedTest[] = loadRemovedTests()

export function expectedSkipReason(file: string, test: string): string | undefined {
  return EXPECTED_SKIPS.find(skip => skip.file === file && skip.test === test)?.reason
}

export function expectedSkipErrors(skips: readonly ExpectedSkip[] = EXPECTED_SKIPS): string[] {
  const errors: string[] = []
  const seen = new Set<string>()
  for (const skip of skips) {
    const id = testId(skip.file, skip.test)
    if (!skip.file || !skip.test) errors.push("expected skip needs file and test name")
    if (!skip.reason.trim()) errors.push(`expected skip ${id} needs a reason`)
    if (seen.has(id)) errors.push(`expected skip is declared twice: ${id}`)
    seen.add(id)
  }
  return errors
}

/** Only declared conditional jobs may be skipped when their condition is inactive. */
export function conditionalJobSkipAllowed(job: string, event: string, ref: string): boolean {
  return job === "browser-promotion" && !(event === "workflow_dispatch" || (event === "push" && ref.startsWith("refs/tags/v")))
}

export function testId(file: string, name: string): string {
  return `${file} > ${name}`
}

export function newTestCount(baseline: readonly string[], current: readonly string[]): number {
  const baselineIds = new Set(baseline)
  return current.filter(id => !baselineIds.has(id)).length
}

/**
 * Compare executed test IDs with the main baseline. Additions are free. A removal passes when the
 * current declaration carries a reason and was not already an identical authorization in the base
 * (a historical authorization cannot cover a reintroduced test removed again). Stale declarations
 * are inert, so the next PR after a removal does not need immediate cleanup and no permanent
 * exception is granted.
 */
export function baselineComparisonErrors(
  baseline: readonly string[],
  current: readonly string[],
  removed: readonly RemovedTest[],
  baselineRemoved: readonly RemovedTest[] = [],
): string[] {
  const errors: string[] = []
  const baselineSet = new Set(baseline)
  const currentSet = new Set(current)
  const currentRemoved = new Map<string, RemovedTest>()
  const baselineRemovedById = new Map<string, RemovedTest>()
  for (const entry of baselineRemoved) {
    if (!baselineRemovedById.has(entry.id)) baselineRemovedById.set(entry.id, entry)
  }
  for (const entry of removed) {
    if (!entry.id.trim()) errors.push("removed test declaration needs an id")
    if (!entry.reason.trim()) errors.push(`removed test ${entry.id || "<empty>"} needs a reason`)
    if (currentRemoved.has(entry.id)) errors.push(`removed test is declared twice: ${entry.id}`)
    currentRemoved.set(entry.id, entry)
    const historical = baselineRemovedById.get(entry.id)
    const historicalSame = historical !== undefined && historical.reason === entry.reason
    // Historical identical declarations are inert when the case is present. Only a new or
    // changed declaration is invalid while the case continues to run.
    if (!historicalSame && currentSet.has(entry.id)) {
      errors.push(`declared removed test still runs: ${entry.id}`)
    }
  }
  for (const id of baselineSet) {
    if (currentSet.has(id)) continue
    const declaration = currentRemoved.get(id)
    if (!declaration) {
      errors.push(`test missing compared to main (declare an explicit removal with reason): ${id}`)
      continue
    }
    if (!declaration.reason.trim()) continue
    const historical = baselineRemovedById.get(id)
    if (historical && historical.reason === declaration.reason) {
      errors.push(`historical removal authorization does not cover a reintroduced test: ${id}`)
    }
  }
  return errors
}

export function unexpectedSkipErrors(cases: readonly { readonly file: string; readonly name: string; readonly status: string }[]): string[] {
  const errors: string[] = []
  for (const item of cases) {
    if (item.status !== "skipped") continue
    if (!expectedSkipReason(item.file, item.name)) errors.push(`unexpected skipped test: ${testId(item.file, item.name)}`)
  }
  return errors
}

export function colorGroupErrors(groups: readonly ColorGroup[], totalShards = COLOR_COVERAGE.shards): string[] {
  const errors: string[] = []
  const seen = new Map<number, number>()
  if (groups.length === 0) errors.push("no color groups defined")
  for (const group of groups) {
    if (group.shards.length === 0) errors.push(`color group ${group.id} is empty`)
    for (const shard of group.shards) {
      if (!Number.isInteger(shard) || shard < 0 || shard >= totalShards) {
        errors.push(`color group ${group.id} has invalid shard ${shard}`)
        continue
      }
      seen.set(shard, (seen.get(shard) ?? 0) + 1)
    }
  }
  for (let shard = 0; shard < totalShards; shard++) {
    const count = seen.get(shard) ?? 0
    if (count === 0) errors.push(`color shard ${shard} is missing from the CI groups`)
    else if (count > 1) errors.push(`color shard ${shard} appears in multiple CI groups`)
  }
  return errors
}
