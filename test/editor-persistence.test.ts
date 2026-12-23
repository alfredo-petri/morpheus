import { describe, expect, it } from "vitest"
import { diffDesign, referenceManifest } from "../src/core/index.ts"
import type { DesignConfig, DesignManifest, PresetRegistry, MigrationRegistry } from "../src/core/index.ts"
import type { DesignDraft, DesignRepository, DesignRevision, PublicationPolicy } from "../src/publication/index.ts"
import { createDesignPublication, createInMemoryDesignRepository } from "../src/publication/index.ts"
import { capabilities, context, deepFreeze, identity, profiles } from "./fixtures.ts"
import {
  allowPolicy,
  fakeClock,
  makeEditor,
  preferences,
  samplePresets,
  seedDraft,
  seedPublished,
  spyRepository,
} from "./editor-helpers.ts"

const editedX: DesignConfig = deepFreeze({
  ...profiles,
  preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 64 } } },
})

async function executeConfirmed(
  session: Awaited<ReturnType<typeof makeEditor>>["session"],
  command: string,
  input: unknown,
  envelope: Record<string, unknown> = {},
) {
  const first = await session.execute(command, input, envelope)
  if (!first.ok && first.error.code === "editor.confirmation-required") {
    const token = (first.error as { confirmation?: string }).confirmation
    return session.execute(command, input, { ...envelope, confirmation: token })
  }
  return first
}

