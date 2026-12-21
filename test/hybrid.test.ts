import { expect, it } from "vitest"
import type { DesignConfig, DesignResolution, DesignResult, HostCapabilities } from "../src/core/index.ts"
import { resolveDesign } from "../src/core/index.ts"
import { capabilities, deepFreeze, input, profiles, withActive } from "./fixtures.ts"

/** Host-owned page: IDs, order, texts and translations never pass through the core. */
const page = deepFreeze([
  { id: "intro", type: "hero", text: { en: "Hello", pt: "Olá" } },
  { id: "notes", type: "articles", text: { en: "Notes", pt: "Notas" } },
  { id: "work", type: "projects", text: { en: "Work", pt: "Trabalho" } },
])

const mixed: DesignConfig = deepFreeze({
  ...profiles,
  activePattern: "hybrid",
  patterns: { ...profiles.patterns, hybrid: "1.0.0" },
  preferences: {
    ...profiles.preferences,
    hybrid: {
      controls: { readingWidth: 64 },
      sections: {
        intro: { pattern: "product", variant: "text" },
        notes: { pattern: "editorial", variant: "list" },
        work: { pattern: "product", variant: "bento" },
      },
    },
  },
})

function ok(result: DesignResult): DesignResolution {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

function render(resolution: DesignResolution) {
  return page.map(section => {
    const resolved = resolution.sections.find(item => item.id === section.id)
    return { ...section, pattern: resolved?.pattern, variant: resolved?.variant }
  })
}

it("combines Product hero, Editorial articles and bento projects under one identity", () => {
  const hybrid = ok(resolveDesign(input(mixed)))
  expect(hybrid.pattern).toEqual({ id: "hybrid", version: "1.0.0" })
  expect(hybrid.sections).toEqual([
    { id: "intro", type: "hero", pattern: "product", variant: "text" },
    { id: "notes", type: "articles", pattern: "editorial", variant: "list" },
    { id: "work", type: "projects", pattern: "product", variant: "bento" },
  ])
  expect(Object.keys(hybrid.controls)).toEqual(["readingWidth"])
  expect(hybrid.controls.readingWidth).toMatchObject({ value: 64, source: "preference" })

  const editorial = ok(resolveDesign(input(withActive(mixed, "editorial"))))
  expect(hybrid.tokens).toEqual(editorial.tokens)
  expect(hybrid.suspended).toEqual(expect.arrayContaining([
    { pattern: "editorial", kind: "control", id: "readingWidth" },
    { pattern: "product", kind: "section", id: "work" },
  ]))

  const rendered = render(hybrid)
  expect(rendered.map(({ id, text }) => ({ id, text }))).toEqual(page.map(({ id, text }) => ({ id, text })))
  expect(rendered.map(section => section.variant)).toEqual(["text", "list", "bento"])
})

it("restores the mixed composition after visiting Editorial", () => {
  const first = ok(resolveDesign(input(mixed)))
  const editorial = ok(resolveDesign(input(withActive(mixed, "editorial"))))
  expect(editorial.sections.map(section => section.variant)).toEqual(["typographic", "list", "list"])
  expect(editorial.suspended).toEqual(expect.arrayContaining([
    { pattern: "hybrid", kind: "section", id: "intro" },
    { pattern: "hybrid", kind: "section", id: "work" },
  ]))
  expect(ok(resolveDesign(input(withActive(mixed, "hybrid"))))).toEqual(first)
})

it("keeps the shared identity in Hybrid: Editorial sections do not apply Editorial identity limits", () => {
  const wide = { ...mixed, identity: { ...mixed.identity, radius: 24 } }
  const hybrid = ok(resolveDesign(input(wide)))
  expect(hybrid.sections.find(section => section.id === "notes")).toMatchObject({ pattern: "editorial", variant: "list" })
  expect(hybrid.tokens.radius.$value.value).toBe(24)
  const editorial = resolveDesign(input(withActive(wide, "editorial")))
  expect(!editorial.ok && editorial.errors).toContainEqual(expect.objectContaining({ code: "identity.incompatible", path: ["identity", "radius"] }))
})

it("uses the hybrid defaults for sections without a choice", () => {
  const config = { ...mixed, preferences: { hybrid: {} } }
  expect(ok(resolveDesign(input(config))).sections.map(({ pattern, variant }) => [pattern, variant])).toEqual([
    ["product", "showcase"],
    ["editorial", "list"],
    ["product", "grid"],
  ])
})

it("rejects cycles, missing sources and variants the source or renderer does not offer", () => {
  const narrow: HostCapabilities = deepFreeze({ ...capabilities, renderers: { ...capabilities.renderers, articles: ["list"] } })
  const config = {
    ...mixed,
    preferences: {
      hybrid: {
        sections: {
          intro: { pattern: "hybrid", variant: "showcase" },
          notes: { pattern: "product", variant: "cards" },
          work: { pattern: "editorial", variant: "bento" },
        },
      },
    },
  }
  const result = resolveDesign(input(config, { capabilities: narrow }))
  expect(result.ok).toBe(false)
  if (result.ok) return
  const at = (id: string, field: string) => ["preferences", "hybrid", "sections", id, field]
  expect(result.errors).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: "hybrid.cycle", path: at("intro", "pattern") }),
    expect.objectContaining({ code: "variant.unsupported", path: at("notes", "variant") }),
    expect.objectContaining({ code: "variant.not-allowed", path: at("work", "variant") }),
  ]))

  const missing = { ...mixed, preferences: { hybrid: { sections: { work: { variant: "bento" } } } } }
  const failed = resolveDesign(input(missing))
  expect(failed.ok || failed.errors).toContainEqual(
    expect.objectContaining({ code: "schema.invalid", path: at("work", "pattern") }),
  )
})

it("requires the version of a source named only in an inactive Hybrid profile (issue #2, item 3)", () => {
  const config = deepFreeze({
    ...profiles,
    activePattern: "editorial",
    patterns: { editorial: "1.0.0", hybrid: "1.0.0" },
    preferences: {
      editorial: { controls: { readingWidth: 72 } },
      hybrid: { sections: { work: { pattern: "product", variant: "bento" } } },
    },
  })
  const result = resolveDesign(input(config))
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.errors).toEqual([
    { code: "pattern.version-mismatch", path: ["patterns", "product"], reason: { expected: "1.0.0", issue: "missing" } },
  ])
})
