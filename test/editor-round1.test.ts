import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { referenceManifest, resolveDesign } from "../src/core/index.ts"
import type { DesignConfig, DesignManifest, HostCapabilities, Identity } from "../src/core/index.ts"
import type { DesignDraft, DesignRepository } from "../src/publication/index.ts"
import { createInMemoryDesignRepository } from "../src/publication/index.ts"
import { createEditorSession, designOptions, type ConfirmationStore, type UserPreferenceValues } from "../src/editor/index.ts"
import type { DesignPublication } from "../src/publication/index.ts"
import { capabilities, context, deepFreeze, identity, profiles } from "./fixtures.ts"
import {
  allowPolicy,
  deferred,
  fakeClock,
  makeEditor,
  preferences,
  samplePresets,
  seedDraft,
  seedPublished,
  spyRepository,
  stubPublication,
} from "./editor-helpers.ts"

const userKeys = [
  "locale", "theme", "motion", "editorDensity", "editorPanel", "previewTheme", "previewMotion",
  "previewDefaultWidth", "previewCompare", "historyDepth", "undoAfterSave", "leaveWithUnsaved",
]

function memoryStore(): ConfirmationStore & { records: Map<string, { expiresAt: number; consumed: boolean }> } {
  const records = new Map<string, { expiresAt: number; consumed: boolean }>()
  return {
    records,
    async consume(key, input) {
      const now = input.now.getTime()
      const existing = records.get(key)
      if (existing) {
        if (now >= existing.expiresAt) return false
        if (existing.consumed) return false
        existing.consumed = true
        return true
      }
      if (now >= input.expiresAt.getTime()) {
        records.set(key, { expiresAt: input.expiresAt.getTime(), consumed: false })
        return false
      }
      records.set(key, { expiresAt: input.expiresAt.getTime(), consumed: true })
      return true
    },
  }
}

function hmacSecret(): string {
  return `hex:${randomBytes(32).toString("hex")}`
}

function withControl(config: DesignConfig, pattern: string, control: string, value: string | number): DesignConfig {
  const next = structuredClone(config) as unknown as {
    preferences: Record<string, { controls?: Record<string, string | number> }>
  }
  const profile = next.preferences[pattern] ?? {}
  profile.controls = { ...(profile.controls ?? {}), [control]: value }
  next.preferences[pattern] = profile
  return deepFreeze(next) as unknown as DesignConfig
}

