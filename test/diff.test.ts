import { expect, it } from "vitest"
import type { DesignManifest } from "../src/core/index.ts"
import { diffDesign, referenceManifest } from "../src/core/index.ts"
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

const hybridBase = deepFreeze({
  ...profiles,
  activePattern: "hybrid",
  patterns: { ...profiles.patterns, hybrid: "1.0.0" },
  preferences: {
    editorial: { controls: { readingWidth: 72, motion: "subtle" } },
    product: { controls: { density: "comfortable", previewEffects: "on" }, sections: { work: { variant: "grid" } } },
    hybrid: { controls: { readingWidth: 64 } },
  },
})
const hybridAfter = deepFreeze({
  ...hybridBase,
  identity: { ...hybridBase.identity, radius: 8 },
  preferences: {
    editorial: { controls: { readingWidth: 70, motion: "none" } },
    product: { controls: { density: "compact", previewEffects: "off" }, sections: { work: { variant: "bento" } } },
    hybrid: { controls: { readingWidth: 60 } },
  },
})

function effectivePaths(options?: { manifest: DesignManifest }) {
  const result = options ? diffDesign(hybridBase, hybridAfter, options) : diffDesign(hybridBase, hybridAfter)
  return (result.ok ? result.value : []).filter(change => change.effective).map(change => change.path.join("."))
}

it("F2: without a manifest, an active Hybrid keeps the previous rule for effective", () => {
  expect(effectivePaths()).toEqual(["identity.radius", "preferences.hybrid.controls.readingWidth"])
})

it("F2: with a manifest, an active Hybrid marks the profiles of the sources used by its sections", () => {
  // Reference manifest: articles default to editorial, so editorial and product are both used.
  expect(effectivePaths({ manifest: referenceManifest })).toEqual([
    "identity.radius",
    "preferences.editorial.controls.motion",
    "preferences.hybrid.controls.readingWidth",
    "preferences.product.controls.density",
    "preferences.product.controls.previewEffects",
    "preferences.product.sections.work.variant",
  ])
})

it("F2: with a manifest, unused sources and controls shared with the Hybrid are not effective", () => {
  const concrete = referenceManifest.patterns.filter(pattern => pattern.kind === "concrete")
  const base = referenceManifest.patterns.find(pattern => pattern.kind === "hybrid")
  if (!base || base.kind !== "hybrid") throw new Error("reference manifest lacks the hybrid pattern")
  // Only the hero section is used, from product; the Hybrid also defines density and readingWidth.
  const heroOnly = deepFreeze<DesignManifest>({
    patterns: [...concrete, {
      ...base,
      controls: {
        ...base.controls,
        density: { kind: "choice", values: ["comfortable", "compact"], default: "comfortable" },
        previewEffects: { kind: "choice", values: ["on", "off"], default: "on" },
      },
      sections: { hero: { default: { pattern: "product", variant: "showcase" } } },
    }],
  })
  expect(effectivePaths({ manifest: heroOnly })).toEqual([
    "identity.radius",
    "preferences.hybrid.controls.readingWidth",
    "preferences.product.sections.work.variant",
  ])
  // An explicit Hybrid section choice makes editorial used even when the defaults do not name it.
  const chosen = deepFreeze({
    ...hybridBase,
    preferences: { ...hybridBase.preferences, hybrid: { ...hybridBase.preferences.hybrid, sections: { notes: { pattern: "editorial", variant: "list" } } } },
  })
  const chosenAfter = deepFreeze({
    ...hybridAfter,
    preferences: { ...hybridAfter.preferences, hybrid: { ...hybridAfter.preferences.hybrid, sections: { notes: { pattern: "editorial", variant: "list" } } } },
  })
  const result = diffDesign(chosen, chosenAfter, { manifest: heroOnly })
  expect(result.ok && result.value.filter(change => change.effective).map(change => change.path.join("."))).toEqual([
    "identity.radius",
    "preferences.editorial.controls.motion",
    "preferences.hybrid.controls.readingWidth",
    "preferences.product.sections.work.variant",
  ])
})
