import { describe, expect, it } from "vitest"
import type { DesignConfig } from "../src/core/index.ts"
import type { DesignDraft, DesignRepository, DesignRevision, PublicationPolicy } from "../src/publication/index.ts"
import { referenceManifest, resolveDesign } from "../src/core/index.ts"
import { createDesignPublication, createInMemoryDesignRepository } from "../src/publication/index.ts"
import { createEditorSession } from "../src/editor/index.ts"
import type { EditorInitError, EditorState, UserPreferenceValues } from "../src/editor/index.ts"
import { capabilities, context, deepFreeze, identity, profiles } from "./fixtures.ts"
import {
  allowPolicy,
  deferred,
  fakeClock,
  makeEditor,
  preferences,
  seedDraft,
  seedPublished,
  spyRepository,
  stubPublication,
} from "./editor-helpers.ts"

function isDeepFrozen(value: unknown): boolean {
  if (value === null || typeof value !== "object") return true
  return Object.isFrozen(value) && Object.values(value).every(isDeepFrozen)
}

async function rejection(promise: Promise<unknown>): Promise<EditorInitError> {
  try {
    await promise
  } catch (error) {
    return error as EditorInitError
  }
  throw new Error("expected rejection")
}

describe("C9: async load, origins and state", () => {
  it("loads an open draft, a published head with a closed draft, and empty sessions with or without initialConfig", async () => {
    const draftRepo = await seedDraft()
    const draftHarness = await makeEditor({ repository: draftRepo })
    const loaded = draftHarness.session.state()
    expect(loaded).toMatchObject({
      loaded: true, origin: "draft", head: null, draft: { draftVersion: 1, open: true },
      config: profiles, baseline: profiles, dirty: false, localRevision: 0, canUndo: false, canRedo: false,
      published: null,
    })
    const loadedResolution = loaded.resolution
    expect(loadedResolution !== null && !Array.isArray(loadedResolution)).toBe(true)
    expect(loadedResolution && "identity" in loadedResolution ? loadedResolution.identity : null).toEqual(profiles.identity)

    const { repository: publishedRepo } = await seedPublished()
    const headHarness = await makeEditor({ repository: publishedRepo })
    const headState = headHarness.session.state()
    expect(headState).toMatchObject({
      origin: "head", head: 1, draft: { draftVersion: 2, open: false },
      config: profiles, baseline: profiles, dirty: false, localRevision: 0,
    })
    expect(headState.published).toMatchObject({ revision: 1, config: profiles })
    expect(headState.published?.resolution && !Array.isArray(headState.published.resolution)).toBe(true)

    const empty = await makeEditor()
    expect(empty.session.state()).toMatchObject({
      origin: "empty", head: null, draft: null, config: null, baseline: null, resolution: null, published: null,
      dirty: false, localRevision: 0, canUndo: false, canRedo: false,
    })

    const withInitial = await makeEditor({ initialConfig: profiles })
    const initial = withInitial.session.state()
    expect(initial).toMatchObject({ origin: "empty", config: profiles, baseline: null, dirty: true, localRevision: 0 })
    expect(initial.resolution && !Array.isArray(initial.resolution)).toBe(true)
    expect(initial.published).toBeNull()
  })

  it("returns deep frozen snapshots with stable references until something changes", async () => {
    const { session } = await makeEditor({ repository: await seedDraft() })
    const state = session.state()
    const prefs = session.preferences()
    const tools = session.toolCatalog()
    expect(isDeepFrozen(state)).toBe(true)
    expect(isDeepFrozen(prefs)).toBe(true)
    expect(isDeepFrozen(tools)).toBe(true)
    expect(session.state()).toBe(state)
    expect(session.preferences()).toBe(prefs)
    expect(session.toolCatalog()).toBe(tools)
    expect(() => { (state as { dirty: boolean }).dirty = true }).toThrow(TypeError)
    expect(() => { (state.draft as { open: boolean }).open = false }).toThrow(TypeError)
    expect(() => { (prefs.values.previewWidths as number[]).push(999) }).toThrow(TypeError)
    expect(() => { (tools.entries as unknown[]).push({}) }).toThrow(TypeError)

    const result = await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    expect(result.ok).toBe(true)
    const next = session.state()
    expect(next).not.toBe(state)
    expect(state.config?.preferences.editorial?.controls?.readingWidth).toBe(72)
    expect(session.preferences()).toBe(prefs)
  })

  it("maps every EditorInitError with a structured reason and no exception message", async () => {
    const denied = spyRepository()
    const deniedError = await rejection(makeEditor({ repository: denied.repository, policy: allowPolicy(["draft.read"]) }))
    expect(deniedError).toEqual({ code: "publication.unauthorized", reason: { action: "draft.read" } })
    expect(denied.calls).toEqual([])

    const deniedPublished = spyRepository()
    const publishedError = await rejection(makeEditor({ repository: deniedPublished.repository, policy: allowPolicy(["published.read"]) }))
    expect(publishedError).toEqual({ code: "publication.unauthorized", reason: { action: "published.read" } })
    expect(deniedPublished.calls).toEqual([])

    const policyThrow: PublicationPolicy = { authorize: async () => { throw new Error("secret-policy-message") } }
    const policyError = await rejection(makeEditor({ repository: spyRepository().repository, policy: policyThrow }))
    expect(policyError).toEqual({ code: "editor.load-failed", reason: { stage: "policy" } })
    expect(JSON.stringify(policyError)).not.toContain("secret-policy-message")

    const failingRepo = createInMemoryDesignRepository()
    const failing: DesignRepository = { ...failingRepo, draft: async () => { throw new Error("repository-secret") } }
    const repoError = await rejection(makeEditor({ repository: failing }))
    expect(repoError).toEqual({ code: "editor.load-failed", reason: { stage: "draft", cause: "repository" } })
    expect(JSON.stringify(repoError)).not.toContain("repository-secret")

    const badInitial = profiles
    const badConfig = deepFreeze({ ...badInitial, identity: { ...badInitial.identity, brand: { l: 0.32, c: 0.1, h: 260 } } })
    const initialError = await rejection(makeEditor({ initialConfig: badConfig }))
    expect(initialError.code).toBe("editor.config-invalid")
    expect(initialError.reason.field).toBe("initialConfig")
    const initialErrors = initialError.reason.errors as readonly { code: string }[] | undefined
    expect(Array.isArray(initialErrors)).toBe(true)
    expect(initialErrors?.[0]).toMatchObject({ code: "contrast.insufficient" })

    const schemaInvalid = await rejection(makeEditor({ initialConfig: { ...profiles, schemaVersion: 1, identity: { ...profiles.identity, space: -1 } } }))
    expect(schemaInvalid.code).toBe("editor.config-invalid")
    expect(schemaInvalid.reason.field).toBe("initialConfig")
  })

  it("rejects newer stored schema or pattern versions before building a session", async () => {
    const futureDraft: DesignDraft = {
      context, config: { ...profiles, schemaVersion: 2 } as unknown as DesignConfig, base: null, draftVersion: 1,
      state: "open", origin: "edit", restoredFrom: null,
    }
    const base = createInMemoryDesignRepository()
    const draftRepo: DesignRepository = { ...base, draft: async () => futureDraft }
    const draftError = await rejection(makeEditor({ repository: draftRepo }))
    expect(draftError).toEqual({ code: "schema.unsupported-version", reason: { side: "draft" } })

    const newerConfig = deepFreeze({ ...profiles, patterns: { editorial: "2.0.0", product: "1.0.0" } })
    const newerRevision: DesignRevision = {
      context, number: 1, previous: null, config: newerConfig, publishedAt: "2026-12-21T12:00:00.000Z",
      actor: "ana", restoredFrom: null,
    }
    const headRepo: DesignRepository = { ...base, draft: async () => null, head: async () => newerRevision }
    const headError = await rejection(makeEditor({ repository: headRepo }))
    expect(headError).toEqual({ code: "schema.unsupported-version", reason: { side: "published" } })

    const oldConfig = deepFreeze({ ...profiles, patterns: { editorial: "0.9.0", product: "1.0.0" } })
    const oldDraft: DesignDraft = {
      context, config: oldConfig, base: null, draftVersion: 1, state: "open", origin: "edit", restoredFrom: null,
    }
    const oldRepo: DesignRepository = { ...base, draft: async () => oldDraft }
    const old = await makeEditor({ repository: oldRepo })
    expect(old.session.state().origin).toBe("draft")
    expect(Array.isArray(old.session.state().resolution)).toBe(true)
  })

  it("discards an in-flight read when the policy is revoked during load", async () => {
    const memory = createInMemoryDesignRepository()
    const gate = deferred<DesignDraft | null>()
    let started = false
    const draftRepo: DesignRepository = {
      ...memory,
      draft: async () => {
        started = true
        return gate.promise
      },
    }
    let allowed = true
    const policy: PublicationPolicy = { authorize: async () => ({ allowed }) }
    const promise = makeEditor({ repository: draftRepo, policy })
    while (!started) await Promise.resolve()
    allowed = false
    gate.resolve(null)
    expect(await rejection(promise)).toMatchObject({ code: "publication.unauthorized" })
  })

  it("maps publication.invalid returned by a load read to editor.config-invalid", async () => {
    const publication = stubPublication({
      draft: async () => ({ ok: false, error: { code: "publication.invalid", reason: {}, errors: [] } }),
    })
    const policy = allowPolicy()
    const promise = createEditorSession({
      publication,
      policy,
      clock: fakeClock(),
      context,
      actor: "ana",
      sessionId: "tab-1",
      capabilities,
      manifest: referenceManifest,
    })
    expect(await rejection(promise)).toEqual({ code: "editor.config-invalid", reason: { field: "publication" } })
  })
})

