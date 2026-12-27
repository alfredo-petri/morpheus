import { spawnSync } from "node:child_process"
import { globSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { BROWSER_PROJECT, COLOR_COVERAGE, VITEST_PROJECTS } from "../ci/projects.ts"

const root = join(import.meta.dirname, "../..")
const workflow = readFileSync(join(root, ".github/workflows/package.yml"), "utf8")

function jobBlock(name: string): string {
  const lines = workflow.split("\n")
  const start = lines.findIndex(line => line === `  ${name}:`)
  if (start < 0) throw new Error(`Missing job ${name}`)
  const end = lines.findIndex((line, index) => index > start && /^  [A-Za-z0-9_-]+:$/.test(line))
  return lines.slice(start, end < 0 ? undefined : end).join("\n")
}

it("pins every GitHub Action by commit SHA", () => {
  const workflows = globSync(".github/workflows/*.yml", { cwd: root })
  expect(workflows).toEqual([".github/workflows/package.yml"])
  for (const file of workflows) {
    const uses = [...readFileSync(join(root, file), "utf8").matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map(match => match[1] ?? "")
    expect(uses.length, file).toBeGreaterThan(0)
    for (const action of uses) expect(action, `${file}: ${action}`).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/)
  }
})

it("runs the database tests in CI on the same pinned PostgreSQL image as the local runner (C16)", async () => {
  const { POSTGRES_IMAGE } = await import("../postgres/run.ts")
  expect(POSTGRES_IMAGE).toMatch(/^postgres:18-alpine@sha256:[0-9a-f]{64}$/)
  const images = [...workflow.matchAll(/^\s*image:\s*(\S+)/gm)].map(match => match[1])
  expect(images).toEqual([POSTGRES_IMAGE, POSTGRES_IMAGE])
  expect(workflow).toContain("MORPHEUS_TEST_DATABASE_URL:")
  expect(workflow).toContain('MORPHEUS_REHEARSAL_SDK_VERSIONS: "2.6.0,2.5.0"')
  expect(workflow).toMatch(/release:rehearse/)
  expect(jobBlock("postgres")).toContain("node tools/ci/run-shard.ts postgres ${{ matrix.shard }}")
  const pkg: { scripts: Record<string, string> } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
  expect(pkg.scripts["test:postgres"]).toBe("vitest run --config vitest.postgres.config.ts")
  expect(pkg.scripts["test:postgres:docker"]).toBe("node tools/postgres/run.ts")
})

it("type-checks the independent rendering fixture in every browser job", () => {
  const steps = [...workflow.matchAll(/working-directory: fixtures\/rendering\n\s+run: pnpm exec tsc -p \./g)]
  expect(steps).toHaveLength(2)
  expect(jobBlock("browser")).toContain("run: pnpm exec tsc -p .")
  expect(jobBlock("browser-promotion")).toContain("run: pnpm exec tsc -p .")
})

it("fails the database tests without a database instead of skipping them (C16)", () => {
  const env = { ...process.env }
  delete env.MORPHEUS_TEST_DATABASE_URL
  const result = spawnSync(process.execPath, [join(root, "node_modules/vitest/vitest.mjs"), "run", "--config", "vitest.postgres.config.ts"],
    { cwd: root, env, encoding: "utf8" })
  expect(result.status).not.toBe(0)
  expect(`${result.stdout}${result.stderr}`).toContain("MORPHEUS_TEST_DATABASE_URL is not set")
}, 60_000)

it("pins the Node runtime used for measurements through .node-version", () => {
  const pinned = readFileSync(join(root, ".node-version"), "utf8").trim()
  expect(pinned).toMatch(/^26\.\d+\.\d+$/)
  expect(workflow).not.toMatch(/node-version: 26\s*$/m)
  expect(workflow.match(/node-version-file: \.node-version/g)).toHaveLength(10)
  expect(workflow.match(/fetch-depth: 0/g)).toHaveLength(10)
})

it("runs every manifest shard in fail-fast false matrices with timeouts, caches and PR cancellation", () => {
  expect(workflow).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}")
  expect(workflow).toContain("branches: [main]")
  expect(workflow).toContain('tags: ["**"]')
  expect(workflow).toContain("inputs:")
  expect(workflow).toContain("base:")
  expect(workflow).toContain("group: ${{ github.workflow }}-${{ github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number) || format('run-{0}', github.run_id) }}")
  expect(workflow).not.toMatch(/--retry|retries:/)
  const jobs = ["package", "baseline", "core", "dom", "docs", "postgres", "browser", "browser-promotion", "colors", "ci"]
  expect(globSync(".github/workflows/*.yml", { cwd: root })).toEqual([".github/workflows/package.yml"])
  for (const job of jobs) expect(jobBlock(job), job).toMatch(/^\s*timeout-minutes: \d+$/m)
  for (const project of VITEST_PROJECTS) {
    const block = jobBlock(project.job)
    expect(block, project.name).toContain("fail-fast: false")
    expect(block, project.name).toContain(`shard: [${project.shards.map(shard => shard.id).join(", ")}]`)
    expect(block, project.name).toContain(`node tools/ci/run-shard.ts ${project.name} \${{ matrix.shard }}`)
  }
  const browser = jobBlock("browser")
  expect(browser).toContain("fail-fast: false")
  expect(browser).toContain(`shard: [${BROWSER_PROJECT.shards.map(shard => shard.id).join(", ")}]`)
  expect(browser).toContain("node tools/ci/run-browser-shard.ts ${{ matrix.shard }}")
  const colors = jobBlock("colors")
  expect(colors).toContain("fail-fast: false")
  expect(colors).toContain(`group: [${COLOR_COVERAGE.groups.map(group => group.id).join(", ")}]`)
  expect(colors).toContain("node tools/ci/run-colors.ts ${{ matrix.group }}")
  expect(colors).toContain("timeout-minutes: 10")
  expect(workflow.match(/package-manager-cache: true/g)).toHaveLength(9)
  expect(workflow.match(/actions\/cache@0057852bfaa89a56745cba8c7296529d2fc39830/g)).toHaveLength(2)
  expect(workflow.match(/path: ~\/\.cache\/ms-playwright/g)).toHaveLength(2)
})