describe("C9: persisted commands, origins, conflicts and reload", () => {
  it("saves explicitly with expectedDraftVersion and keeps or clears history according to undoAfterSave", async () => {
    for (const undoAfterSave of ["keep", "clear"] as const) {
      const { session, repository } = await makeEditor({
        repository: await seedDraft(),
        preferences: preferences({ host: { undoAfterSave } }),
      })
      await session.execute("design.setControl", { control: "readingWidth", value: 70 })
      const save = await session.execute("design.save", {})
      expect(save.ok).toBe(true)
      expect(session.state()).toMatchObject({ origin: "draft", dirty: false, localRevision: 1, draft: { draftVersion: 2, open: true } })
      if (undoAfterSave === "keep") {
        expect(session.state().canUndo).toBe(true)
        await session.execute("design.undo", {})
        expect(session.state()).toMatchObject({ dirty: true, localRevision: 2 })
        expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(72)
        const nextSave = await session.execute("design.save", {})
        expect(nextSave.ok).toBe(true)
        expect(session.state().draft?.draftVersion).toBe(3)
      } else {
        expect(session.state().canUndo).toBe(false)
      }
      const stored = await repository.draft(context)
      expect(stored?.draftVersion).toBe(undoAfterSave === "keep" ? 3 : 2)
    }
  })

  it("reports draft.conflict with changes, preserves local state and reloads explicitly", async () => {
    const clock = fakeClock()
    const repository = await seedDraft()
    const { session } = await makeEditor({ repository, clock })
    const spyRepo = spyRepository(repository)
    const second = await makeEditor({ repository: spyRepo.repository, clock, sessionId: "tab-2" })
    await second.session.execute("design.setControl", { control: "readingWidth", value: 66 })
    expect((await second.session.execute("design.save", {})).ok).toBe(true)

    await session.execute("design.setControl", { control: "readingWidth", value: 68 })
    const stateBefore = session.state()
    const conflict = await session.execute("design.save", {})
    expect(conflict.ok).toBe(false)
    if (!conflict.ok) {
      expect(conflict.error.code).toBe("draft.conflict")
      expect((conflict.error as { reason?: { draftVersion?: number; changes?: unknown[] } }).reason?.draftVersion).toBe(2)
      expect((conflict.error as { reason?: { changes?: unknown[] } }).reason?.changes?.length).toBeGreaterThan(0)
    }
    expect(session.state()).toMatchObject({ dirty: true, localRevision: 1, draft: { draftVersion: 1, open: true } })
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(68)

    const refusedReload = await session.execute("design.reload", {})
    expect(refusedReload).toMatchObject({ ok: false, error: { code: "editor.unsaved-changes" } })
    const reloaded = await session.execute("design.reload", {}, { discard: true })
    expect(reloaded.ok).toBe(true)
    expect(session.state()).toMatchObject({
      origin: "draft", draft: { draftVersion: 2, open: true }, dirty: false, localRevision: 2, canUndo: false,
    })
    // The other tab's draft has readingWidth 66, while this session's discarded edit was 68.
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(66)
    expect(session.state().config).toEqual((await repository.draft(context))?.config)
    expect(stateBefore.config?.preferences.editorial?.controls?.readingWidth).toBe(68)
  })

  it("publishes clean sessions, adopts the closed draftVersion and allows save again without conflict", async () => {
    const clock = fakeClock()
    const repository = await seedDraft()
    const { session } = await makeEditor({
      repository,
      clock,
      tools: { sensitive: { publish: true } },
    })
    const save = await session.execute("design.save", {})
    expect(save.ok).toBe(true)
    expect(session.state().draft?.draftVersion).toBe(2)
    const challenge = await session.execute("design.publish", {})
    expect(challenge.ok).toBe(false)
    if (!challenge.ok) {
      expect(challenge.error.code).toBe("editor.confirmation-required")
      expect((challenge.error as { confirmation?: string }).confirmation).toBeTruthy()
      expect((challenge.error as { summary?: { draftVersion: number; head: number | null } }).summary).toMatchObject({ draftVersion: 2, head: null })
    }
    const published = await executeConfirmed(session, "design.publish", {})
    expect(published.ok).toBe(true)
    expect(session.state()).toMatchObject({
      origin: "head", head: 1, draft: { draftVersion: 3, open: false }, dirty: false, canUndo: false, canRedo: false,
    })
    expect(session.state().published).toMatchObject({ revision: 1, config: profiles })
    const again = await session.execute("design.save", {})
    expect(again.ok).toBe(true)
    expect(session.state()).toMatchObject({ origin: "draft", draft: { draftVersion: 4, open: true }, dirty: false })
    const service = createDesignPublication({
      repository, policy: allowPolicy(), clock, events: { deliver: async () => {} }, manifest: referenceManifest,
    })
    const old = await service.saveDraft({ context, actor: "ana", config: profiles, expectedDraftVersion: 2 })
    expect(old).toMatchObject({ ok: false, error: { code: "draft.conflict" } })
  })

  it("refuses publish when dirty and never accepts discard", async () => {
    const { session } = await makeEditor({
      repository: await seedDraft(),
      tools: { sensitive: { publish: true } },
    })
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const result = await session.execute("design.publish", {})
    expect(result).toMatchObject({ ok: false, error: { code: "editor.unsaved-changes" } })
    const withDiscard = await session.execute("design.publish", {}, { discard: true })
    expect(withDiscard).toMatchObject({ ok: false, error: { code: "editor.invalid-command" } })
  })

  it("reloads state from the repository, discards only after success and updates published snapshots", async () => {
    const clock = fakeClock()
    const { repository, service } = await seedPublished()
    const { session } = await makeEditor({ repository, clock })
    expect(session.state()).toMatchObject({ origin: "head", head: 1 })
    const secondDraft = await service.saveDraft({ context, actor: "ana", config: editedX, expectedDraftVersion: 2 })
    expect(secondDraft.ok).toBe(true)
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const refused = await session.execute("design.reload", {})
    expect(refused).toMatchObject({ ok: false, error: { code: "editor.unsaved-changes" } })
    const reloaded = await session.execute("design.reload", {}, { discard: true })
    expect(reloaded.ok).toBe(true)
    expect(session.state()).toMatchObject({
      origin: "draft", draft: { draftVersion: 3, open: true }, dirty: false, localRevision: 2, canUndo: false, canRedo: false,
    })
    expect(session.state().config).toEqual(editedX)
    expect(session.state().head).toBe(1)
    expect(session.state().published).toMatchObject({ revision: 1, config: profiles })

    const published = await service.publish({ context, actor: "ana", capabilities, expectedHead: 1, expectedDraftVersion: 3 })
    expect(published.ok).toBe(true)
    const reloadHead = await session.execute("design.reload", {}, { discard: true })
    expect(reloadHead.ok).toBe(true)
    expect(session.state()).toMatchObject({
      origin: "head", head: 2, draft: { draftVersion: 4, open: false }, dirty: false,
    })
    expect(session.state().published).toMatchObject({ revision: 2, config: editedX })
  })

  it("preserves state when reload fails on a newer stored version", async () => {
    const base = await seedDraft()
    let newer = false
    const future: DesignDraft = {
      context, config: { ...profiles, schemaVersion: 2 } as unknown as DesignConfig, base: null, draftVersion: 5,
      state: "open", origin: "edit", restoredFrom: null,
    }
    const repo: DesignRepository = { ...base, draft: async () => (newer ? future : base.draft(context)) }
    const { session } = await makeEditor({ repository: repo })
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const before = session.state()
    newer = true
    const failed = await session.execute("design.reload", {}, { discard: true })
    expect(failed).toMatchObject({ ok: false, error: { code: "schema.unsupported-version" } })
    expect(session.state()).toBe(before)
    expect(session.state()).toMatchObject({ dirty: true, localRevision: 1 })
  })

  it("reads compare, revisions and revision with typed payloads and errors", async () => {
    const clock = fakeClock()
    const { repository, service } = await seedPublished()
    const saved = await service.saveDraft({ context, actor: "ana", config: editedX, expectedDraftVersion: 2 })
    expect(saved.ok).toBe(true)
    const published = await service.publish({ context, actor: "ana", capabilities, expectedHead: 1, expectedDraftVersion: 3 })
    expect(published.ok).toBe(true)
    const { session } = await makeEditor({ repository, clock })
    const compare = await session.execute("design.compare", { from: 1, to: 2 })
    expect(compare.ok).toBe(true)
    if (compare.ok && compare.command === "design.compare") {
      expect(compare.value.length).toBeGreaterThan(0)
      expect(compare.value).toEqual(diffDesign(profiles, editedX).ok ? (diffDesign(profiles, editedX) as { value: unknown }).value : [])
    }
    expect(await session.execute("design.compare", { from: 99, to: "head" })).toMatchObject({
      ok: false, error: { code: "revision.not-found", reason: { revision: 99 } },
    })
    const revisions = await session.execute("design.revisions", { limit: 1 })
    expect(revisions.ok).toBe(true)
    if (revisions.ok && revisions.command === "design.revisions") {
      expect(revisions.value.map(entry => entry.number)).toEqual([2])
    }
    const page = await session.execute("design.revisions", { before: 2, limit: 5 })
    if (page.ok && page.command === "design.revisions") expect(page.value.map(entry => entry.number)).toEqual([1])
    const revision = await session.execute("design.revision", { number: 1 })
    expect(revision.ok).toBe(true)
    if (revision.ok && revision.command === "design.revision") expect(revision.value.config).toEqual(profiles)
    expect(await session.execute("design.revision", { number: 99 })).toMatchObject({
      ok: false, error: { code: "revision.not-found", reason: { revision: 99 } },
    })
  })

  it("runs the full origin transition matrix for accepted and refused operations", async () => {
    const empty = await makeEditor()
    expect(await empty.session.execute("design.save", {})).toMatchObject({ ok: false, error: { code: "editor.config-invalid" } })
    expect(await empty.session.execute("design.applyPreset", { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "merge" })).toMatchObject({
      ok: false, error: { code: "draft.not-found" },
    })
    expect(await empty.session.execute("design.restore", { revision: 1 })).toMatchObject({
      ok: false, error: { code: "revision.not-found" },
    })
    expect(await empty.session.execute("design.migrate", {})).toMatchObject({ ok: false, error: { code: "draft.not-found" } })
    expect(await empty.session.execute("design.publish", {})).toMatchObject({ ok: false, error: { code: "editor.config-invalid" } })
    expect((await empty.session.execute("design.reload", {})).ok).toBe(true)
    expect(empty.session.state().origin).toBe("empty")

    const withInitial = await makeEditor({ initialConfig: profiles, tools: { sensitive: { publish: true } } })
    expect(await withInitial.session.execute("design.publish", {})).toMatchObject({ ok: false, error: { code: "editor.unsaved-changes" } })
    expect(await withInitial.session.execute("design.applyPreset", { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "merge" }, { discard: true })).toMatchObject({
      ok: false, error: { code: "draft.not-found" },
    })
    expect(await withInitial.session.execute("design.restore", { revision: 1 }, { discard: true })).toMatchObject({
      ok: false, error: { code: "revision.not-found" },
    })
    expect(await withInitial.session.execute("design.migrate", {}, { discard: true })).toMatchObject({
      ok: false, error: { code: "draft.not-found" },
    })
    expect((await withInitial.session.execute("design.reload", {}, { discard: true })).ok).toBe(true)
    expect(withInitial.session.state()).toMatchObject({ origin: "empty", config: profiles, dirty: true })

    // draft origin: save/applyPreset/migrate keep draft; restore without replace reports draft.exists
    for (const operation of ["save", "applyPreset", "migrate"] as const) {
      const { session } = await makeEditor({ repository: await seedDraft(), presets: samplePresets })
      const result = operation === "save"
        ? await session.execute("design.save", {})
        : operation === "applyPreset"
          ? await session.execute("design.applyPreset", { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "merge" })
          : await session.execute("design.migrate", {})
      expect(result.ok, operation).toBe(true)
      expect(session.state().origin, operation).toBe("draft")
    }
    {
      const { repository, service } = await seedPublished()
      const open = await service.saveDraft({ context, actor: "ana", config: editedX, expectedDraftVersion: 2 })
      expect(open.ok).toBe(true)
      const { session } = await makeEditor({ repository })
      expect(session.state().origin).toBe("draft")
      expect(await session.execute("design.restore", { revision: 1 })).toMatchObject({ ok: false, error: { code: "draft.exists" } })
    }

    // head origin: save/applyPreset/restore reopen a draft; no-op migrate keeps head; publish fails draft.not-found
    for (const operation of ["save", "applyPreset", "restore"] as const) {
      const { repository } = await seedPublished()
      const { session } = await makeEditor({ repository, presets: samplePresets })
      expect(session.state().origin).toBe("head")
      const result = operation === "save"
        ? await session.execute("design.save", {})
        : operation === "applyPreset"
          ? await session.execute("design.applyPreset", { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "merge" })
          : await session.execute("design.restore", { revision: 1 })
      expect(result.ok, operation).toBe(true)
      expect(session.state().origin, operation).toBe("draft")
    }
    {
      const { repository } = await seedPublished()
      const { session } = await makeEditor({ repository })
      const before = session.state()
      expect(session.state().origin).toBe("head")
      expect(await session.execute("design.migrate", {})).toMatchObject({ ok: true })
      expect(session.state()).toBe(before)
      expect(session.state().origin).toBe("head")
    }
    {
      const { session } = await makeEditor({
        repository: (await seedPublished()).repository,
        tools: { sensitive: { publish: true } },
      })
      expect(await session.execute("design.publish", {})).toMatchObject({ ok: false, error: { code: "draft.not-found" } })
    }
  })

  it("reconciles reload from empty to a draft created by another tab", async () => {
    const repository = createInMemoryDesignRepository()
    const { session } = await makeEditor({ repository })
    expect(session.state().origin).toBe("empty")
    const service = createDesignPublication({
      repository, policy: allowPolicy(), clock: fakeClock(), events: { deliver: async () => {} }, manifest: referenceManifest,
    })
    const saved = await service.saveDraft({ context, actor: "ana", config: profiles, expectedDraftVersion: null })
    expect(saved.ok).toBe(true)
    const reloaded = await session.execute("design.reload", {})
    expect(reloaded.ok).toBe(true)
    expect(session.state()).toMatchObject({ origin: "draft", draft: { draftVersion: 1, open: true }, dirty: false, localRevision: 1 })
    expect(session.state().config).toEqual(profiles)
  })
})