describe("C9: local editing, history and snapshots per origin", () => {
  it("edits locally, undoes and redoes exactly, tracks localRevision and dirty", async () => {
    const { session, repository } = await makeEditor({ repository: await seedDraft() })
    const before = repository
    const initial = session.state()
    const setControl = await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    expect(setControl.ok).toBe(true)
    expect(session.state()).toMatchObject({ dirty: true, localRevision: 1, canUndo: true, canRedo: false })
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(70)
    expect(before).toBe(repository)
    expect(initial.config?.preferences.editorial?.controls?.readingWidth).toBe(72)

    const undo = await session.execute("design.undo", {})
    expect(undo.ok).toBe(true)
    expect(session.state().config).toEqual(profiles)
    expect(session.state()).toMatchObject({ dirty: false, localRevision: 2, canUndo: false, canRedo: true })
    const redo = await session.execute("design.redo", {})
    expect(redo.ok).toBe(true)
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(70)
    expect(session.state()).toMatchObject({ dirty: true, localRevision: 3, canUndo: true, canRedo: false })
    expect(await session.execute("design.redo", {})).toMatchObject({ ok: false, error: { code: "editor.nothing-to-redo" } })
    expect(await session.execute("design.undo", {})).toMatchObject({ ok: true })
    expect(await session.execute("design.undo", {})).toMatchObject({ ok: false, error: { code: "editor.nothing-to-undo" } })
  })

  it("edits identity, pattern and section with core validation errors and atomic rejection", async () => {
    const { session, repository } = await makeEditor({ repository: await seedDraft() })
    const identityResult = await session.execute("design.setIdentity", { identity: { ...identity, radius: 8 } })
    expect(identityResult.ok).toBe(true)
    expect(session.state().config?.identity.radius).toBe(8)
    const pattern = await session.execute("design.setPattern", { pattern: "product", version: "1.0.0" })
    expect(pattern.ok).toBe(true)
    expect(session.state().config?.activePattern).toBe("product")
    const section = await session.execute("design.setSection", { section: "work", variant: "bento" })
    expect(section.ok).toBe(true)
    const resolved = resolveDesign({ context, capabilities, manifest: referenceManifest, config: session.state().config })
    expect(resolved.ok).toBe(true)
    expect(resolved.ok && resolved.value.sections.find(item => item.id === "work")?.variant).toBe("bento")

    const stateBefore = session.state()
    const rejected = await session.execute("design.setControl", { control: "density", value: "compact" })
    expect(rejected.ok).toBe(false)
    if (!rejected.ok) {
      expect(rejected.error.code).toBe("constraint.violated")
      expect((rejected.error as { errors?: readonly unknown[] }).errors?.[0]).toMatchObject({ code: "constraint.violated" })
    }
    expect(session.state()).toBe(stateBefore)
    const contrast = await session.execute("design.setIdentity", { identity: { ...identity, brand: { l: 0.32, c: 0.1, h: 260 } } })
    expect(contrast.ok).toBe(false)
    if (!contrast.ok) expect(contrast.error.code).toBe("contrast.insufficient")
    expect(session.state()).toBe(stateBefore)
    const unknown = await session.execute("design.setControl", { control: "doesNotExist", value: "x" })
    expect(unknown.ok === false && unknown.error.code).toBe("control.unknown")
    expect(session.state()).toBe(stateBefore)
    expect(repository).toBeDefined()
  })

  it("refuses design.setPattern version changes on an older stored version without changing state", async () => {
    const clock = fakeClock()
    const manifest = deepFreeze({
      patterns: referenceManifest.patterns.map(pattern =>
        pattern.id === "editorial" ? { ...pattern, version: "1.1.0" } : pattern),
    })
    const oldConfig = deepFreeze({
      ...profiles,
      patterns: { editorial: "0.9.0", product: "1.0.0" },
    })
    const draft: DesignDraft = { context, config: oldConfig, base: null, draftVersion: 1, state: "open", origin: "edit", restoredFrom: null }
    const base = createInMemoryDesignRepository()
    const repo: DesignRepository = { ...base, draft: async () => draft }
    const { session } = await makeEditor({ repository: repo, manifest, clock })
    expect(Array.isArray(session.state().resolution)).toBe(true)
    const before = session.state()
    const result = await session.execute("design.setPattern", { pattern: "editorial", version: "1.1.0" })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe("pattern.version-mismatch")
      expect((result.error as { errors?: readonly { code: string }[] }).errors?.[0]?.code).toBe("pattern.version-mismatch")
    }
    expect(session.state()).toBe(before)
    expect(session.state().config).toEqual(oldConfig)
  })

  it("limits history by historyDepth and supports local reset that undo restores", async () => {
    const { session } = await makeEditor({ repository: await seedDraft(), preferences: preferences({ host: { historyDepth: 2 } }) })
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    await session.execute("design.setControl", { control: "readingWidth", value: 71 })
    await session.execute("design.setControl", { control: "readingWidth", value: 72 })
    expect(session.state()).toMatchObject({ canUndo: true, localRevision: 3 })
    await session.execute("design.undo", {})
    await session.execute("design.undo", {})
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(70)
    expect(await session.execute("design.undo", {})).toMatchObject({ ok: false, error: { code: "editor.nothing-to-undo" } })
    await session.execute("design.redo", {})
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(71)
    const reset = await session.execute("design.reset", {})
    expect(reset.ok).toBe(true)
    expect(session.state().config).toEqual(profiles)
    expect(session.state().dirty).toBe(false)
    expect(await session.execute("design.undo", {})).toMatchObject({ ok: true })
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(71)
    expect(session.state().dirty).toBe(true)
  })

  it("handles empty sessions and all commands on an invalid stored resolution", async () => {
    const empty = await makeEditor({ initialConfig: profiles })
    const { session } = empty
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    await session.execute("design.undo", {})
    await session.execute("design.undo", {})
    expect(session.state().config).toEqual(profiles)
    // reset on initialConfig with a null baseline keeps the initial configuration
    expect(await session.execute("design.reset", {})).toMatchObject({ ok: true })
    expect(session.state().config).toEqual(profiles)

    const blank = (await makeEditor()).session
    expect(await blank.execute("design.setControl", { control: "readingWidth", value: 70 })).toMatchObject({
      ok: false, error: { code: "editor.config-invalid" },
    })
    expect(await blank.execute("design.options", {})).toMatchObject({
      ok: false, error: { code: "editor.config-invalid", errors: [] },
    })
    expect(await blank.execute("design.undo", {})).toMatchObject({ ok: false, error: { code: "editor.nothing-to-undo" } })
    expect(await blank.execute("design.redo", {})).toMatchObject({ ok: false, error: { code: "editor.nothing-to-redo" } })
    expect(await blank.execute("design.reset", {})).toMatchObject({ ok: true })
    expect(blank.state().localRevision).toBe(0)
    expect(await blank.execute("design.state", {})).toMatchObject({ ok: true, value: { origin: "empty", config: null } })
    expect(await blank.execute("design.publish", {})).toMatchObject({ ok: false, error: { code: "editor.config-invalid" } })
    expect(await blank.execute("design.save", {})).toMatchObject({ ok: false, error: { code: "editor.config-invalid" } })

    const invalidConfig = deepFreeze({ ...profiles, patterns: { editorial: "0.9.0", product: "1.0.0" } })
    const invalidDraft: DesignDraft = { context, config: invalidConfig, base: null, draftVersion: 1, state: "open", origin: "edit", restoredFrom: null }
    const repo: DesignRepository = { ...createInMemoryDesignRepository(), draft: async () => invalidDraft }
    const invalid = (await makeEditor({ repository: repo })).session
    expect(Array.isArray(invalid.state().resolution)).toBe(true)
    const options = await invalid.execute("design.options", {})
    expect(options).toMatchObject({ ok: false, error: { code: "editor.config-invalid" } })
    if (options.ok === false) expect((options.error as { errors?: unknown }).errors).toEqual(invalid.state().resolution)
    expect(await invalid.execute("design.state", {})).toMatchObject({ ok: true })
    expect(await invalid.execute("design.save", {})).toMatchObject({ ok: false, error: { code: "editor.config-invalid" } })
    expect(await invalid.execute("design.publish", {})).toMatchObject({ ok: false, error: { code: "editor.config-invalid" } })
  })

  it("rejects unknown commands with a typed result and no effect", async () => {
    const { session } = await makeEditor({ repository: await seedDraft() })
    const before = session.state()
    const result = await session.execute("design.unknown", { anything: true })
    expect(result).toEqual({
      ok: false,
      command: "design.unknown",
      error: { code: "editor.invalid-command", reason: { reason: "unknown-command" } },
    })
    expect(session.state()).toBe(before)
  })

  it("rejects input with extra fields and misplaced envelope fields with the documented codes", async () => {
    const { session } = await makeEditor({ repository: await seedDraft() })
    expect(await session.execute("design.setControl", { control: "readingWidth", value: 70, extra: 1 })).toMatchObject({
      ok: false, error: { code: "schema.invalid" },
    })
    expect(await session.execute("design.state", { confirmation: "token" })).toMatchObject({
      ok: false, error: { code: "schema.invalid" },
    })
    expect(await session.execute("design.save", {}, { discard: true })).toMatchObject({
      ok: false, error: { code: "editor.invalid-command" },
    })
    expect(await session.execute("design.publish", {}, { discard: true })).toMatchObject({
      ok: false, error: { code: "editor.invalid-command" },
    })
    expect(await session.execute("design.applyPreset", { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "merge" }, { confirmation: "x" })).toMatchObject({
      ok: false, error: { code: "editor.invalid-command" },
    })
    expect(await session.execute("design.setIdentity", { identity }, { confirmation: "x" })).toMatchObject({
      ok: false, error: { code: "editor.invalid-command" },
    })
  })
})
