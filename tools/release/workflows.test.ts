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