describe("C9: applyPreset, restore and migration semantics", () => {
  const manifestWithMigration: DesignManifest = deepFreeze({
    patterns: referenceManifest.patterns.map(pattern =>
      pattern.id === "editorial" ? { ...pattern, version: "1.1.0" } : pattern),
  })
  const losslessMigrations: MigrationRegistry = {
    patterns: [{ pattern: "editorial", from: "0.9.0", to: "1.1.0", steps: [{ op: "mapControlValue", control: "readingWidth", from: 72, to: 80 }] }],
  }
  const lossyMigrations: MigrationRegistry = {
    patterns: [{ pattern: "editorial", from: "0.9.0", to: "1.1.0", steps: [{ op: "dropControl", control: "readingWidth" }] }],
  }
  const oldConfig: DesignConfig = deepFreeze({ ...profiles, patterns: { editorial: "0.9.0", product: "1.0.0" } })
  function draftWith(config: DesignConfig, values: Partial<DesignDraft> = {}): DesignDraft {
    return { context, config, base: null, draftVersion: 1, state: "open", origin: "edit", restoredFrom: null, ...values }
  }

  it("applies a merge preset to the persisted state, discarding local changes only after success", async () => {
    const base = await seedDraft()
    const { session } = await makeEditor({ repository: base, presets: samplePresets })
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const spy = spyRepository(base)
    // Use a fresh session over the same repo to spy reads, with the same dirty start.
    const { session: spied } = await makeEditor({ repository: spy.repository, presets: samplePresets })
    await spied.execute("design.setControl", { control: "readingWidth", value: 70 })
    const callsBefore = spy.calls.length
    expect(await spied.execute("design.applyPreset", { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "merge" })).toMatchObject({
      ok: false, error: { code: "editor.unsaved-changes" },
    })
    expect(spy.calls.length).toBe(callsBefore)
    const applied = await spied.execute(
      "design.applyPreset",
      { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "merge" },
      { discard: true },
    )
    expect(applied.ok).toBe(true)
    expect(spied.state()).toMatchObject({ origin: "draft", dirty: false, localRevision: 2, canUndo: false })
    expect(spied.state().config?.preferences.editorial?.controls).toEqual({ readingWidth: 72, motion: "none" })
    const stored = await base.draft(context)
    expect(stored?.origin).toBe("preset")
    expect(stored?.config.preferences.editorial?.controls).toEqual({ readingWidth: 72, motion: "none" })

    // A failed preset preserves local changes even with discard: true.
    const failing = await makeEditor({
      repository: await seedDraft(),
      presets: samplePresets,
    })
    await failing.session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const before = failing.session.state()
    const unknown = await failing.session.execute(
      "design.applyPreset",
      { preset: { id: "no-such-preset", version: "1.0.0" }, mode: "merge" },
      { discard: true },
    )
    expect(unknown).toMatchObject({ ok: false, error: { code: "publication.invalid" } })
    expect(failing.session.state()).toBe(before)
    expect(failing.session.state()).toMatchObject({ dirty: true, localRevision: 1, canUndo: true })
  })

  it("returns publication.invalid without writing when a preset result does not resolve", async () => {
    const repository = await seedDraft()
    const invalidPresets: PresetRegistry = {
      presets: [{
        id: "bad-product",
        version: "1.0.0",
        pattern: "product",
        patternVersion: "1.0.0",
        activate: true,
        controls: { density: "compact" },
      }],
    }
    const { session } = await makeEditor({ repository, presets: invalidPresets })
    const before = session.state()
    const result = await session.execute("design.applyPreset", { preset: { id: "bad-product", version: "1.0.0" }, mode: "merge" })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe("publication.invalid")
      expect((result.error as { errors?: readonly { code: string }[] }).errors?.[0]?.code).toBe("constraint.violated")
    }
    expect(session.state()).toBe(before)
    expect((await repository.draft(context))?.draftVersion).toBe(1)
    expect((await repository.draft(context))?.config).toEqual(profiles)
  })

  it("restores a revision into a draft with validate/preserve semantics", async () => {
    const clock = fakeClock()
    const { repository, service } = await seedPublished()
    const second = await service.saveDraft({ context, actor: "ana", config: editedX, expectedDraftVersion: 2 })
    expect(second.ok).toBe(true)
    const secondPublished = await service.publish({ context, actor: "ana", capabilities, expectedHead: 1, expectedDraftVersion: 3 })
    expect(secondPublished.ok).toBe(true)
    const { session } = await makeEditor({ repository, clock })
    expect(session.state()).toMatchObject({ origin: "head", head: 2 })
    const restored = await session.execute("design.restore", { revision: 1 })
    expect(restored.ok).toBe(true)
    expect(session.state()).toMatchObject({
      origin: "draft", draft: { draftVersion: 5, open: true }, dirty: false, localRevision: 1, canUndo: false,
      head: 2,
    })
    expect(session.state().config).toEqual(profiles)
    expect(session.state().published).toMatchObject({ revision: 2, config: editedX })
    expect((await repository.draft(context))?.config).toEqual(profiles)
    expect((await repository.draft(context))?.origin).toBe("restore")
    expect((await repository.draft(context))?.restoredFrom).toBe(1)

    const failing = await makeEditor({ repository })
    await failing.session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const before = failing.session.state()
    const missing = await failing.session.execute("design.restore", { revision: 99 }, { discard: true })
    expect(missing).toMatchObject({ ok: false, error: { code: "revision.not-found", reason: { revision: 99 } } })
    expect(failing.session.state()).toBe(before)
    expect(failing.session.state()).toMatchObject({ dirty: true, localRevision: 1, canUndo: true })
  })

  it("migrates a lossless stored configuration explicitly and rejects a lossy one when disabled", async () => {
    const repository = createInMemoryDesignRepository()
    await repository.saveDraft(context, { config: oldConfig, base: null, state: "open", origin: "edit", restoredFrom: null }, { draftVersion: null })
    const { session } = await makeEditor({
      repository,
      manifest: manifestWithMigration,
      migrations: losslessMigrations,
    })
    expect(Array.isArray(session.state().resolution)).toBe(true)
    const migrated = await session.execute("design.migrate", {})
    expect(migrated.ok).toBe(true)
    expect(session.state()).toMatchObject({ origin: "draft", dirty: false, localRevision: 1, canUndo: false })
    expect(session.state().config?.patterns.editorial).toBe("1.1.0")
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(80)
    expect(Array.isArray(session.state().resolution)).toBe(false)
    const stored = await repository.draft(context)
    expect(stored?.origin).toBe("migration")
    expect(stored?.config.patterns.editorial).toBe("1.1.0")
    expect(stored?.draftVersion).toBe(2)

    // setPattern still cannot jump versions after the migration registry is only in the session.
    const lossyRepo = createInMemoryDesignRepository()
    await lossyRepo.saveDraft(context, { config: oldConfig, base: null, state: "open", origin: "edit", restoredFrom: null }, { draftVersion: null })
    const lossy = await makeEditor({
      repository: lossyRepo,
      manifest: manifestWithMigration,
      migrations: lossyMigrations,
    })
    const before = lossy.session.state()
    const disabled = await lossy.session.execute("design.migrate", {})
    expect(disabled).toMatchObject({ ok: false, error: { code: "editor.action-disabled" } })
    expect(lossy.session.state()).toBe(before)
    expect((await lossyRepo.draft(context))?.draftVersion).toBe(1)
  })
})

