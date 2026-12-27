// Pure local change selection: run changed test files or directed slices for changed config/manifests.
import { BROWSER_PROJECT, VITEST_PROJECTS, projectFiles } from "./projects.ts"

export interface ConfigSlice {
  readonly path: string
  readonly reason: string
  readonly vitest?: readonly string[]
  readonly browser?: readonly string[]
}

export const CONFIG_SLICES: readonly ConfigSlice[] = [
  {
    path: "vitest.config.ts",
    reason: "root Vitest projects configuration",
    vitest: ["tools/ci/projects.test.ts", "test/coverage-config.test.ts"],
  },
  {
    path: "vitest.postgres.config.ts",
    reason: "PostgreSQL Vitest configuration",
    vitest: ["tools/ci/projects.test.ts", "test/coverage-config.test.ts"],
  },
  {
    path: "fixtures/rendering/playwright.config.ts",
    reason: "Playwright fixture configuration",
    browser: ["fixtures/rendering/tests/rendering.spec.ts"],
  },
  {
    path: ".github/workflows/package.yml",
    reason: "CI workflow and final gate",
    vitest: ["tools/release/workflows.test.ts", "tools/ci/projects.test.ts"],
  },
  {
    path: "package.json",
    reason: "package scripts used by local and CI commands",
    vitest: ["tools/release/workflows.test.ts", "tools/ci/projects.test.ts"],
  },
  {
    path: "tools/ci/projects.ts",
    reason: "project and shard manifest",
    vitest: ["tools/ci/projects.test.ts", "tools/release/workflows.test.ts"],
  },
  {
    path: "tools/ci/removed-tests.json",
    reason: "declared removals manifest",
    vitest: ["tools/ci/projects.test.ts"],
  },
  {
    path: "tools/ci/baseline.ts",
    reason: "baseline discovery script",
    vitest: ["tools/ci/projects.test.ts"],
  },
  {
    path: "tools/ci/baseline-logic.ts",
    reason: "baseline discovery rules",
    vitest: ["tools/ci/projects.test.ts"],
  },
  {
    path: "tools/ci/changed.ts",
    reason: "local changed-test selector",
    vitest: ["tools/ci/projects.test.ts"],
  },
  {
    path: "tools/ci/changed-logic.ts",
    reason: "local changed-test slice rules",
    vitest: ["tools/ci/projects.test.ts"],
  },
  {
    path: "tools/ci/dependencies.ts",
    reason: "indirect dependency classifier",
    vitest: ["tools/ci/projects.test.ts"],
  },
  {
    path: "tools/ci/final.ts",
    reason: "final CI gate",
    vitest: ["tools/ci/projects.test.ts"],
  },
  {
    path: "tools/ci/report.ts",
    reason: "CI summary and verdict formatting",
    vitest: ["tools/ci/projects.test.ts"],
  },
  {
    path: "tools/ci/playwright.ts",
    reason: "Playwright report parsing",
    vitest: ["tools/ci/projects.test.ts"],
  },
  {
    path: "tools/ci/run-shard.ts",
    reason: "Vitest shard runner",
    vitest: ["tools/ci/projects.test.ts"],
  },
  {
    path: "tools/ci/run-browser-shard.ts",
    reason: "Playwright shard runner",
    vitest: ["tools/ci/projects.test.ts"],
  },
  {
    path: "tools/ci/run-colors.ts",
    reason: "color group runner",
    vitest: ["tools/ci/projects.test.ts"],
  },
]

export interface ChangedTestSelection {
  readonly vitestFiles: { readonly project: string; readonly file: string }[]
  readonly browserFiles: readonly string[]
  readonly configTriggers: readonly string[]
  readonly guidance: readonly string[]
}

export function selectChangedTests(changedPaths: readonly string[], filter?: string): ChangedTestSelection {
  const changed = new Set(changedPaths.map(path => path.replaceAll("\\", "/")))
  const owners = new Map<string, string>()
  for (const project of VITEST_PROJECTS) {
    for (const file of projectFiles(project)) owners.set(file, project.name)
  }
  const browserFiles = new Set(BROWSER_PROJECT.shards.flatMap(shard => [...shard.files]))
  const vitestResult = new Map<string, string>()
  const browserResult = new Set<string>()
  for (const file of changed) {
    if (owners.has(file)) vitestResult.set(file, owners.get(file) as string)
    else if (browserFiles.has(file)) browserResult.add(file)
  }
  const configTriggers: string[] = []
  for (const path of changed) {
    const slice = CONFIG_SLICES.find(candidate => candidate.path === path)
    if (!slice) continue
    configTriggers.push(path)
    for (const file of slice.vitest ?? []) {
      if (owners.has(file)) vitestResult.set(file, owners.get(file) as string)
    }
    for (const file of slice.browser ?? []) {
      if (browserFiles.has(file)) browserResult.add(file)
    }
  }
  const vitestFiles = [...vitestResult.entries()]
    .filter(([, project]) => !filter || filter === project)
    .map(([file, project]) => ({ project, file }))
    .sort((left, right) => left.project.localeCompare(right.project) || left.file.localeCompare(right.file))
  const selectedBrowser = [...browserResult].filter(() => !filter || filter === "browser").sort()
  const guidance: string[] = []
  if (configTriggers.length > 0 && vitestFiles.length === 0 && selectedBrowser.length === 0) {
    const byProject = new Map<string, Set<string>>()
    const browserCommands = new Set<string>()
    for (const path of configTriggers) {
      const slice = CONFIG_SLICES.find(candidate => candidate.path === path)
      if (!slice) continue
      for (const file of slice.vitest ?? []) {
        const project = owners.get(file)
        if (!project) continue
        const files = byProject.get(project) ?? new Set<string>()
        files.add(file)
        byProject.set(project, files)
      }
      for (const file of slice.browser ?? []) {
        browserCommands.add(`pnpm --dir fixtures/rendering test ${file.replace(/^fixtures\/rendering\//, "")}`)
      }
    }
    const commands = [
      ...[...byProject].map(([project, files]) =>
        `pnpm ${project === "postgres" ? "test:postgres:docker" : `test:${project}`} ${[...files].join(" ")}`),
      ...browserCommands,
    ]
    guidance.push(
      `Config/manifest changed (${configTriggers.join(", ")}) but no test slice matched${filter ? ` project ${filter}` : ""}.`,
      "Run an explicit directed command instead of the full suite, for example:",
      ...commands.map(command => `  ${command}`),
    )
  }
  return { vitestFiles, browserFiles: selectedBrowser, configTriggers: configTriggers.sort(), guidance }
}
