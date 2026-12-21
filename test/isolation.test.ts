import { expect, it } from "vitest"
import type { DesignConfig, DesignContext, DesignResolution, DesignResult, Surface } from "../src/core/index.ts"
import { resolveDesign } from "../src/core/index.ts"
import { deepFreeze, input, profiles } from "./fixtures.ts"

function ok(result: DesignResult): DesignResolution {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

const keys: DesignContext[] = ["acme", "globex"].flatMap(organization =>
  (["public", "admin"] as Surface[]).map(surface => ({ organization, surface })))

/** Same section IDs everywhere; each key has its own brand, pattern and choices. */
const configs = keys.map((context, index): DesignConfig => deepFreeze({
  ...profiles,
  context,
  activePattern: index % 2 === 0 ? "editorial" : "product",
  identity: { ...profiles.identity, brand: { l: 0.5, c: 0.12, h: 40 + index * 70 } },
  preferences: {
    editorial: { controls: { readingWidth: 60 + index } },
    product: { sections: { work: { variant: index < 2 ? "bento" : "grid" } } },
  },
}))

it("resolves interleaved organizations and surfaces independently and repeatably", () => {
  const snapshot = structuredClone(configs)
  const first = configs.map((config, index) => ok(resolveDesign(input(config, { context: keys[index]! }))))
  const second = [...configs.keys()].reverse().map(index =>
    ok(resolveDesign(input(configs[index], { context: keys[index]! }))))
  expect(second.reverse()).toEqual(first)
  expect(configs).toEqual(snapshot)

  first.forEach((resolution, index) => {
    expect(resolution.context).toEqual(keys[index])
    expect(resolution.identity).toEqual(configs[index]?.identity)
    expect(resolution.identity).not.toBe(configs[index]?.identity)
  })
  expect(first[0]?.controls.readingWidth).toMatchObject({ value: 60 })
  expect(first[2]?.controls.readingWidth).toMatchObject({ value: 62 })
  expect(first[1]?.sections.find(section => section.id === "work")?.variant).toBe("bento")
  expect(first[3]?.sections.find(section => section.id === "work")?.variant).toBe("grid")
  expect(new Set(first.map(resolution => resolution.tokens.color.light.brand.$value.hex)).size).toBe(4)
})

it("refuses a configuration from any other organization or surface, never falling back", () => {
  const [acmePublic] = configs
  for (const context of keys.slice(1)) {
    const result = resolveDesign(input(acmePublic, { context }))
    expect(result).toEqual({
      ok: false,
      errors: [{ code: "context.mismatch", path: ["context"], reason: { fields: expect.any(Array) } }],
    })
  }
  const surface = resolveDesign(input(acmePublic, { context: { organization: "acme", surface: "admin" } }))
  expect(!surface.ok && surface.errors[0]?.reason).toEqual({ fields: ["surface"] })
  const organization = resolveDesign(input(acmePublic, { context: { organization: "globex", surface: "public" } }))
  expect(!organization.ok && organization.errors[0]?.reason).toEqual({ fields: ["organization"] })
})

it("rejects an invalid trusted context and unsupported versions", () => {
  const bad = resolveDesign(input(profiles, { context: { organization: "", surface: "public" } }))
  expect(!bad.ok && bad.errors).toContainEqual(expect.objectContaining({ code: "context.invalid", path: ["context", "organization"] }))
  const outdated = resolveDesign(input({ ...profiles, patterns: { ...profiles.patterns, product: "0.9.0" } }))
  expect(!outdated.ok && outdated.errors).toEqual([
    { code: "pattern.version-mismatch", path: ["patterns", "product"], reason: { expected: "1.0.0" } },
  ])
  const missing = resolveDesign(input({ ...profiles, patterns: { editorial: "1.0.0" } }))
  expect(!missing.ok && missing.errors).toContainEqual(
    expect.objectContaining({ code: "pattern.version-mismatch", path: ["patterns", "product"] }),
  )
  const future = resolveDesign(input({ ...profiles, schemaVersion: 2 }))
  expect(!future.ok && future.errors[0]?.code).toBe("schema.unsupported-version")
})
