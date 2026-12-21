import { expect, it } from "vitest"
import type { DesignManifest, MigrationLoss, MigrationRegistry } from "../src/core/index.ts"
import { applyMigration, planMigration, referenceManifest, resolveDesign } from "../src/core/index.ts"
import { deepFreeze, input, profiles } from "./fixtures.ts"

/** Fictitious future: Product 2.0.0 is registered; stored data still names Product 1.0.0. */
const manifest: DesignManifest = deepFreeze({
  patterns: referenceManifest.patterns.map(pattern => (pattern.id === "product" ? { ...pattern, version: "2.0.0" } : pattern)),
})

const migrations = deepFreeze<MigrationRegistry>({
  patterns: [
    { pattern: "product", from: "1.0.0", to: "1.1.0", steps: [{ op: "renameControl", from: "dense", to: "density" }, { op: "mapControlValue", control: "density", from: "yes", to: "comfortable" }] },
    { pattern: "product", from: "1.1.0", to: "2.0.0", steps: [{ op: "mapVariant", from: "masonry", to: "bento" }] },
    { pattern: "editorial", from: "0.9.0", to: "1.0.0", steps: [{ op: "dropControl", control: "fontScale" }] },
  ],
})

const stored = deepFreeze({
  ...profiles,
  activePattern: "product",
  patterns: { editorial: "1.0.0", product: "1.0.0" },
  preferences: {
    editorial: { controls: { readingWidth: 72 } },
    product: { controls: { dense: "yes" }, sections: { work: { variant: "masonry" } } },
  },
})

it("C8: plans and applies a lossless chain of pattern migrations", () => {
  const plan = planMigration({ config: stored, manifest, migrations })
  if (!plan.ok) throw new Error(JSON.stringify(plan.errors))
  expect(plan.value.steps).toEqual([
    { pattern: "product", from: "1.0.0", to: "1.1.0" },
    { pattern: "product", from: "1.1.0", to: "2.0.0" },
  ])
  expect(plan.value.losses).toEqual([])
  expect(plan.value.from).toEqual(stored)
  const migrated = applyMigration(plan.value)
  if (!migrated.ok) throw new Error(JSON.stringify(migrated.errors))
  expect(migrated.value.config.patterns).toEqual({ editorial: "1.0.0", product: "2.0.0" })
  expect(migrated.value.config.preferences.product).toEqual({ controls: { density: "comfortable" }, sections: { work: { variant: "bento" } } })
  expect(stored.preferences.product.sections.work.variant).toBe("masonry")
  expect(resolveDesign(input(migrated.value.config, { manifest })).ok).toBe(true)
})

it("C8: requires the exact list of losses before dropping stored choices", () => {
  const lossy = deepFreeze({
    ...profiles,
    patterns: { editorial: "0.9.0", product: "1.0.0" },
    preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 72, fontScale: 2 } } },
  })
  const plan = planMigration({ config: lossy, manifest: referenceManifest, migrations })
  if (!plan.ok) throw new Error(JSON.stringify(plan.errors))
  const losses: MigrationLoss[] = [{ pattern: "editorial", profile: "editorial", kind: "control", id: "fontScale", value: 2 }]
  expect(plan.value.losses).toEqual(losses)
  expect(applyMigration(plan.value)).toEqual({
    ok: false, errors: [{ code: "migration.loss-unconfirmed", path: [], reason: { losses } }],
  })
  expect(applyMigration(plan.value, { losses: [] }).ok).toBe(false)
  // A confirmation read back from storage (for example jsonb) may reorder keys (issue #4, item 1).
  const reread = losses.map(loss => Object.fromEntries(Object.entries(loss).reverse())) as MigrationLoss[]
  expect(applyMigration(plan.value, { losses: reread }).ok).toBe(true)
  const confirmed = applyMigration(plan.value, { losses })
  expect(confirmed.ok && confirmed.value.config.preferences.editorial).toEqual({ controls: { readingWidth: 72 } })
  expect(lossy.preferences.editorial.controls.fontScale).toBe(2)
})

