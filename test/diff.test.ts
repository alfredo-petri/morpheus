import { expect, it } from "vitest"
import type { DesignManifest } from "../src/core/index.ts"
import { diffDesign, referenceManifest } from "../src/core/index.ts"
import { deepFreeze, profiles } from "./fixtures.ts"

it("C6: returns no change for equal configurations", () => {
  expect(diffDesign(profiles, structuredClone(profiles))).toEqual({ ok: true, value: [] })
})

it("ignores object keys with explicit undefined values when diffing", () => {
  const base = () => structuredClone(profiles)
  const withSectionsUndefined = { ...base(), preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 72 }, sections: undefined } } }
  const withPatternUndefined = { ...base(), preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 72 }, sections: { notes: { variant: "list", pattern: undefined } } } } }
  const withSection = { ...base(), preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 72 }, sections: { notes: { variant: "list" } } } } }
  expect(diffDesign(withSectionsUndefined, profiles)).toEqual({ ok: true, value: [] })
  expect(diffDesign(profiles, withSectionsUndefined)).toEqual({ ok: true, value: [] })
  expect(diffDesign(withPatternUndefined, withSection)).toEqual({ ok: true, value: [] })
  expect(diffDesign(withSection, withPatternUndefined)).toEqual({ ok: true, value: [] })
  const changed = { ...base(), preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 72 }, sections: { notes: { variant: "list", pattern: "product" } } } } }
  expect(diffDesign(withPatternUndefined, changed)).toEqual({
    ok: true,
    value: [{ path: ["preferences", "editorial", "sections", "notes", "pattern"], kind: "added", after: "product", effective: true }],
  })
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

it("F2: a whole controls object is effective only when some control is not shadowed by the Hybrid", () => {
  const withoutEditorial = deepFreeze({
    ...hybridBase,
    preferences: { product: hybridBase.preferences.product, hybrid: hybridBase.preferences.hybrid },
  })
  // The profile exists on both sides so only the whole controls object is added or removed.
  const sections = { work: { variant: "list" } }
  const plain = deepFreeze({
    ...withoutEditorial,
    preferences: { ...withoutEditorial.preferences, editorial: { sections } },
  })
  const shadowed = deepFreeze({
    ...plain,
    preferences: { ...plain.preferences, editorial: { sections, controls: { readingWidth: 72 } } },
  })
  const mixed = deepFreeze({
    ...plain,
    preferences: { ...plain.preferences, editorial: { sections, controls: { readingWidth: 72, motion: "none" } } },
  })
  const removedShadowed = diffDesign(shadowed, plain, { manifest: referenceManifest })
  expect(removedShadowed.ok && removedShadowed.value).toEqual([
    { path: ["preferences", "editorial", "controls"], kind: "removed", before: { readingWidth: 72 }, effective: false },
  ])
  const addedShadowed = diffDesign(plain, shadowed, { manifest: referenceManifest })
  expect(addedShadowed.ok && addedShadowed.value).toEqual([
    { path: ["preferences", "editorial", "controls"], kind: "added", after: { readingWidth: 72 }, effective: false },
  ])
  const removedMixed = diffDesign(mixed, plain, { manifest: referenceManifest })
  expect(removedMixed.ok && removedMixed.value).toEqual([
    { path: ["preferences", "editorial", "controls"], kind: "removed", before: { readingWidth: 72, motion: "none" }, effective: true },
  ])
  const addedMixed = diffDesign(plain, mixed, { manifest: referenceManifest })
  expect(addedMixed.ok && addedMixed.value).toEqual([
    { path: ["preferences", "editorial", "controls"], kind: "added", after: { readingWidth: 72, motion: "none" }, effective: true },
  ])
  // Without the manifest the whole controls object is suspended as before; with it, a non-shadowed control counts.
  expect(diffDesign(plain, mixed)).toMatchObject({
    ok: true, value: [{ path: ["preferences", "editorial", "controls"], kind: "added", effective: false }],
  })
  expect(diffDesign(plain, mixed, { manifest: referenceManifest })).toMatchObject({
    ok: true, value: [{ path: ["preferences", "editorial", "controls"], kind: "added", effective: true }],
  })
})

it("F2: whole profiles and section choices keep the effective rule with and without the manifest", () => {
  const withoutEditorial = deepFreeze({
    ...hybridBase,
    preferences: { product: hybridBase.preferences.product, hybrid: hybridBase.preferences.hybrid },
  })
  const withSections = deepFreeze({
    ...withoutEditorial,
    preferences: { ...withoutEditorial.preferences, editorial: { sections: { work: { variant: "list" } } } },
  })
  expect(diffDesign(withoutEditorial, withSections, { manifest: referenceManifest })).toMatchObject({
    ok: true, value: [{ path: ["preferences", "editorial"], kind: "added", effective: true }],
  })
  expect(diffDesign(withSections, withoutEditorial, { manifest: referenceManifest })).toMatchObject({
    ok: true, value: [{ path: ["preferences", "editorial"], kind: "removed", effective: true }],
  })
  expect(diffDesign(withoutEditorial, withSections)).toMatchObject({
    ok: true, value: [{ path: ["preferences", "editorial"], kind: "added", effective: false }],
  })
  // Replacing the section choices of a used source is effective; adding a whole sections object too.
  const emptyEditorial = deepFreeze({
    ...withoutEditorial,
    preferences: { ...withoutEditorial.preferences, editorial: {} },
  })
  expect(diffDesign(emptyEditorial, withSections, { manifest: referenceManifest })).toMatchObject({
    ok: true, value: [{ path: ["preferences", "editorial", "sections"], kind: "added", effective: true }],
  })
  expect(diffDesign(emptyEditorial, withSections)).toMatchObject({
    ok: true, value: [{ path: ["preferences", "editorial", "sections"], kind: "added", effective: false }],
  })
  // Replacing a Hybrid section choice (the default from the manifest) is effective in the active profile.
  const withChoice = deepFreeze({
    ...hybridBase,
    preferences: {
      ...hybridBase.preferences,
      hybrid: { ...hybridBase.preferences.hybrid, sections: { notes: { pattern: "editorial", variant: "list" } } },
    },
  })
  expect(diffDesign(hybridBase, withChoice, { manifest: referenceManifest })).toMatchObject({
    ok: true, value: [{ path: ["preferences", "hybrid", "sections"], kind: "added", effective: true }],
  })
  expect(diffDesign(hybridBase, withChoice)).toMatchObject({
    ok: true, value: [{ path: ["preferences", "hybrid", "sections"], kind: "added", effective: true }],
  })
  // An unused declared source does not count even when its whole profile is added.
  const concrete = referenceManifest.patterns.filter(pattern => pattern.kind === "concrete")
  const base = referenceManifest.patterns.find(pattern => pattern.kind === "hybrid")
  if (!base || base.kind !== "hybrid") throw new Error("reference manifest lacks the hybrid pattern")
  const heroOnly = deepFreeze<DesignManifest>({
    patterns: [...concrete, { ...base, sections: { hero: { default: { pattern: "product", variant: "showcase" } } } }],
  })
  expect(diffDesign(withoutEditorial, withSections, { manifest: heroOnly })).toMatchObject({
    ok: true, value: [{ path: ["preferences", "editorial"], kind: "added", effective: false }],
  })
})
