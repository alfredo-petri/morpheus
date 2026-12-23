import { describe, expect, it } from "vitest"
import type { DesignConfig, PresetRegistry } from "../src/core/index.ts"
import { createInMemoryDesignRepository } from "../src/publication/index.ts"
import type { DesignRepository, PublicationResult } from "../src/publication/index.ts"
import { capabilities, context, deepFreeze, profiles } from "./fixtures.ts"
import { makeEditor, samplePresets, seedDraft } from "./editor-helpers.ts"

function roundTrip<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function jsonRepository(base: DesignRepository = createInMemoryDesignRepository()): DesignRepository {
  const withConfig = <T extends { readonly config: DesignConfig }>(value: T | null): T | null =>
    value ? { ...value, config: roundTrip(value.config) } : null
  const result = <T extends { readonly config: DesignConfig }>(answer: PublicationResult<T>): PublicationResult<T> =>
    answer.ok ? { ok: true, value: { ...answer.value, config: roundTrip(answer.value.config) } } : answer
  return {
    ...base,
    draft: async ctx => withConfig(await base.draft(ctx)),
    head: async ctx => withConfig(await base.head(ctx)),
    revision: async (ctx, number) => withConfig(await base.revision(ctx, number)),
    saveDraft: async (ctx, draft, expected) =>
      result(await base.saveDraft(ctx, { ...draft, config: roundTrip(draft.config) }, expected)),
    commitPublication: async (ctx, commit) =>
      result(await base.commitPublication(ctx, { ...commit, revision: { ...commit.revision, config: roundTrip(commit.revision.config) } })),
  }
}

const undefinedSections = {
  editorial: {
    controls: { readingWidth: 72 },
    sections: { notes: { variant: "list", pattern: undefined } },
  },
}

const explicitInitial = deepFreeze({
  ...profiles,
  preferences: undefinedSections,
}) as unknown as DesignConfig

const undefinedPresets: PresetRegistry = {
  presets: [{
    id: "json-preset",
    version: "1.0.0",
    pattern: "editorial",
    patternVersion: "1.0.0",
    activate: false,
    controls: { readingWidth: 72 },
    sections: { notes: { variant: "list", pattern: undefined } },
  }],
}

describe("explicit undefined keys survive a JSON round-trip repository", () => {
  it("saves an initialConfig with explicit undefined keys and leaves dirty false", async () => {
    const repository = jsonRepository()
    const { session } = await makeEditor({ repository, initialConfig: explicitInitial })
    expect(session.state().dirty).toBe(true)
    const saved = await session.execute("design.save", {})
    expect(saved).toMatchObject({ ok: true, value: { dirty: false, origin: "draft", draft: { draftVersion: 1, open: true } } })
    expect(session.state().dirty).toBe(false)
    expect(session.state().config?.preferences.editorial?.sections?.notes).toEqual({ variant: "list" })
  })

  it("applies a merge and a replace preset with explicit undefined keys against a JSON round-trip repository", async () => {
    for (const mode of ["merge", "replace"] as const) {
      const repository = jsonRepository(await seedDraft())
      const { session } = await makeEditor({
        repository,
        presets: undefinedPresets,
        tools: { sensitive: { presetReplace: true } },
      })
      const input = { preset: { id: "json-preset", version: "1.0.0" }, mode }
      const first = await session.execute("design.applyPreset", input)
      let confirmed = first
      if (!first.ok && first.error.code === "editor.confirmation-required") {
        confirmed = await session.execute("design.applyPreset", input, {
          confirmation: (first.error as { confirmation: string }).confirmation,
        })
      }
      expect(confirmed.ok, JSON.stringify(confirmed)).toBe(true)
      if (confirmed.ok) expect((confirmed.value as { dirty: boolean }).dirty).toBe(false)
    }
  })

  it("still applies the preset registry supplied without undefined keys", async () => {
    const repository = jsonRepository(await seedDraft())
    const { session } = await makeEditor({ repository, presets: samplePresets })
    const input = { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "merge" as const }
    expect(await session.execute("design.applyPreset", input)).toMatchObject({ ok: true, value: { dirty: false } })
    expect((await repository.draft(context))?.config).toMatchObject({ preferences: { editorial: { controls: { readingWidth: 72, motion: "none" } } } })
    expect(capabilities.sections.length).toBeGreaterThan(0)
  })
})
