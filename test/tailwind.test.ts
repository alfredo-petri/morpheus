import { describe, expect, expectTypeOf, it } from "vitest"
import { referenceManifest } from "../src/core/index.ts"
import type { DesignManifest, ResolvedSection } from "../src/core/index.ts"
import type { VariantClassMap, VariantClasses } from "../src/tailwind/index.ts"
import { defineVariantClasses, variantClass } from "../src/tailwind/index.ts"

const manifest = {
  patterns: [
    {
      kind: "concrete",
      id: "alpha",
      version: "1.0.0",
      controls: {},
      constraints: [],
      sections: {
        hero: { variants: ["one", "two"], default: "one" },
        articles: { variants: ["list"], default: "list" },
      },
    },
    {
      kind: "concrete",
      id: "beta",
      version: "1.0.0",
      controls: {},
      constraints: [],
      sections: {
        hero: { variants: ["showcase"], default: "showcase" },
        articles: { variants: ["cards", "list"], default: "cards" },
      },
    },
    {
      kind: "hybrid",
      id: "mixed",
      version: "1.0.0",
      sources: ["alpha", "beta"],
      controls: {},
      constraints: [],
      sections: {
        hero: { default: { pattern: "beta", variant: "showcase" } },
        articles: { default: { pattern: "alpha", variant: "list" } },
      },
    },
  ],
} as const satisfies DesignManifest

const classes = defineVariantClasses(manifest, {
  hero: { one: "hero-one", two: "hero-two", showcase: "hero-showcase" },
  articles: { list: "articles-list", cards: "articles-cards" },
})

const hero: ResolvedSection = { id: "intro", type: "hero", pattern: "alpha", variant: "two" }

describe("defineVariantClasses", () => {
  it("accepts a complete literal manifest map and resolves a section variant", () => {
    expect(variantClass(classes, hero)).toBe("hero-two")
    expect(variantClass(classes, { id: "notes", type: "articles", pattern: "beta", variant: "cards" })).toBe("articles-cards")
    expect(Object.isFrozen(classes)).toBe(true)
    expect(variantClass(classes, { id: "notes", type: "articles", pattern: "alpha", variant: "list" })).toBe("articles-list")
  })

  it("refuses unknown variants and section types at runtime", () => {
    expect(() => variantClass(classes, { id: "x", type: "hero", pattern: "alpha", variant: "missing" })).toThrow(TypeError)
    expect(() => variantClass(classes, { id: "x", type: "footer", pattern: "alpha", variant: "one" })).toThrow(TypeError)
  })

  it("refuses incomplete, unknown and malformed maps at runtime", () => {
    const runtime = manifest as DesignManifest
    expect(() => defineVariantClasses(runtime as never, {
      hero: { one: "a", two: "b", showcase: "c" },
      articles: { list: "d" } as never,
    } as never)).toThrow(TypeError)
    expect(() => defineVariantClasses(runtime as never, {
      hero: { one: "a", two: "b", showcase: "c", extra: "x" },
      articles: { list: "d", cards: "e" },
    } as never)).toThrow(TypeError)
    expect(() => defineVariantClasses(runtime as never, {
      hero: { one: "a", two: "b", showcase: "c" },
      articles: { list: "d", cards: "e" },
      footer: { x: "y" },
    } as never)).toThrow(TypeError)
    expect(() => defineVariantClasses(runtime as never, {
      hero: { one: 1, two: "b", showcase: "c" },
      articles: { list: "d", cards: "e" },
    } as never)).toThrow(TypeError)
    expect(() => defineVariantClasses(runtime as never, null as never)).toThrow(TypeError)
  })

  it("rejects incomplete or unknown variant maps at the type level", () => {
    const typeChecks = () => {
      defineVariantClasses(manifest, {
        // @ts-expect-error every variant of every section type is required
        hero: { one: "a", two: "b" },
        articles: { list: "c", cards: "d" },
      })
      defineVariantClasses(manifest, {
        // @ts-expect-error unknown variant names are rejected
        hero: { one: "a", two: "b", showcase: "c", extra: "x" },
        articles: { list: "d", cards: "e" },
      })
      defineVariantClasses(manifest, {
        hero: { one: "a", two: "b", showcase: "c" },
        articles: { list: "d", cards: "e" },
        // @ts-expect-error unknown section types are rejected
        footer: { x: "y" },
      })
      // @ts-expect-error a widened manifest does not derive literal variant types
      defineVariantClasses(manifest as DesignManifest, {
        hero: { one: "a", two: "b", showcase: "c" },
        articles: { list: "d", cards: "e" },
      })
    }
    void typeChecks
    expectTypeOf<VariantClassMap<typeof manifest>>().toMatchTypeOf<Readonly<Record<string, Readonly<Record<string, string>>>>>
    expectTypeOf(classes).toMatchTypeOf<VariantClasses>()
  })
})

it("accepts the literal referenceManifest in defineVariantClasses", () => {
  const referenceClasses = defineVariantClasses(referenceManifest, {
    hero: { typographic: "hero-typographic", showcase: "hero-showcase", text: "hero-text" },
    articles: { list: "articles-list", cards: "articles-cards" },
    projects: { list: "projects-list", grid: "projects-grid", bento: "projects-bento" },
  })
  expect(variantClass(referenceClasses, { id: "intro", type: "hero", pattern: "editorial", variant: "typographic" })).toBe("hero-typographic")
  expect(variantClass(referenceClasses, { id: "work", type: "projects", pattern: "product", variant: "bento" })).toBe("projects-bento")
})