describe("Round 1 I1: lockedOptions preserve allowed user preferences", () => {
  it("keeps unlocked preferences across updates, excludes locked keys from persistUser and reloads cleanly", async () => {
    for (const lockedOptions of [["theme"] as const, ["theme", "previewWidths", "undoAfterSave", "leaveWithUnsaved"] as const]) {
      const persisted: Record<string, unknown>[] = []
      const host = { theme: "system", editorPanel: "start", historyDepth: 10, editorDensity: "comfortable" }
      const organization = { editorPanel: "end", historyDepth: 20, editorDensity: "comfortable" }
      const user = { locale: "pt-BR", editorDensity: "compact" }
      const repository = await seedDraft()
      const harness = await makeEditor({
        repository,
        preferences: preferences({
          host, organization, user, lockedOptions: [...lockedOptions],
          persistUser: async value => { persisted.push(structuredClone(value) as unknown as Record<string, unknown>) },
        }),
      })
      const { session } = harness
      expect(session.preferences().diagnostics).toEqual([])
      expect(session.preferences().values).toMatchObject({
        locale: "pt-BR", editorDensity: "compact", editorPanel: "end", historyDepth: 20,
      })

      const patch = lockedOptions.length === 1 ? { motion: "reduced" as const } : { locale: "en" as const, motion: "reduced" as const }
      const updated = await session.updatePreferences(patch)
      expect(updated.ok, JSON.stringify(updated)).toBe(true)
      expect(session.preferences().diagnostics.filter(item => item.code === "editor.preferences-invalid")).toEqual([])
      expect(session.preferences().values).toMatchObject({
        locale: patch.locale ?? "pt-BR",
        motion: "reduced",
        editorDensity: "compact",
        editorPanel: "end",
        historyDepth: 20,
      })
      expect(persisted).toHaveLength(1)
      const saved = persisted[0]!
      for (const key of lockedOptions) expect(saved, `locked key ${key}`).not.toHaveProperty(key)
      for (const key of userKeys) {
        if ((lockedOptions as readonly string[]).includes(key)) continue
        expect(saved, `unlocked key ${key}`).toHaveProperty(key)
      }
      expect(saved.locale).toBe(patch.locale ?? "pt-BR")
      expect(saved.motion).toBe("reduced")

      const reduced = await session.updateSystemReducedMotion(true)
      expect(reduced.ok).toBe(true)
      expect(session.preferences().values.motion).toBe("reduced")
      expect(session.preferences().values.locale).toBe(patch.locale ?? "pt-BR")
      const inherited = await session.updateInheritedTheme("dark")
      expect(inherited.ok).toBe(true)
      expect(session.preferences().values.editorDensity).toBe("compact")
      expect(persisted).toHaveLength(1)

      const lockedPatch = await session.updatePreferences({ theme: "light" })
      expect(lockedPatch.ok).toBe(false)
      if (!lockedPatch.ok && lockedPatch.error.code === "editor.preferences-invalid") {
        expect(lockedPatch.error.option).toBe("theme")
        expect(lockedPatch.error.reason).toMatchObject({ layer: "user", issue: "locked" })
      }
      expect(persisted).toHaveLength(1)
      expect(session.preferences().values.theme).toBe("system")

      // The persisted value from this update is complete for the unlocked set and reloads cleanly.
      const reloaded = await makeEditor({
        repository,
        preferences: preferences({ host, organization, user: saved, lockedOptions: [...lockedOptions] }),
      })
      expect(reloaded.session.preferences().diagnostics.filter(item => item.code === "editor.preferences-invalid")).toEqual([])
      expect(reloaded.session.preferences().values).toMatchObject({
        locale: saved.locale,
        motion: "reduced",
        editorDensity: "compact",
        editorPanel: "end",
        historyDepth: 20,
      })
    }
  })
})