it("C8: names missing, ambiguous and unsupported versions", () => {
  expect(planMigration({ config: { ...stored, patterns: { ...stored.patterns, product: "0.5.0" } }, manifest, migrations })).toEqual({
    ok: false, errors: [{ code: "migration.unavailable", path: ["patterns", "product"], reason: { from: "0.5.0", to: "2.0.0" } }],
  })
  const doubled = { patterns: [...migrations.patterns, { pattern: "product", from: "1.0.0", to: "2.0.0", steps: [] }] }
  expect(planMigration({ config: stored, manifest, migrations: doubled })).toEqual({
    ok: false, errors: [{ code: "migration.ambiguous", path: ["patterns", "product"], reason: { from: "1.0.0", to: ["1.1.0", "2.0.0"] } }],
  })
  expect(planMigration({ config: { ...stored, patterns: { ...stored.patterns, product: "3.0.0" } }, manifest, migrations })).toEqual({
    ok: false, errors: [{ code: "schema.unsupported-version", path: ["patterns", "product"], reason: { stored: "3.0.0", registered: "2.0.0" } }],
  })
  expect(planMigration({ config: { ...stored, schemaVersion: 0 }, manifest, migrations })).toEqual({
    ok: false, errors: [{ code: "migration.unavailable", path: ["schemaVersion"], reason: { from: 0, to: 1 } }],
  })
  expect(planMigration({ config: { ...stored, schemaVersion: 2 }, manifest, migrations })).toEqual({
    ok: false, errors: [{ code: "schema.unsupported-version", path: ["schemaVersion"], reason: { supported: [1] } }],
  })
  const bad = planMigration({ config: stored, manifest, migrations: { patterns: [{ pattern: "product", from: "1.0.0", to: "1.1.0", steps: [{ op: "eval", code: "x" }] }] } as unknown as MigrationRegistry })
  expect(bad.ok || bad.errors.map(error => error.code)).toEqual(["schema.invalid"])
})

it("C8: plans nothing for current versions", () => {
  const plan = planMigration({ config: profiles, manifest: referenceManifest, migrations })
  expect(plan.ok && [plan.value.steps, plan.value.losses, plan.value.config]).toEqual([[], [], profiles])
})

it("C8: rejects sparse confirmations that hold no loss at some position", () => {
  const one = deepFreeze({
    ...profiles,
    patterns: { editorial: "0.9.0", product: "1.0.0" },
    preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 72, fontScale: 2 } } },
  })
  const single = planMigration({ config: one, manifest: referenceManifest, migrations })
  if (!single.ok) throw new Error(JSON.stringify(single.errors))
  expect(applyMigration(single.value, { losses: new Array<MigrationLoss>(1) }).ok || "rejected").toBe("rejected")

  const two = deepFreeze({ ...one, preferences: { ...one.preferences, editorial: { controls: { readingWidth: 72, fontScale: 2, motion: "none" } } } })
  const dropping = { patterns: [{ pattern: "editorial", from: "0.9.0", to: "1.0.0", steps: [{ op: "dropControl", control: "fontScale" }, { op: "dropControl", control: "motion" }] }] } as const
  const plan = planMigration({ config: two, manifest: referenceManifest, migrations: dropping as unknown as MigrationRegistry })
  if (!plan.ok) throw new Error(JSON.stringify(plan.errors))
  expect(plan.value.losses).toHaveLength(2)
  const partial = new Array<MigrationLoss>(2)
  partial[0] = plan.value.losses[0]!
  for (const losses of [partial, new Array<MigrationLoss>(2)]) {
    expect(applyMigration(plan.value, { losses })).toEqual({
      ok: false, errors: [{ code: "migration.loss-unconfirmed", path: [], reason: { losses: plan.value.losses } }],
    })
  }
  const reordered = plan.value.losses.map(loss => Object.fromEntries(Object.entries(loss).reverse())) as MigrationLoss[]
  expect(applyMigration(plan.value, { losses: reordered }).ok).toBe(true)
})
