import { describe, expect, it } from "vitest"
import type { DesignConfig, PresetRegistry } from "../src/core/index.ts"
import { applyPreset, referenceManifest, resolveDesign } from "../src/core/index.ts"
import type { PublicationPolicy } from "../src/publication/index.ts"
import { createDesignPublication, createInMemoryDesignRepository } from "../src/publication/index.ts"
import { capabilities, context, deepFreeze, input, profiles, withActive } from "./fixtures.ts"
import { allow, clock, collect } from "./publication-helpers.ts"

const presets = deepFreeze<PresetRegistry>({
  presets: [
    { id: "showcase-grid", version: "1.0.0", pattern: "product", patternVersion: "1.0.0", activate: true, sections: { work: { variant: "grid" } } },
    { id: "calm-reading", version: "2.0.0", pattern: "editorial", patternVersion: "1.0.0", activate: true, controls: { readingWidth: 64 } },
    { id: "mixed", version: "1.0.0", pattern: "hybrid", patternVersion: "1.0.0", activate: true, sections: { intro: { pattern: "product", variant: "text" } } },
  ],
})

const apply = (config: unknown, preset: { id: string; version: string }, mode: "merge" | "replace" = "merge", registry: unknown = presets) =>
  applyPreset({ ...input(config), presets: registry as PresetRegistry, preset, mode })

const codes = (result: ReturnType<typeof apply>) => (result.ok ? [] : result.errors.map(error => error.code))

describe("C7: presets", () => {
  it("materializes the choices in the target profile and keeps identity and other profiles", () => {
    const result = apply(profiles, { id: "showcase-grid", version: "1.0.0" })
    if (!result.ok) throw new Error(JSON.stringify(result.errors))
    const { config, changes } = result.value
    expect(config.activePattern).toBe("product")
    expect(config.identity).toEqual(profiles.identity)
    expect(config.preferences.editorial).toEqual(profiles.preferences.editorial)
    expect(config.preferences.product).toEqual({ sections: { work: { variant: "grid" } } })
    expect(changes.map(change => change.path.join("."))).toEqual(["activePattern", "preferences.product.sections.work.variant"])

    const back = resolveDesign(input(withActive(config, "editorial")))
    expect(back.ok && back.value.controls.readingWidth).toMatchObject({ value: 72, source: "preference" })
  })

  it("merges with or replaces the existing profile", () => {
    const start: DesignConfig = deepFreeze({ ...profiles, preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 72, motion: "none" } } } })
    const merged = apply(start, { id: "calm-reading", version: "2.0.0" })
    expect(merged.ok && merged.value.config.preferences.editorial).toEqual({ controls: { readingWidth: 64, motion: "none" } })
    const replaced = apply(start, { id: "calm-reading", version: "2.0.0" }, "replace")
    expect(replaced.ok && replaced.value.config.preferences.editorial).toEqual({ controls: { readingWidth: 64 } })
  })

  it("adds the registered versions a Hybrid preset needs", () => {
    const result = apply(profiles, { id: "mixed", version: "1.0.0" })
    expect(result.ok && result.value.config.patterns).toEqual({ editorial: "1.0.0", product: "1.0.0", hybrid: "1.0.0" })
    expect(result.ok && result.value.config.preferences.hybrid).toEqual({ sections: { intro: { pattern: "product", variant: "text" } } })
  })

  it("rejects presets with identity, code or unknown keys", () => {
    const base = presets.presets[0]!
    for (const bad of [
      { ...base, identity: { radius: 0 } },
      { ...base, controls: { density: "alert(1)" } },
      { ...base, sections: { work: { variant: "grid", css: "x" } } },
    ]) {
      expect(codes(apply(profiles, { id: "showcase-grid", version: "1.0.0" }, "merge", { presets: [bad] }))).toContain("preset.invalid")
    }
  })

  it("identifies unknown presets and version mismatches", () => {
    expect(apply(profiles, { id: "missing", version: "1.0.0" })).toEqual({
      ok: false, errors: [{ code: "preset.unknown", path: ["preset", "id"], reason: { known: ["calm-reading", "mixed", "showcase-grid"] } }],
    })
    expect(apply(profiles, { id: "calm-reading", version: "1.0.0" })).toEqual({
      ok: false, errors: [{ code: "preset.version-mismatch", path: ["preset", "version"], reason: { registered: ["2.0.0"] } }],
    })
    const old = { presets: [{ ...presets.presets[0]!, patternVersion: "0.9.0" }] }
    expect(apply(profiles, { id: "showcase-grid", version: "1.0.0" }, "merge", old)).toEqual({
      ok: false, errors: [{ code: "preset.pattern-version-mismatch", path: ["presets", 0, "patternVersion"], reason: { pattern: "product", registered: "1.0.0" } }],
    })
  })

  it("never changes the brand to fit a preset", () => {
    const rounded = deepFreeze({ ...withActive(profiles, "product"), identity: { ...profiles.identity, radius: 20 } })
    expect(apply(rounded, { id: "calm-reading", version: "2.0.0" })).toEqual({
      ok: false, errors: [{ code: "identity.incompatible", path: ["identity", "radius"], reason: { pattern: "editorial", max: 16 } }],
    })
  })
})

describe("C7: presets in the publication service", () => {
  it("applies a preset to the draft or, when closed, to the head, under preset.apply", async () => {
    const repository = createInMemoryDesignRepository()
    const asked: string[] = []
    const policy: PublicationPolicy = { authorize: async request => { asked.push(request.action); return allow.authorize(request) } }
    const service = createDesignPublication({ repository, policy, clock, events: collect(), manifest: referenceManifest, presets })
    await service.saveDraft({ context, actor: "ana", config: profiles, expectedDraftVersion: null })
    await service.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 })
    asked.length = 0
    const applied = await service.applyPreset({ context, actor: "ana", capabilities, preset: { id: "showcase-grid", version: "1.0.0" }, mode: "merge", expectedDraftVersion: 2 })
    expect(asked[0]).toBe("preset.apply")
    expect(applied).toMatchObject({ ok: true, value: { draftVersion: 3, base: 1, state: "open", origin: "preset", config: { activePattern: "product" } } })
    const invalid = await service.applyPreset({ context, actor: "ana", capabilities, preset: { id: "missing", version: "1.0.0" }, mode: "merge", expectedDraftVersion: 3 })
    expect(invalid.ok || [invalid.error.code, invalid.error.errors?.map(error => error.code)]).toEqual(["publication.invalid", ["preset.unknown"]])
    const stale = await service.applyPreset({ context, actor: "ana", capabilities, preset: { id: "calm-reading", version: "2.0.0" }, mode: "merge", expectedDraftVersion: 2 })
    const current = applied.ok ? applied.value.config : profiles
    const proposed = apply(current, { id: "calm-reading", version: "2.0.0" })
    if (!proposed.ok) throw new Error(JSON.stringify(proposed.errors))
    expect(stale).toEqual({ ok: false, error: { code: "draft.conflict", reason: { draftVersion: 3, changes: proposed.value.changes } } })

    const empty = createDesignPublication({ repository: createInMemoryDesignRepository(), policy: allow, clock, events: collect(), manifest: referenceManifest, presets })
    const none = await empty.applyPreset({ context, actor: "ana", capabilities, preset: { id: "showcase-grid", version: "1.0.0" }, mode: "merge", expectedDraftVersion: null })
    expect(none.ok || none.error.code).toBe("draft.not-found")
  })
})
