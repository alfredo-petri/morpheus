import { spawnSync } from "node:child_process"
import { globSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"

const root = join(import.meta.dirname, "../..")

it("pins every GitHub Action by commit SHA", () => {
  const workflows = globSync(".github/workflows/*.yml", { cwd: root })
  expect(workflows.length).toBeGreaterThan(0)
  for (const file of workflows) {
    const uses = [...readFileSync(join(root, file), "utf8").matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map(match => match[1] ?? "")
    expect(uses.length, file).toBeGreaterThan(0)
    for (const action of uses) expect(action, `${file}: ${action}`).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/)
  }
})

it("runs the database tests in CI on the same pinned PostgreSQL image as the local runner (C16)", async () => {
  const { POSTGRES_IMAGE } = await import("../postgres/run.ts")
  expect(POSTGRES_IMAGE).toMatch(/^postgres:18-alpine@sha256:[0-9a-f]{64}$/)
  const workflow = readFileSync(join(root, ".github/workflows/package.yml"), "utf8")
  const images = [...workflow.matchAll(/^\s*image:\s*(\S+)/gm)].map(match => match[1])
  expect(images).toEqual([POSTGRES_IMAGE])
  expect(workflow).toMatch(/^\s*-?\s*run: pnpm test:postgres\s*$/m)
  expect(workflow).toMatch(/MORPHEUS_TEST_DATABASE_URL:/)
  expect(workflow).toContain('MORPHEUS_REHEARSAL_SDK_VERSIONS: "2.6.0,2.5.0"')
  expect(workflow).toMatch(/release:rehearse/)
})

it("type-checks the independent rendering fixture in every browser job", () => {
  const workflow = readFileSync(join(root, ".github/workflows/package.yml"), "utf8")
  const steps = [...workflow.matchAll(/working-directory: fixtures\/rendering\n\s+run: pnpm exec tsc -p \./g)]
  expect(steps).toHaveLength(2)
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
  const workflow = readFileSync(join(root, ".github/workflows/package.yml"), "utf8")
  expect(workflow).not.toMatch(/node-version: 26\s*$/m)
  expect(workflow.match(/node-version-file: \.node-version/g)).toHaveLength(4)
  const docsWorkflow = readFileSync(join(root, ".github/workflows/docs.yml"), "utf8")
  expect(docsWorkflow).toContain("node-version-file: .node-version")
  expect(docsWorkflow).toContain("fetch-depth: 0")
})
