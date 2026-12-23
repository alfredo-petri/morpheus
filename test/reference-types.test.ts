import { expect, it } from "vitest"
import { referenceManifest, referenceManifestLiteral, type DesignManifest, type ResolvedSection } from "../src/core/index.ts"
import { defineVariantClasses, variantClass } from "../src/tailwind/index.ts"

const reassigned: DesignManifest = referenceManifest

function withDefault(manifest: DesignManifest = referenceManifest): DesignManifest {
  return manifest
}

function indexedByString(section: string, control: string) {
  const pattern = referenceManifest.patterns[0]
  if (!pattern || pattern.kind !== "concrete") return undefined
  return { section: pattern.sections[section], control: pattern.controls[control] }
}

it("referenceManifest works for reassignment, default values and string indexing", () => {
  expect(reassigned).toBe(referenceManifest)
  expect(withDefault()).toBe(referenceManifest)
  expect(indexedByString("hero", "readingWidth")).toEqual({
    section: { variants: ["typographic"], default: "typographic" },
    control: { kind: "range", min: 56, max: 80, step: 1, unit: "ch", default: 68 },
  })
  expect(indexedByString("missing", "missing")).toEqual({ section: undefined, control: undefined })
})

it("offers a literal reference manifest for variant classes while keeping the wide export", () => {
  const classes = defineVariantClasses(referenceManifestLiteral, {
    hero: { typographic: "hero-editorial", showcase: "hero-showcase", text: "hero-text" },
    articles: { list: "articles-list", cards: "articles-cards" },
    projects: { list: "projects-list", grid: "projects-grid", bento: "projects-bento" },
  })
  const section: ResolvedSection = { id: "work", type: "projects", pattern: "product", variant: "bento" }
  expect(variantClass(classes, section)).toBe("projects-bento")
  expect(referenceManifestLiteral).toBe(referenceManifest)
  expect(Object.isFrozen(referenceManifestLiteral)).toBe(true)
  // The literal also keeps the pattern identifiers and versions as literal types.
  const literal: "editorial" | "product" | "hybrid" = referenceManifestLiteral.patterns[0].id
  expect(literal).toBe("editorial")
  // The current export stays wide: it still needs a literal copy for defineVariantClasses.
  const widened = () => {
    // @ts-expect-error referenceManifest is DesignManifest, not a literal
    return defineVariantClasses(referenceManifest, {
      hero: { typographic: "a", showcase: "b", text: "c" },
      articles: { list: "d", cards: "e" },
      projects: { list: "f", grid: "g", bento: "h" },
    })
  }
  expect(widened).toBeDefined()
})