describe("Round 1 I2/I3: MCP lookup failures and HMAC replay dirty sessions", () => {
  it("rejects a replayed HMAC publish token in a dirty recreated session with equal localRevision", async () => {
    const repository = await seedDraft()
    const secret = hmacSecret()
    const store = memoryStore()
    const clock = fakeClock()
    const first = await makeEditor({
      repository, clock, sessionId: "shared-tab", tools: { sensitive: { publish: true } },
      confirmation: { mode: "hmac", secret, store, ttlMs: 60_000 },
    })
    await first.session.execute("design.setControl", { control: "readingWidth", value: 70 })
    await first.session.execute("design.undo", {})
    expect(first.session.state().localRevision).toBe(2)
    expect(first.session.state().dirty).toBe(false)
    const challenge = await first.session.execute("design.publish", {})
    expect(challenge.ok).toBe(false)
    if (challenge.ok) throw new Error("expected challenge")
    expect(challenge.error.code).toBe("editor.confirmation-required")
    const token = (challenge.error as { confirmation: string }).confirmation

    const second = await makeEditor({
      repository, clock: fakeClock(), sessionId: "shared-tab", tools: { sensitive: { publish: true } },
      confirmation: { mode: "hmac", secret, store, ttlMs: 60_000 },
    })
    await second.session.execute("design.setControl", { control: "readingWidth", value: 70 })
    await second.session.execute("design.setControl", { control: "readingWidth", value: 71 })
    const before = second.session.state()
    expect(before).toMatchObject({ dirty: true, localRevision: 2, canUndo: true })
    expect(before.config?.preferences.editorial?.controls?.readingWidth).toBe(71)
    const result = await second.session.execute("design.publish", {}, { confirmation: token })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe("editor.unsaved-changes")
    expect(second.session.state()).toBe(before)
    expect(second.session.state()).toMatchObject({ dirty: true, localRevision: 2, canUndo: true })
    expect(second.session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(71)
    expect((await repository.head(context))).toBeNull()
    expect((await repository.draft(context))?.state).toBe("open")
    expect((await repository.draft(context))?.draftVersion).toBe(1)
  })

  it("rejects a replayed HMAC replace-preset token in a dirty recreated session without replacing local work", async () => {
    const repository = await seedDraft()
    const secret = hmacSecret()
    const store = memoryStore()
    const clock = fakeClock()
    const first = await makeEditor({
      repository, clock, sessionId: "shared-tab", presets: samplePresets,
      tools: { sensitive: { presetReplace: true } },
      confirmation: { mode: "hmac", secret, store, ttlMs: 60_000 },
    })
    await first.session.execute("design.setControl", { control: "readingWidth", value: 70 })
    expect(first.session.state().localRevision).toBe(1)
    const challenge = await first.session.execute(
      "design.applyPreset",
      { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "replace" },
      { discard: true },
    )
    expect(challenge.ok).toBe(false)
    if (challenge.ok) throw new Error("expected challenge")
    const token = (challenge.error as { confirmation: string }).confirmation

    const second = await makeEditor({
      repository, clock: fakeClock(), sessionId: "shared-tab", presets: samplePresets,
      tools: { sensitive: { presetReplace: true } },
      confirmation: { mode: "hmac", secret, store, ttlMs: 60_000 },
    })
    await second.session.execute("design.setControl", { control: "readingWidth", value: 71 })
    const before = second.session.state()
    expect(before).toMatchObject({ dirty: true, localRevision: 1, canUndo: true })
    const result = await second.session.execute(
      "design.applyPreset",
      { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "replace" },
      { discard: true, confirmation: token },
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe("editor.confirmation-stale")
    expect(second.session.state()).toBe(before)
    expect(second.session.state()).toMatchObject({ dirty: true, localRevision: 1, canUndo: true })
    expect(second.session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(71)
    expect((await repository.draft(context))?.draftVersion).toBe(1)
    expect((await repository.draft(context))?.config).toEqual(profiles)
  })
})

describe("Round 1 I4: designOptions allowed matches an exhaustive resolveDesign check", () => {
  it("matches resolveDesign for every choice value of the reference manifest and chained constraints, including range limits", () => {
    const referenceStarts: { readonly name: string; readonly config: DesignConfig }[] = [
      { name: "editorial", config: profiles },
      { name: "product-defaults", config: deepFreeze({ ...profiles, activePattern: "product", patterns: { editorial: "1.0.0", product: "1.0.0" }, preferences: {} }) },
      { name: "product-constraint-active", config: deepFreeze({ ...profiles, activePattern: "product", patterns: { editorial: "1.0.0", product: "1.0.0" }, preferences: { product: { controls: { density: "comfortable", previewEffects: "on" } } } }) },
      { name: "product-compact-off", config: deepFreeze({ ...profiles, activePattern: "product", patterns: { editorial: "1.0.0", product: "1.0.0" }, preferences: { product: { controls: { density: "compact", previewEffects: "off" } } } }) },
    ]

    const verify = (manifest: DesignManifest, hostCapabilities: HostCapabilities, config: DesignConfig, label: string) => {
      const result = designOptions({ context, capabilities: hostCapabilities, manifest, config })
      expect(result.ok, label).toBe(true)
      if (!result.ok) return
      const activeId = config.activePattern
      const active = manifest.patterns.find(pattern => pattern.id === activeId)
      if (!active) throw new Error("missing active pattern")
      for (const [controlId, definition] of Object.entries(active.controls)) {
        const option = result.value.controls[controlId]
        if (definition.kind === "choice") {
          expect(option?.kind, `${label} ${activeId}.${controlId}`).toBe("choice")
          if (!option || option.kind !== "choice") continue
          expect(option.values.map(item => item.value)).toEqual([...definition.values])
          for (const offered of option.values) {
            const candidate = withControl(config, activeId, controlId, String(offered.value))
            const resolved = resolveDesign({ context, capabilities: hostCapabilities, manifest, config: candidate })
            expect(offered.allowed, `${label} ${activeId}.${controlId}=${String(offered.value)}`).toBe(resolved.ok)
            const resolvedErrors = resolved.ok ? [] : resolved.errors
            if (!offered.allowed) {
              expect(typeof offered.code, `${label} ${activeId}.${controlId}=${String(offered.value)}`).toBe("string")
              expect(offered.reason, `${label} ${activeId}.${controlId}=${String(offered.value)}`).toBeTruthy()
              expect(offered.code).toBe(resolvedErrors[0]?.code)
              expect(offered.reason).toEqual(resolvedErrors[0]?.reason)
            } else {
              expect(offered.code).toBeUndefined()
              expect(offered.reason).toBeUndefined()
            }
          }
        } else if (definition.kind === "range") {
          expect(option?.kind, `${label} ${activeId}.${controlId}`).toBe("range")
          if (!option || option.kind !== "range") continue
          for (const value of [definition.min, definition.max]) {
            const candidate = withControl(config, activeId, controlId, value)
            const resolved = resolveDesign({ context, capabilities: hostCapabilities, manifest, config: candidate })
            // Bounds stay inside the domain offered by the range projection; an active
            // constraint may still reject the combination, but never as control.invalid.
            if (!resolved.ok) {
              expect(resolved.errors.some(error => error.code === "control.invalid"), `${label} bound ${value}`).toBe(false)
            }
          }
        }
      }
    }

    for (const start of referenceStarts) verify(referenceManifest, capabilities, start.config, start.name)

    // Chained constraints: a choice on a changes b, which then restricts c; also a range boundary participates.
    const chained: DesignManifest = deepFreeze({
      patterns: [{
        kind: "concrete",
        id: "chain",
        version: "1.0.0",
        controls: {
          width: { kind: "range", min: 0, max: 10, step: 1, unit: "px", default: 5 },
          a: { kind: "choice", values: ["x", "y", "z"], default: "x" },
          b: { kind: "choice", values: ["m", "n"], default: "m" },
          c: { kind: "choice", values: ["p", "q"], default: "p" },
        },
        constraints: [
          { control: "a", equals: "y", target: "b", allowed: ["n"] },
          { control: "b", equals: "n", target: "c", allowed: ["q"] },
          { control: "width", equals: 10, target: "a", allowed: ["x"] },
        ],
        sections: { hero: { variants: ["only"], default: "only" } },
      }],
    })
    const hostCapabilities: HostCapabilities = {
      sections: [{ id: "intro", type: "hero" }],
      renderers: { hero: ["only"] },
      fonts: { "serif-sans": capabilities.fonts["serif-sans"]! },
    }
    const chainIdentity: Identity = { ...identity, radius: 4 }
    const chainConfig = (controls: Record<string, string | number>): DesignConfig => deepFreeze({
      schemaVersion: 1, context, identity: chainIdentity, activePattern: "chain",
      patterns: { chain: "1.0.0" }, preferences: { chain: { controls } },
    })
    verify(chained, hostCapabilities, chainConfig({}), "chain-defaults")
    verify(chained, hostCapabilities, chainConfig({ a: "y", b: "n", c: "q" }), "chain-active")
    verify(chained, hostCapabilities, chainConfig({ width: 10, a: "x", b: "m", c: "p" }), "chain-width-boundary")
  })
})

describe("Round 1 class 2: setPattern, migration, telemetry, manifest, state and ordering", () => {
  it("setPattern reports core-consistent expected versions for old stored and nonexistent versions and completes Hybrid sources", async () => {
    const manifestWithNewEditorial: DesignManifest = deepFreeze({
      patterns: referenceManifest.patterns.map(pattern =>
        pattern.id === "editorial" ? { ...pattern, version: "1.1.0" } : pattern),
    })
    // Request a nonexistent version from a current stored version: mirrors core pattern.version-mismatch.
    {
      const { session } = await makeEditor({ repository: await seedDraft() })
      const result = await session.execute("design.setPattern", { pattern: "editorial", version: "9.9.9" })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe("pattern.version-mismatch")
        const candidate = deepFreeze({
          ...profiles,
          activePattern: "editorial",
          patterns: { ...profiles.patterns, editorial: "9.9.9" },
        })
        const core = resolveDesign({ context, capabilities, manifest: referenceManifest, config: candidate })
        expect(core.ok).toBe(false)
        if (!core.ok) {
          expect(result.error.reason).toEqual(core.errors[0]?.reason)
          expect((result.error as { errors?: unknown }).errors).toEqual(core.errors)
        }
      }
    }
    // Old stored version migrating to a nonexistent intermediate request: expected is the registered manifest version.
    {
      const oldConfig = deepFreeze({ ...profiles, patterns: { editorial: "0.9.0", product: "1.0.0" } })
      const draft: DesignDraft = { context, config: oldConfig, base: null, draftVersion: 1, state: "open", origin: "edit", restoredFrom: null }
      const repo: DesignRepository = { ...createInMemoryDesignRepository(), draft: async () => draft }
      const { session } = await makeEditor({ repository: repo, manifest: manifestWithNewEditorial })
      const result = await session.execute("design.setPattern", { pattern: "editorial", version: "1.0.0" })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe("pattern.version-mismatch")
        expect(result.error.reason).toMatchObject({ expected: "1.1.0" })
      }
    }
    // Switching to a Hybrid completes missing source versions from the manifest.
    {
      const sparseConfig: DesignConfig = deepFreeze({
        schemaVersion: 1 as const, context, identity, activePattern: "editorial",
        patterns: { editorial: "1.0.0" },
        preferences: { editorial: { controls: { readingWidth: 72 } } },
      })
      const draft: DesignDraft = { context, config: sparseConfig, base: null, draftVersion: 1, state: "open", origin: "edit", restoredFrom: null }
      const repo: DesignRepository = { ...createInMemoryDesignRepository(), draft: async () => draft }
      const { session } = await makeEditor({ repository: repo })
      const result = await session.execute("design.setPattern", { pattern: "hybrid", version: "1.0.0" })
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(session.state().config?.patterns).toEqual({ editorial: "1.0.0", product: "1.0.0", hybrid: "1.0.0" })
        expect(Array.isArray(session.state().resolution)).toBe(false)
      }
    }
  })

  it("migrate without any step does not save or bump draftVersion or notify", async () => {
    const spy = spyRepository(await seedDraft())
    const { session } = await makeEditor({ repository: spy.repository })
    spy.calls.length = 0
    const events: unknown[] = []
    session.subscribe(snapshot => events.push(snapshot))
    const before = session.state()
    const result = await session.execute("design.migrate", {})
    expect(result.ok).toBe(true)
    expect(session.state()).toBe(before)
    expect(events).toEqual([])
    expect(spy.calls.filter(call => call === "saveDraft")).toEqual([])
    expect((await spy.repository.draft(context))?.draftVersion).toBe(1)
  })

  it("publish disabled precedes unsaved-changes and draft-not-found", async () => {
    // Dirty draft session, publish disabled by default.
    {
      const { session } = await makeEditor({ repository: await seedDraft() })
      await session.execute("design.setControl", { control: "readingWidth", value: 70 })
      expect(await session.execute("design.publish", {})).toMatchObject({
        ok: false, error: { code: "editor.action-disabled" },
      })
    }
    // Clean head session without an open draft, publish disabled by default.
    {
      const { session } = await makeEditor({ repository: (await seedPublished()).repository })
      expect(session.state().origin).toBe("head")
      expect(await session.execute("design.publish", {})).toMatchObject({
        ok: false, error: { code: "editor.action-disabled" },
      })
    }
  })

  it("first publication summary effective flags follow D-024 for an active Hybrid", async () => {
    const hybridManifest = deepFreeze({
      patterns: referenceManifest.patterns.map(pattern => {
        if (pattern.id === "hybrid") {
          return {
            ...pattern,
            sections: {
              hero: { default: { pattern: "editorial", variant: "typographic" } },
              articles: { default: { pattern: "editorial", variant: "list" } },
              projects: { default: { pattern: "editorial", variant: "list" } },
            },
          }
        }
        return pattern
      }),
    }) as unknown as DesignManifest
    const hybridConfig: DesignConfig = deepFreeze({
      schemaVersion: 1, context, identity, activePattern: "hybrid",
      patterns: { editorial: "1.0.0", product: "1.0.0", hybrid: "1.0.0" },
      preferences: {
        hybrid: { controls: { readingWidth: 70 } },
        editorial: { controls: { readingWidth: 72, motion: "none" } },
        product: { controls: { density: "compact", previewEffects: "off" } },
      },
    })
    const repository = createInMemoryDesignRepository()
    await repository.saveDraft(context, {
      config: hybridConfig, base: null, state: "open", origin: "edit", restoredFrom: null,
    }, { draftVersion: null })
    const { session } = await makeEditor({
      repository, manifest: hybridManifest, capabilities,
      tools: { sensitive: { publish: true } },
    })
    const challenge = await session.execute("design.publish", {})
    expect(challenge.ok).toBe(false)
    if (challenge.ok) throw new Error("expected challenge")
    const summary = (challenge.error as { summary?: { changes?: readonly { path: readonly (string | number)[]; effective: boolean }[]; changesError?: unknown } }).summary
    expect(summary?.changes).toBeTruthy()
    expect(summary?.changesError).toBeUndefined()
    const changes = summary!.changes!
    const effectiveAt = (path: readonly (string | number)[]) => changes.find(change =>
      JSON.stringify(change.path) === JSON.stringify(path))?.effective
    // Active pattern, identity and whole profiles follow diffDesign rules.
    expect(effectiveAt(["activePattern"])).toBe(true)
    // editorial is used by articles; its readingWidth is shadowed by the Hybrid's own readingWidth.
    expect(effectiveAt(["preferences", "editorial", "controls", "readingWidth"])).toBe(false)
    expect(effectiveAt(["preferences", "editorial", "controls", "motion"])).toBe(true)
    // product is not used by any Hybrid section default; nothing in its profile is effective.
    const productChanges = changes.filter(change => change.path[0] === "preferences" && change.path[1] === "product")
    expect(productChanges.length).toBeGreaterThan(0)
    expect(productChanges.every(change => change.effective === false)).toBe(true)
  })

  it("shares the exact manifest reference with the publication and validates against later mutations", async () => {
    const mutable = structuredClone(referenceManifest) as unknown as {
      patterns: { id: string; controls: Record<string, unknown>; sections: Record<string, { variants?: string[]; default?: unknown }>; version: string; kind: string }[]
    }
    const manifest = mutable as unknown as DesignManifest
    const repository = await seedDraft()
    const { session } = await makeEditor({ repository, manifest })
    // Add a new control to the shared manifest after session creation; a cloned manifest would reject it.
    const editorial = (manifest.patterns as readonly unknown[]).find(item => (item as { id: string }).id === "editorial") as {
      controls: Record<string, unknown>
    }
    editorial.controls.extra = { kind: "choice", values: ["a", "b"], default: "a" }
    const result = await session.execute("design.setControl", { control: "extra", value: "b" })
    expect(result).toMatchObject({ ok: true })
    const options = await session.execute("design.options", {})
    expect(options.ok).toBe(true)
    if (options.ok && options.command === "design.options") {
      expect(options.value.controls).toHaveProperty("extra")
    }
  })

  it("keeps state() reference across preference updates and forced dispose between port return and continuation", async () => {
    {
      const { session } = await makeEditor({
        repository: await seedDraft(),
        preferences: preferences({ persistUser: async () => {} }),
      })
      const beforeState = session.state()
      const beforePreferences = session.preferences()
      expect(await session.updatePreferences({ theme: "dark" })).toMatchObject({ ok: true })
      expect(session.state()).toBe(beforeState)
      expect(session.preferences()).not.toBe(beforePreferences)
      expect(await session.updateSystemReducedMotion(true)).toMatchObject({ ok: true })
      expect(session.state()).toBe(beforeState)
      expect(await session.updateInheritedTheme("dark")).toMatchObject({ ok: true })
      expect(session.state()).toBe(beforeState)
    }
    {
      const initialDraft: DesignDraft = {
        context, config: profiles, base: null, draftVersion: 1, state: "open", origin: "edit", restoredFrom: null,
      }
      const savedDraft: DesignDraft = {
        context, config: edited(profiles), base: null, draftVersion: 2, state: "open", origin: "edit", restoredFrom: null,
      }
      let releaseSave: ((value: { ok: true; value: DesignDraft }) => void) | undefined
      let activeSession: Awaited<ReturnType<typeof createEditorSession>> | undefined
      const publication = stubPublication({
        draft: async () => ({ ok: true, value: initialDraft }),
        published: async () => ({ ok: true, value: null }),
        saveDraft: (() => {
          const thenable = {
            then(resolve: (value: { ok: true; value: DesignDraft }) => void) {
              releaseSave = resolve
              resolve({ ok: true, value: savedDraft })
              queueMicrotask(() => activeSession!.dispose({ forced: true, reason: "shutdown" }))
            },
          }
          return thenable as unknown as Promise<{ ok: true; value: DesignDraft }>
        }) as DesignPublication["saveDraft"],
      })
      const session = await createEditorSession({
        publication, policy: allowPolicy(), clock: fakeClock(), context, actor: "ana", sessionId: "tab-1",
        capabilities, manifest: referenceManifest,
      })
      activeSession = session
      const before = session.state()
      const events: unknown[] = []
      session.subscribe(snapshot => events.push(snapshot))
      const result = await session.execute("design.save", {})
      expect(result).toMatchObject({
        ok: false, command: "design.save",
        error: { code: "editor.session-expired", reason: { writeDelivered: true } },
      })
      expect(releaseSave).toBeTypeOf("function")
      await Promise.resolve()
      await Promise.resolve()
      expect(session.state()).toBe(before)
      expect(session.state().config).toEqual(profiles)
      expect(session.state().draft).toEqual({ draftVersion: 1, open: true })
      expect(events).toEqual([])
    }
  })

  it("prunes expired session tokens by the session Clock while retaining consumed tokens until expiry and verifies HMAC in constant time", async () => {
    // Session-mode pruning and retention classification.
    {
      const clock = fakeClock()
      const base = await seedDraft()
      const repo: DesignRepository = {
        ...base,
        commitPublication: async () => { throw new Error("commit-outcome-unknown") },
      }
      const { session } = await makeEditor({
        repository: repo, clock, tools: { sensitive: { publish: true } },
        confirmation: { mode: "session", ttlMs: 1000 },
      })
      const first = await session.execute("design.publish", {})
      const token = (first.ok ? "" : (first.error as { confirmation: string }).confirmation)
      expect(await session.execute("design.publish", {}, { confirmation: token })).toMatchObject({
        ok: false, error: { code: "editor.infrastructure-failed" },
      })
      // Reused before expiry -> confirmation-reused.
      expect(await session.execute("design.publish", {}, { confirmation: token })).toMatchObject({
        ok: false, error: { code: "editor.confirmation-reused" },
      })
      clock.advance(1000)
      // New challenge prunes expired records using the same Clock.
      const next = await session.execute("design.publish", {})
      expect(next.ok).toBe(false)
      const old = await session.execute("design.publish", {}, { confirmation: token })
      expect(old).toMatchObject({ ok: false, error: { code: "editor.confirmation-expired" } })
      const nextToken = (next.ok ? "" : (next.error as { confirmation: string }).confirmation)
      expect(nextToken).not.toBe(token)
    }
    // HMAC verification uses crypto.subtle.verify.
    {
      let verifyCalls = 0
      const subtleProto = Object.getPrototypeOf(globalThis.crypto.subtle) as { verify: (...args: unknown[]) => Promise<boolean> }
      const original = subtleProto.verify
      subtleProto.verify = function (...args: unknown[]) {
        verifyCalls++
        return original.apply(this, args)
      }
      try {
        const base = await seedDraft()
        const repo: DesignRepository = {
          ...base,
          commitPublication: async () => { throw new Error("commit-outcome-unknown") },
        }
        const { session } = await makeEditor({
          repository: repo, tools: { sensitive: { publish: true } },
          confirmation: { mode: "hmac", secret: hmacSecret(), store: memoryStore() },
        })
        const challenge = await session.execute("design.publish", {})
        const token = (challenge.ok ? "" : (challenge.error as { confirmation: string }).confirmation)
        expect(await session.execute("design.publish", {}, { confirmation: token })).toMatchObject({
          ok: false, error: { code: "editor.infrastructure-failed" },
        })
        expect(verifyCalls).toBeGreaterThan(0)
        const tampered = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A")
        expect(await session.execute("design.publish", {}, { confirmation: tampered })).toMatchObject({
          ok: false, error: { code: "editor.confirmation-stale" },
        })
      } finally {
        subtleProto.verify = original
      }
    }
  })

  it("keeps commands, preferences and leaves usable when the telemetry clock or callback fails", async () => {
    const clock = fakeClock()
    const broken = {
      now: () => { throw new Error("secret-clock-message") },
      advance: clock.advance,
      set: clock.set,
    }
    const events: unknown[] = []
    const { session } = await makeEditor({
      repository: await seedDraft(),
      clock: broken,
      telemetry: event => { events.push(event) },
    })
    expect(await session.execute("design.state", {})).toMatchObject({ ok: true })
    expect(await session.updatePreferences({ theme: "dark" })).toMatchObject({ ok: true })
    expect(await session.requestLeave({ intent: "navigate", decision: "cancel" })).toEqual({ status: "cancelled" })
    expect(() => session.dispose({ forced: true, reason: "logout" })).not.toThrow()
    expect(events).toEqual([])
  })

  it("documentation, spec and package metadata describe the implemented M3b without stale promises", () => {
    const editorDoc = readFileSync("docs/editor.md", "utf8")
    expect(editorDoc).not.toContain("or HMAC/tool configuration")
    expect(editorDoc).toContain("invalid ports, tools or confirmation (including HMAC)")
    expect(editorDoc).not.toContain("Fonts, contrast pairs per theme and labels are included")
    expect(editorDoc).toContain("session.preferences().labels")
    const spec = readFileSync("specs/005-editor-adapters.md", "utf8")
    expect(spec.slice(0, 600)).toContain("M3b (0.8.0)")
    expect(spec.slice(0, 800)).not.toContain("M3b (0.8.0) e M3c (0.9.0) aguardam")
    const exportsSection = spec.slice(spec.indexOf("**Exportações e assets.**"), spec.indexOf("**Sessão por aba no manual.**"))
    expect(exportsSection).not.toContain("buildCatalogs")
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { description: string }
    expect(pkg.description).toContain("headless editor")
    expect(pkg.description).toContain("design MCP")
    const skill = readFileSync("src/mcp/skills/morpheus-design/SKILL.md", "utf8")
    expect(skill).not.toContain("with the draft version loaded by the session")
    expect(skill).toContain("design_save")
  })
})

function edited(config: DesignConfig): DesignConfig {
  return deepFreeze({
    ...config,
    preferences: { ...config.preferences, editorial: { controls: { readingWidth: 66 } } },
  })
}