it("keeps one final ci job depending on every job and guarding results, shards and color coverage", () => {
  const ci = jobBlock("ci")
  expect(ci).toContain("if: always()")
  expect(ci).toContain("needs: [package, baseline, core, dom, docs, postgres, browser, browser-promotion, colors]")
  expect(ci).toContain("node tools/ci/final.ts")
  expect(ci).toContain("CI_NEEDS: ${{ toJSON(needs) }}")
  expect(ci).toContain("actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093")
  expect(ci).toContain("merge-multiple: true")
  expect(jobBlock("baseline")).toContain("node tools/ci/baseline.ts")
  expect(jobBlock("baseline")).toContain("CI_PR_BASE_SHA: ${{ github.event.pull_request.base.sha }}")
  expect(jobBlock("baseline")).toContain("CI_BEFORE_SHA: ${{ github.event.before }}")
  expect(jobBlock("baseline")).toContain("node tools/ci/baseline.ts --base=${{ github.sha }} --output=baseline-candidate-tests.json")
  expect(jobBlock("baseline")).toContain("name: baseline-tests")
  expect(jobBlock("baseline")).toContain("path: baseline-*.json")
  expect(jobBlock("browser-promotion")).toContain("if: github.event_name == 'workflow_dispatch' || (github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v'))")
  const jobsSection = workflow.slice(workflow.indexOf("\njobs:\n") + "\njobs:\n".length)
  const names = [...jobsSection.matchAll(/^  ([A-Za-z0-9_-]+):$/gm)].map(match => match[1])
  expect(names).toEqual(["package", "baseline", "core", "dom", "docs", "postgres", "browser", "browser-promotion", "colors", "ci"])
})

it("keeps local project commands and CI wiring aligned with the manifest", () => {
  const pkg: { scripts: Record<string, string> } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
  expect(pkg.scripts.test).toBe("vitest run --project core --project dom --project docs-mcp")
  expect(pkg.scripts["test:core"]).toBe("vitest run --project core")
  expect(pkg.scripts["test:dom"]).toBe("vitest run --project dom")
  expect(pkg.scripts["test:docs-mcp"]).toBe("vitest run --project docs-mcp")
  expect(pkg.scripts["test:changed"]).toBe("node tools/ci/changed.ts")
  expect(pkg.scripts["test:postgres:changed"]).toBe("node tools/ci/changed.ts --project=postgres")
  expect(pkg.scripts["test:browser:changed"]).toBe("node tools/ci/changed.ts --project=browser")
  const config = readFileSync(join(root, "vitest.config.ts"), "utf8")
  expect(config).toContain("VITEST_PROJECTS")
  expect(config).toContain("projectFiles(project)")
})