describe("Round 19: infrastructure exceptions and unknown publish outcomes", () => {
  it("returns a typed infrastructure failure without the original message, preserves state and continues the queue", async () => {
    const base = await seedDraft()
    const telemetry: unknown[] = []
    const repo: DesignRepository = {
      ...base,
      saveDraft: async () => { throw new Error("secret-repository-message") },
    }
    const { session } = await makeEditor({ repository: repo, telemetry: event => telemetry.push(event) })
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const before = session.state()
    const failed = await session.execute("design.save", {})
    expect(failed).toMatchObject({
      ok: false, command: "design.save",
      error: { code: "editor.infrastructure-failed", reason: { source: "publication", phase: "write" } },
    })
    expect(JSON.stringify(failed)).not.toContain("secret-repository-message")
    expect(JSON.stringify(telemetry)).not.toContain("secret-repository-message")
    expect(telemetry).toContainEqual(expect.objectContaining({
      command: "design.save", outcome: "error", reason: "editor.infrastructure-failed",
    }))
    expect(session.state()).toBe(before)
    expect(session.state().dirty).toBe(true)
    expect(await session.execute("design.state", {})).toMatchObject({ ok: true, value: { dirty: true } })
  })

  it("maps policy exceptions in execute, reload and restore to typed failures and preserves local work", async () => {
    let throwPolicy = false
    const basePolicy = allowPolicy()
    const policy: PublicationPolicy = {
      authorize: async request => {
        if (throwPolicy) throw new Error("secret-policy-execute")
        return basePolicy.authorize(request)
      },
    }
    const repository = await seedDraft()
    const { session } = await makeEditor({ repository, policy })
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const before = session.state()
    throwPolicy = true
    const failed = await session.execute("design.state", {})
    expect(failed).toMatchObject({
      ok: false, command: "design.state",
      error: { code: "editor.infrastructure-failed", reason: { source: "policy", phase: "authorize" } },
    })
    expect(JSON.stringify(failed)).not.toContain("secret-policy-execute")
    expect(session.state()).toBe(before)
    throwPolicy = false
    expect(await session.execute("design.state", {})).toMatchObject({ ok: true })

    // publication read failure on reload (after the initial load succeeds)
    let failRead = false
    const failingRepo: DesignRepository = {
      ...repository,
      draft: async (...args) => {
        if (failRead) throw new Error("secret-read-message")
        return repository.draft(...args)
      },
    }
    const reloadSession = await makeEditor({ repository: failingRepo })
    const reloadBefore = reloadSession.session.state()
    failRead = true
    const reloadFailed = await reloadSession.session.execute("design.reload", {})
    expect(reloadFailed).toMatchObject({
      ok: false, error: { code: "editor.infrastructure-failed", reason: { source: "publication", phase: "read" } },
    })
    expect(JSON.stringify(reloadFailed)).not.toContain("secret-read-message")
    expect(reloadSession.session.state()).toBe(reloadBefore)
  })

  it("reconciles an unknown publish outcome with reload after a typed failure", async () => {
    const base = await seedDraft()
    const repo: DesignRepository = {
      ...base,
      commitPublication: async (...args) => {
        const result = await base.commitPublication(...args)
        throw new Error("secret-commit-outcome")
      },
    }
    const { session } = await makeEditor({
      repository: repo,
      tools: { sensitive: { publish: true } },
    })
    const unknown = await executeConfirmed(session, "design.publish", {})
    expect(unknown).toMatchObject({
      ok: false, error: { code: "editor.infrastructure-failed", reason: { source: "publication", phase: "write" } },
    })
    expect(JSON.stringify(unknown)).not.toContain("secret-commit-outcome")
    expect(session.state()).toMatchObject({ origin: "draft", head: null, dirty: false })
    const reloaded = await session.execute("design.reload", {})
    expect(reloaded.ok).toBe(true)
    expect(session.state()).toMatchObject({
      origin: "head", head: 1, draft: { draftVersion: 2, open: false }, dirty: false, localRevision: 1,
    })
    expect(session.state().published).toMatchObject({ revision: 1, config: profiles })
  })
})
