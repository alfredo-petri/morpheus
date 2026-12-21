import { expect, it } from "vitest"
import { diffDesign } from "../src/core/index.ts"
import { deepFreeze, profiles } from "./fixtures.ts"

it("C6: returns no change for equal configurations", () => {
  expect(diffDesign(profiles, structuredClone(profiles))).toEqual({ ok: true, value: [] })
})

it("C6: lists changes in a stable order and marks those that affect the active pattern", () => {
  const after = deepFreeze({
    ...profiles,
    identity: { ...profiles.identity, radius: 8 },
    preferences: {
      editorial: { controls: { readingWidth: 64 } },
      product: { sections: { work: { variant: "grid" } }, controls: { density: "compact", previewEffects: "off" } },
      hybrid: { controls: { readingWidth: 60 } },
    },
  })
  expect(diffDesign(profiles, after)).toEqual({
    ok: true,
    value: [
      { path: ["identity", "radius"], kind: "changed", before: 6, after: 8, effective: true },
      { path: ["preferences", "editorial", "controls", "readingWidth"], kind: "changed", before: 72, after: 64, effective: true },
      { path: ["preferences", "hybrid"], kind: "added", after: { controls: { readingWidth: 60 } }, effective: false },
      { path: ["preferences", "product", "controls"], kind: "added", after: { density: "compact", previewEffects: "off" }, effective: false },
      { path: ["preferences", "product", "sections", "work", "variant"], kind: "changed", before: "bento", after: "grid", effective: false },
    ],
  })
  const switched = diffDesign(profiles, { ...after, activePattern: "product" })
  expect(switched.ok && switched.value.filter(change => change.effective).map(change => change.path.join("."))).toEqual([
    "activePattern",
    "identity.radius",
    "preferences.product.controls",
    "preferences.product.sections.work.variant",
  ])
  const removed = diffDesign(after, profiles)
  expect(removed.ok && removed.value.find(change => change.path.join(".") === "preferences.hybrid"))
    .toEqual({ path: ["preferences", "hybrid"], kind: "removed", before: { controls: { readingWidth: 60 } }, effective: false })
})

it("C6: refuses to compare different contexts or invalid data", () => {
  const admin = { ...profiles, context: { ...profiles.context, surface: "admin" } }
  expect(diffDesign(profiles, admin)).toEqual({ ok: false, errors: [{ code: "context.mismatch", path: ["context"], reason: { fields: ["surface"] } }] })
  const invalid = diffDesign(profiles, { ...profiles, script: "alert(1)" })
  expect(invalid.ok || invalid.errors.map(error => error.code)).toEqual(["schema.invalid"])
})

it("C6: requires a migration between versions and rejects versions newer than the library", () => {
  const older = { ...profiles, patterns: { ...profiles.patterns, product: "0.9.0" } }
  expect(diffDesign(older, profiles)).toEqual({
    ok: false,
    errors: [{ code: "migration.required", path: ["patterns", "product"], reason: { before: "0.9.0", after: "1.0.0" } }],
  })
  expect(diffDesign({ ...profiles, schemaVersion: 0 }, profiles)).toEqual({
    ok: false,
    errors: [{ code: "migration.required", path: ["schemaVersion"], reason: { before: 0, after: 1 } }],
  })
  expect(diffDesign(profiles, { ...profiles, schemaVersion: 2 })).toEqual({
    ok: false,
    errors: [{ code: "schema.unsupported-version", path: ["schemaVersion"], reason: { supported: [1] } }],
  })
})
