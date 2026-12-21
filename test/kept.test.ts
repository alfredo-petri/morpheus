// Behaviour kept and documented in 0.3.0 (issue #2, items 7–10).
import { expect, it } from "vitest"
import type { DesignManifest, DesignResult } from "../src/core/index.ts"
import { referenceManifest, resolveDesign } from "../src/core/index.ts"
import { toCssVariables } from "../src/css/index.ts"
import { deepFreeze, input, profiles, withActive } from "./fixtures.ts"

const errors = (result: DesignResult) => (result.ok ? [] : result.errors)

it("points every contrast error at the brand and names theme and pair in the reason (item 7)", () => {
  const navy = deepFreeze({ ...profiles, identity: { ...profiles.identity, brand: { l: 0.32, c: 0.1, h: 260 } } })
  const found = errors(resolveDesign(input(navy)))
  expect(found.length).toBeGreaterThan(0)
  for (const error of found) {
    expect(error.code).toBe("contrast.insufficient")
    expect(error.path).toEqual(["identity", "brand"])
    expect(Object.keys(error.reason).sort()).toEqual(["background", "foreground", "minimum", "ratio", "theme", "use"])
  }
})

it("requires every registered pattern to cover every host section type, even when unused (item 8)", () => {
  const partial: DesignManifest = deepFreeze({
    patterns: referenceManifest.patterns.map(pattern => {
      if (pattern.id !== "editorial" || pattern.kind !== "concrete") return pattern
      const { articles: _, ...sections } = pattern.sections
      return { ...pattern, sections }
    }),
  })
  expect(errors(resolveDesign(input(withActive(profiles, "product"), { manifest: partial })))).toContainEqual(
    { code: "section.unknown", path: ["capabilities", "sections", 1, "type"], reason: { pattern: "editorial" } })
})

it("ignores fields added to a resolution by the host (item 9)", () => {
  const result = resolveDesign(input(profiles))
  if (!result.ok) throw new Error("fixture must resolve")
  expect(toCssVariables({ ...result.value, extra: true } as typeof result.value)).toEqual(toCssVariables(result.value))
})

it("stops before the configuration when the host inputs are invalid (item 10)", () => {
  const broken = deepFreeze({ patterns: [...referenceManifest.patterns, referenceManifest.patterns[0]!] })
  const found = errors(resolveDesign(input({ ...profiles, activePattern: 42 }, { manifest: broken })))
  expect(found.length).toBeGreaterThan(0)
  expect(found.every(error => error.code === "manifest.invalid")).toBe(true)
})
