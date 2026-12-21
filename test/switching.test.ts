import { expect, it } from "vitest"
import type { DesignResolution, DesignResult } from "../src/core/index.ts"
import { resolveDesign } from "../src/core/index.ts"
import { input, profiles, withActive } from "./fixtures.ts"

function ok(result: DesignResult): DesignResolution {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

const variant = (resolution: DesignResolution, id: string) =>
  resolution.sections.find(section => section.id === id)?.variant

it("switches Editorial → Product → Editorial restoring inactive preferences and identity", () => {
  const before = structuredClone(profiles)
  const editorial = ok(resolveDesign(input(profiles)))
  expect(editorial.pattern).toEqual({ id: "editorial", version: "1.0.0" })
  expect(editorial.controls.readingWidth).toMatchObject({ value: 72, source: "preference" })
  expect(variant(editorial, "work")).toBe("list")
  expect(editorial.suspended).toContainEqual({ pattern: "product", kind: "section", id: "work" })

  const product = ok(resolveDesign(input(withActive(profiles, "product"))))
  expect(variant(product, "work")).toBe("bento")
  expect(product.controls).not.toHaveProperty("readingWidth")
  expect(product.suspended).toContainEqual({ pattern: "editorial", kind: "control", id: "readingWidth" })
  expect(product.identity).toEqual(editorial.identity)
  expect(product.tokens).toEqual(editorial.tokens)

  const back = ok(resolveDesign(input(withActive(profiles, "editorial"))))
  expect(back.controls).toEqual(editorial.controls)
  expect(back.tokens).toEqual(editorial.tokens)
  expect(back.sections).toEqual(editorial.sections)
  expect(back).toEqual(editorial)
  expect(profiles).toEqual(before)

  const again = ok(resolveDesign(input(withActive(profiles, "product"))))
  expect(variant(again, "work")).toBe("bento")
  expect(again).toEqual(product)
})

it("refuses bento requested in the Editorial profile instead of correcting it", () => {
  const config = {
    ...profiles,
    preferences: { ...profiles.preferences, editorial: { sections: { work: { variant: "bento" } } } },
  }
  const result = resolveDesign(input(config))
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.errors).toContainEqual(expect.objectContaining({
    code: "variant.not-allowed",
    path: ["preferences", "editorial", "sections", "work", "variant"],
  }))
  expect(result).not.toHaveProperty("value")
})
