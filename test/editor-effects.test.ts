import { randomBytes } from "node:crypto"
import { describe, expect, it } from "vitest"
import { referenceManifest } from "../src/core/index.ts"
import type { DesignConfig, DesignManifest, MigrationRegistry, PresetRegistry } from "../src/core/index.ts"
import { createEditorSession, DESIGN_COMMANDS } from "../src/editor/index.ts"
import type { ConfirmationStore, EditorSession, ExecuteResult } from "../src/editor/index.ts"
import { createDesignPublication, createInMemoryDesignRepository } from "../src/publication/index.ts"
import type { DesignRepository, PublicationAction, PublicationPolicy } from "../src/publication/index.ts"
import { capabilities, context, deepFreeze, profiles } from "./fixtures.ts"
import { allowPolicy, deferred, fakeClock, makeEditor, preferences, samplePresets, seedDraft, seedPublished, stubPublication } from "./editor-helpers.ts"

const width = (config: DesignConfig | null | undefined) => config?.preferences.editorial?.controls?.readingWidth
const withWidth = (value: number, patterns = profiles.patterns): DesignConfig => deepFreeze({
  ...profiles, patterns, preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: value } } },
})

function tokenOf(result: ExecuteResult): string {
  if (result.ok || result.error.code !== "editor.confirmation-required") throw new Error(`expected a challenge: ${JSON.stringify(result)}`)
  return (result.error as { confirmation: string }).confirmation
}

const presetAt = (readingWidth: number) => ({
  presets: [{ id: "focus", version: "1.0.0", pattern: "editorial", patternVersion: "1.0.0", activate: true, controls: { readingWidth } }],
})
const applyFocus = (mode: "merge" | "replace") => ({ preset: { id: "focus", version: "1.0.0" }, mode })

const manifestAt = (version: string): DesignManifest => deepFreeze({
  patterns: referenceManifest.patterns.map(pattern => pattern.id === "editorial" ? { ...pattern, version } : pattern),
})
const lossy = (): MigrationRegistry => ({
  patterns: [{ pattern: "editorial", from: "1.0.0", to: "1.1.0", steps: [{ op: "dropControl", control: "readingWidth" }] }],
})
const lossless = (): MigrationRegistry => ({
  patterns: [{ pattern: "editorial", from: "1.0.0", to: "1.1.0", steps: [{ op: "mapControlValue", control: "readingWidth", from: 72, to: 80 }] }],
})

function atomicStore(): ConfirmationStore & { readonly keys: string[] } {
  const keys: string[] = []
  return {
    keys,
    async consume(key, { expiresAt, now }) {
      if (now >= expiresAt || keys.includes(key)) return false
      keys.push(key)
      return true
    },
  }
}
const hmac = (store: ConfirmationStore) => ({ mode: "hmac" as const, secret: `hex:${randomBytes(32).toString("hex")}`, store })

describe("an applied change is answered before listeners run", () => {
  const cases: readonly { readonly name: string; readonly run: (session: EditorSession) => Promise<{ readonly ok: boolean }> }[] = [
    { name: "design.setControl", run: session => session.execute("design.setControl", { control: "readingWidth", value: 64 }) },
    { name: "design.undo", run: session => session.execute("design.undo", {}) },
    { name: "design.reset", run: session => session.execute("design.reset", {}) },
    { name: "updatePreferences", run: session => session.updatePreferences({ theme: "dark" }) },
    { name: "updateSystemReducedMotion", run: session => session.updateSystemReducedMotion(true) },
    { name: "updateInheritedTheme", run: session => session.updateInheritedTheme("dark") },
  ]
  for (const { name, run } of cases) {
    it(`${name}: a listener that closes the session keeps the applied result and stops the other listeners`, async () => {
      const outcomes: string[] = []
      const { session } = await makeEditor({
        repository: await seedDraft(),
        preferences: preferences({ host: { theme: "inherit" } }),
        telemetry: event => { outcomes.push(`${event.command}:${event.outcome}`) },
      })
      await session.execute("design.setControl", { control: "readingWidth", value: 70 })
      const before = { state: session.state(), preferences: session.preferences() }
      const heard: string[] = []
      session.subscribe(() => { heard.push("first"); session.dispose({ forced: true, reason: "logout" }) })
      session.subscribe(() => { heard.push("second") })
      outcomes.length = 0
      const result = await run(session)
      expect(result.ok).toBe(true)
      expect(heard).toEqual(["first"])
      expect(session.state() === before.state && session.preferences() === before.preferences).toBe(false)
      expect(outcomes).toEqual(name.startsWith("design.") ? [`${name}:ok`, "session.dispose:forced-dispose"] : ["session.dispose:forced-dispose"])
      expect(await session.execute("design.state", {})).toMatchObject({ ok: false, error: { code: "editor.session-expired" } })
    })
  }

  it("a telemetry callback that closes the session does not turn the applied change into an expired one", async () => {
    let session: EditorSession | undefined
    let heard = 0
    const harness = await makeEditor({
      repository: await seedDraft(),
      telemetry: event => { if (event.outcome === "ok") session?.dispose({ forced: true, reason: "shutdown" }) },
    })
    session = harness.session
    session.subscribe(() => { heard++ })
    expect(await session.execute("design.setControl", { control: "readingWidth", value: 70 })).toMatchObject({ ok: true, value: { localRevision: 1 } })
    expect(session.state().localRevision).toBe(1)
    expect(heard).toBe(0)
  })

  it("does not call a listener removed by another listener, and keeps repeated subscriptions independent", async () => {
    const { session } = await makeEditor({ repository: await seedDraft() })
    const heard: string[] = []
    session.subscribe(() => { heard.push("a"); removeB() })
    const removeB = session.subscribe(() => { heard.push("b") })
    const shared = () => { heard.push("shared") }
    const removeFirst = session.subscribe(shared)
    session.subscribe(shared)
    removeFirst()
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    expect(heard).toEqual(["a", "shared"])
  })
})

describe("authorization is asked again after every read, before anything is applied or returned", () => {
  function revocable(): PublicationPolicy & { denied: PublicationAction | null } {
    const policy: PublicationPolicy & { denied: PublicationAction | null } = {
      denied: null,
      authorize: async ({ action }) => ({ allowed: action !== policy.denied }),
    }
    return policy
  }

  it("design.reload with discard keeps local work when draft.read is revoked while it reads", async () => {
    const base = await seedDraft()
    const policy = revocable()
    const gate = deferred<void>()
    let reading = false
    let hold = false
    const repository: DesignRepository = {
      ...base,
      head: async (...args) => {
        if (hold) { reading = true; await gate.promise }
        return base.head(...args)
      },
    }
    const { session } = await makeEditor({ repository, policy })
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const other = await makeEditor({ repository: base, sessionId: "tab-2" })
    await other.session.execute("design.setControl", { control: "readingWidth", value: 66 })
    await other.session.execute("design.save", {})
    const before = session.state()
    let heard = 0
    session.subscribe(() => { heard++ })
    hold = true
    const pending = session.execute("design.reload", {}, { discard: true })
    while (!reading) await Promise.resolve()
    policy.denied = "draft.read"
    gate.resolve()
    expect(await pending).toEqual({
      ok: false, command: "design.reload", error: { code: "publication.unauthorized", reason: { action: "draft.read" } },
    })
    expect(session.state()).toBe(before)
    expect(session.state()).toMatchObject({ dirty: true, canUndo: true, localRevision: 1 })
    expect(heard).toBe(0)
  })

  it("creates no session when a load permission is revoked at any call before the last answer", async () => {
    const base = await seedDraft()
    for (const action of ["draft.read", "published.read"] as const) {
      for (let point = 0; ; point++) {
        const calls: string[] = []
        const policy = revocable()
        const count = (name: string) => { if (calls.push(name) === point + 1) policy.denied = action }
        const service = createDesignPublication({
          repository: base, policy: allowPolicy(), clock: fakeClock(), events: { deliver: async () => {} }, manifest: referenceManifest,
        })
        const loading = createEditorSession({
          publication: {
            ...service,
            draft: async request => { count("draft"); return service.draft(request) },
            published: async request => { count("published"); return service.published(request) },
          },
          policy: { authorize: async request => { count(request.action); return policy.authorize(request) } },
          clock: fakeClock(), context, actor: "ana", sessionId: "tab-1", capabilities, manifest: referenceManifest,
        })
        const outcome = await loading.then(() => "loaded", (error: unknown) => error)
        const label = `${action} at ${point}: ${calls.join(" ")}`
        const lastRead = calls.lastIndexOf("published")
        if (point > calls.lastIndexOf(action)) {
          expect(outcome, label).toBe("loaded")
          expect(calls.slice(lastRead + 1), label).toEqual(["draft.read", "published.read"])
          break
        }
        expect(outcome, label).toEqual({ code: "publication.unauthorized", reason: { action } })
      }
    }
  })

  it("does not return revision data, a summary or a token when the read permission is revoked while reading", async () => {
    const { repository: base, service } = await seedPublished()
    await service.saveDraft({ context, actor: "ana", config: withWidth(64), expectedDraftVersion: 2 })
    for (const [command, input, action] of [
      ["design.revision", { number: 1 }, "revision.read"],
      ["design.revisions", { limit: 5 }, "revision.list"],
      ["design.compare", { from: 1, to: "draft" }, "compare"],
      ["design.publish", {}, "draft.read"],
      ["design.restore", { revision: 1, replace: true }, "revision.read"],
    ] as const) {
      const policy = revocable()
      let armed = false
      const revoke = <T extends unknown[], R>(method: (...args: T) => Promise<R>) => async (...args: T): Promise<R> => {
        const value = await method(...args)
        if (armed) policy.denied = action
        return value
      }
      const service = createDesignPublication({
        repository: base, policy: allowPolicy(), clock: fakeClock(), events: { deliver: async () => {} }, manifest: referenceManifest,
      })
        const session = await createEditorSession({
        publication: { ...service, draft: revoke(service.draft), revision: revoke(service.revision), revisions: revoke(service.revisions), compare: revoke(service.compare) },
        policy, clock: fakeClock(), context, actor: "ana", sessionId: "tab-1", capabilities, manifest: referenceManifest,
        tools: { sensitive: { publish: true, restoreReplace: true } },
      })
      armed = true
      expect(await session.execute(command, input), command).toEqual({
        ok: false, command, error: { code: "publication.unauthorized", reason: { action } },
      })
    }
  })
})

describe("what is written is exactly what was confirmed", () => {
  it("applyPreset replace never writes other values when the registry changes while the token is consumed", async () => {
    const presets = presetAt(64)
    const store: ConfirmationStore = {
      consume: async () => {
        presets.presets[0]!.controls.readingWidth = 66
        return true
      },
    }
    const { session, repository } = await makeEditor({
      repository: await seedDraft(), presets, tools: { sensitive: { presetReplace: true } }, confirmation: hmac(store),
    })
    const before = session.state()
    let heard = 0
    session.subscribe(() => { heard++ })
    const challenge = await session.execute("design.applyPreset", applyFocus("replace"))
    const summary = (challenge as { error: { summary: { changes: readonly { after: unknown }[] } } }).error.summary
    expect(summary.changes.map(change => change.after)).toEqual([64])
    expect(await session.execute("design.applyPreset", applyFocus("replace"), { confirmation: tokenOf(challenge) })).toEqual({
      ok: false, command: "design.applyPreset", error: { code: "editor.confirmation-stale" },
    })
    expect(await repository.draft(context)).toMatchObject({ draftVersion: 1, config: profiles })
    expect(session.state()).toBe(before)
    expect(heard).toBe(0)
  })

  it("keeps the manifest, presets and migrations given at creation, so a host change needs a new session", async () => {
    const manifest = structuredClone(referenceManifest) as DesignManifest
    const presets = presetAt(64)
    const { session, repository } = await makeEditor({ repository: await seedDraft(), manifest, presets })
    const before = session.state()
    let heard = 0
    session.subscribe(() => { heard++ })
    const editorial = manifest.patterns.find(pattern => pattern.id === "editorial")!
    ;(editorial.controls as Record<string, unknown>).extra = { kind: "choice", values: ["a", "b"], default: "a" }
    presets.presets[0]!.controls.readingWidth = 66
    expect(session.state()).toBe(before)
    const options = await session.execute("design.options", {})
    expect(options.ok && "controls" in options.value && Object.keys(options.value.controls)).not.toContain("extra")
    expect(await session.execute("design.setControl", { control: "extra", value: "b" })).toMatchObject({ ok: false, error: { code: "control.unknown" } })
    expect(session.state()).toBe(before)
    expect(heard).toBe(0)
    // The service reads the changed registry, so a merge conflicts instead of storing what this session never computed.
    expect(await session.execute("design.applyPreset", applyFocus("merge"))).toMatchObject({
      ok: false, error: { code: "draft.conflict", reason: { draftVersion: 1, issue: "unexpected-result" } },
    })
    expect(await repository.draft(context)).toMatchObject({ draftVersion: 1, config: profiles })
    expect(session.state()).toBe(before)
  })

  it("a denied call neither recomputes the resolution nor notifies after the host changes its manifest", async () => {
    const policy = allowPolicy()
    let denied = false
    const manifest = structuredClone(referenceManifest) as DesignManifest
    const { session } = await makeEditor({
      repository: await seedDraft(), manifest,
      policy: { authorize: async request => denied ? { allowed: false } : policy.authorize(request) },
    })
    const before = session.state()
    let heard = 0
    session.subscribe(() => { heard++ })
    ;(manifest.patterns.find(pattern => pattern.id === "editorial") as { version: string }).version = "1.1.0"
    denied = true
    expect(await session.execute("design.state", {})).toMatchObject({ ok: false, error: { code: "publication.unauthorized" } })
    expect(session.state()).toBe(before)
    expect(heard).toBe(0)
  })

  it("the publication service only writes its own preset result and refuses another expectation", async () => {
    const service = (repository: DesignRepository) => createDesignPublication({
      repository, policy: allowPolicy(), clock: fakeClock(), events: { deliver: async () => {} }, manifest: referenceManifest, presets: presetAt(66),
    })
    const request = { context, actor: "ana", capabilities, ...applyFocus("replace"), expectedDraftVersion: 1 }
    for (const extra of [{}, { expected: withWidth(66) }]) {
      const repository = await seedDraft()
      expect(await service(repository).applyPreset({ ...request, ...extra })).toMatchObject({ ok: true, value: { origin: "preset", draftVersion: 2, config: withWidth(66) } })
    }

    const repository = await seedDraft()
    const foreign = { ...withWidth(64), identity: { ...profiles.identity, radius: 12 } }
    for (const expected of [withWidth(64), foreign, null, {}, "x"]) {
      expect(await service(repository).applyPreset({ ...request, expected: expected as DesignConfig }), JSON.stringify(expected)).toEqual({
        ok: false,
        error: { code: "draft.conflict", reason: { draftVersion: 1, issue: "unexpected-result", changes: [expect.objectContaining({ before: 72, after: 66 })] } },
      })
    }
    // An expectation never replaces the registry nor the other checks.
    expect(await service(repository).applyPreset({ ...request, preset: { id: "missing", version: "1.0.0" }, expected: foreign })).toMatchObject({
      ok: false, error: { code: "publication.invalid", errors: [{ code: "preset.unknown" }] },
    })
    expect(await service(repository).applyPreset({ ...request, expectedDraftVersion: 9, expected: withWidth(66) })).toMatchObject({ ok: false, error: { code: "draft.conflict", reason: { draftVersion: 1 } } })
    expect(await service(repository).applyPreset({ ...request, result: foreign, expected: withWidth(66) } as never)).toMatchObject({ ok: true, value: { config: withWidth(66) } })
  })

  for (const mode of ["merge", "replace"] as const) {
    it(`applyPreset ${mode} is not reported as applied when a host wrapper drops the expectation and other values are stored`, async () => {
      const repository = await seedDraft()
      const service = createDesignPublication({
        repository, policy: allowPolicy(), clock: fakeClock(), events: { deliver: async () => {} }, manifest: referenceManifest, presets: presetAt(66),
      })
      const session = await createEditorSession({
        publication: { ...service, applyPreset: ({ context, actor, capabilities, preset, mode, expectedDraftVersion }) => service.applyPreset({ context, actor, capabilities, preset, mode, expectedDraftVersion }) },
        policy: allowPolicy(), clock: fakeClock(), context, actor: "ana", sessionId: "tab-1", capabilities, manifest: referenceManifest, presets: presetAt(64),
        tools: { sensitive: { presetReplace: true } },
      })
      await session.execute("design.setControl", { control: "readingWidth", value: 70 })
      const before = session.state()
      const envelope = mode === "replace"
        ? { discard: true, confirmation: tokenOf(await session.execute("design.applyPreset", applyFocus(mode), { discard: true })) }
        : { discard: true }
      expect(await session.execute("design.applyPreset", applyFocus(mode), envelope)).toMatchObject({
        ok: false, error: mode === "replace" ? { code: "editor.confirmation-stale" } : { code: "draft.conflict", reason: { draftVersion: 2, issue: "unexpected-result" } },
      })
      expect(session.state()).toBe(before)
      // What the wrapper stored is only adopted by an explicit reload.
      expect(await session.execute("design.save", {})).toMatchObject({ ok: false, error: { code: "draft.conflict", reason: { draftVersion: 2 } } })
      expect(await session.execute("design.reload", {}, { discard: true })).toMatchObject({ ok: true })
      expect(width(session.state().config)).toBe(66)
    })
  }
})

describe("history, tokens and migration precedence", () => {
  it("a smaller historyDepth trims undo and redo at once, keeping the nearest steps", async () => {
    const { session } = await makeEditor({ repository: await seedDraft() })
    for (const value of [60, 61, 62, 63, 64, 65]) await session.execute("design.setControl", { control: "readingWidth", value })
    for (let step = 0; step < 3; step++) await session.execute("design.undo", {})
    expect(width(session.state().config)).toBe(62)
    expect(await session.updatePreferences({ historyDepth: 1 })).toMatchObject({ ok: true })
    // Growing it again must not bring back what the smaller depth removed.
    expect(await session.updatePreferences({ historyDepth: 50 })).toMatchObject({ ok: true })
    expect(await session.execute("design.redo", {})).toMatchObject({ ok: true })
    expect(width(session.state().config)).toBe(63)
    expect(await session.execute("design.redo", {})).toMatchObject({ ok: false, error: { code: "editor.nothing-to-redo" } })
    await session.execute("design.undo", {})
    expect(await session.execute("design.undo", {})).toMatchObject({ ok: true })
    expect(width(session.state().config)).toBe(61)
    expect(await session.execute("design.undo", {})).toMatchObject({ ok: false, error: { code: "editor.nothing-to-undo" } })
  })

  it("never consumes an HMAC proof after a forced dispose during signature verification", async () => {
    const store = atomicStore()
    const { session } = await makeEditor({ repository: await seedDraft(), tools: { sensitive: { publish: true } }, confirmation: hmac(store) })
    const token = tokenOf(await session.execute("design.publish", {}))
    const subtle = Object.getPrototypeOf(globalThis.crypto.subtle) as { verify: (...args: unknown[]) => Promise<boolean> }
    const original = subtle.verify
    subtle.verify = async function (...args) {
      const valid = await original.apply(this, args)
      session.dispose({ forced: true, reason: "revocation" })
      return valid
    }
    try {
      expect(await session.execute("design.publish", {}, { confirmation: token })).toMatchObject({
        ok: false, error: { code: "editor.session-expired", reason: { writeDelivered: false } },
      })
      await new Promise(resolve => setTimeout(resolve, 5))
    } finally {
      subtle.verify = original
    }
    expect(store.keys).toEqual([])
  })

  it("does not spend a token when the permission is revoked before it is consumed", async () => {
    const store = atomicStore()
    let denied = false
    const { session } = await makeEditor({
      repository: await seedDraft(), tools: { sensitive: { publish: true } }, confirmation: hmac(store),
      policy: { authorize: async () => ({ allowed: !denied }) },
    })
    const token = tokenOf(await session.execute("design.publish", {}))
    denied = true
    expect(await session.execute("design.publish", {}, { confirmation: token })).toMatchObject({ ok: false, error: { code: "publication.unauthorized" } })
    expect(store.keys).toEqual([])
    denied = false
    expect(await session.execute("design.publish", {}, { confirmation: token })).toMatchObject({ ok: true })
  })

  async function lossyChallenge(options: { readonly migrations: MigrationRegistry; readonly store: ConfirmationStore; readonly confirmation: ReturnType<typeof hmac> }) {
    const repository = createInMemoryDesignRepository()
    await repository.saveDraft(context, { config: profiles, base: null, state: "open", origin: "edit", restoredFrom: null }, { draftVersion: null })
    const { session } = await makeEditor({
      repository, manifest: manifestAt("1.1.0"), migrations: options.migrations,
      tools: { sensitive: { migrationLosses: true } }, confirmation: options.confirmation,
    })
    return { repository, session, token: tokenOf(await session.execute("design.migrate", {})) }
  }

  it("migrate confirmation: a registry changed by the host keeps the confirmed plan of this session", async () => {
    const store = atomicStore()
    const migrations = lossy() as { patterns: unknown[] }
    const { repository, session, token } = await lossyChallenge({ migrations: migrations as unknown as MigrationRegistry, store, confirmation: hmac(store) })
    migrations.patterns = [...lossless().patterns]
    expect(await session.execute("design.migrate", {}, { confirmation: token })).toMatchObject({ ok: true })
    expect((await repository.draft(context))?.config.preferences.editorial).toEqual({ controls: {} })
  })

  it("migrate confirmation: stored data that moved is draft.conflict, and a plan without losses refuses any token as invalid-command", async () => {
    const store = atomicStore()
    const confirmation = hmac(store)
    const { repository, session, token } = await lossyChallenge({ migrations: lossy(), store, confirmation })
    // A new session over the same stored data whose registry migrates without losses.
    const renewed = await makeEditor({
      repository, manifest: manifestAt("1.1.0"), migrations: lossless(), tools: { sensitive: { migrationLosses: true } }, confirmation,
    })
    const before = renewed.session.state()
    expect(await renewed.session.execute("design.migrate", {}, { confirmation: token })).toMatchObject({
      ok: false, error: { code: "editor.invalid-command", reason: { reason: "confirmation-not-allowed" } },
    })
    expect(renewed.session.state()).toBe(before)
    // Another tab migrates the stored draft: nothing is left to migrate, but this session is stale first.
    await repository.saveDraft(context, { config: withWidth(80, { editorial: "1.1.0", product: "1.0.0" }), base: null, state: "open", origin: "migration", restoredFrom: null }, { draftVersion: 1 })
    const stale = session.state()
    expect(await session.execute("design.migrate", {}, { confirmation: token })).toMatchObject({ ok: false, error: { code: "draft.conflict", reason: { draftVersion: 2 } } })
    expect(await session.execute("design.migrate", {})).toMatchObject({ ok: false, error: { code: "draft.conflict", reason: { draftVersion: 2 } } })
    expect(session.state()).toBe(stale)
    expect(store.keys).toEqual([])
    expect(width((await repository.draft(context))?.config)).toBe(80)
  })
})

describe("inputs and host data are read when they are given", () => {
  it("a queued command keeps the input, envelope and patch it was called with", async () => {
    const base = await seedDraft()
    const gate = deferred<void>()
    const persisted: unknown[] = []
    const { session } = await makeEditor({
      repository: { ...base, saveDraft: async (...args) => { await gate.promise; return base.saveDraft(...args) } },
      preferences: preferences({ persistUser: user => { persisted.push(user.theme) } }),
    })
    const save = session.execute("design.save", {})
    const input = { control: "readingWidth", value: 70 }
    const patch: { theme: "dark" | "light" } = { theme: "dark" }
    const edit = session.execute("design.setControl", input)
    const update = session.updatePreferences(patch)
    input.value = 60
    patch.theme = "light"
    gate.resolve()
    await Promise.all([save, edit, update])
    expect(width(session.state().config)).toBe(70)
    expect(persisted).toEqual(["dark"])
  })

  it("host preference layers, locks, catalogs and labels are the ones given at creation", async () => {
    const lockedOptions: "theme"[] = []
    const host = { theme: "dark" as string, historyDepth: 20 }
    const labels = { patterns: { editorial: { label: "Editorial" } } }
    const { session } = await makeEditor({ repository: await seedDraft(), labels, preferences: preferences({ host, lockedOptions }) })
    lockedOptions.push("theme")
    host.theme = "invalid"
    labels.patterns.editorial.label = "Changed"
    expect(await session.updatePreferences({ theme: "light" })).toMatchObject({ ok: true, value: { values: { theme: "light", historyDepth: 20 }, lockedOptions: [] } })
    expect(session.preferences().labels.patterns?.editorial?.label).toBe("Editorial")
  })

  it("keeps the preferences snapshot and stays silent when a signal changes nothing", async () => {
    const { session } = await makeEditor({ repository: await seedDraft() })
    await session.updateSystemReducedMotion(true)
    const before = session.preferences()
    let heard = 0
    session.subscribe(() => { heard++ })
    expect(await session.updateSystemReducedMotion(true)).toMatchObject({ ok: true })
    expect(await session.updateInheritedTheme(null)).toMatchObject({ ok: true })
    expect(session.preferences()).toBe(before)
    expect(heard).toBe(0)
  })
})

describe("refusals the service would only give after the token was spent", () => {
  it("refuses an unchanged publish and a restore of an older version before issuing a challenge", async () => {
    const { repository, service } = await seedPublished()
    await service.saveDraft({ context, actor: "ana", config: profiles, expectedDraftVersion: 2 })
    const unchanged = await makeEditor({ repository, tools: { sensitive: { publish: true } } })
    expect(await unchanged.session.execute("design.publish", {})).toMatchObject({ ok: false, error: { code: "publication.unchanged", reason: { head: 1 } } })

    const older = await makeEditor({ repository, manifest: manifestAt("1.1.0"), tools: { sensitive: { restoreReplace: true } } })
    expect(await older.session.execute("design.restore", { revision: 1, replace: true })).toMatchObject({ ok: false, error: { code: "migration.required" } })
  })

  it("reports a malformed port answer as a typed failure instead of rejecting", async () => {
    const service = createDesignPublication({
      repository: await seedDraft(), policy: allowPolicy(), clock: fakeClock(), events: { deliver: async () => {} }, manifest: referenceManifest, presets: samplePresets,
    })
    const session = await createEditorSession({
      publication: { ...service, revisions: async () => undefined as never, saveDraft: async () => ({ ok: true, value: null as never }) },
      policy: allowPolicy(), clock: fakeClock(), context, actor: "ana", sessionId: "tab-1", capabilities, manifest: referenceManifest,
    })
    const before = session.state()
    expect(await session.execute("design.revisions", { limit: 1 })).toMatchObject({ ok: false, error: { code: "editor.infrastructure-failed", reason: { source: "publication", phase: "read" } } })
    expect(await session.execute("design.save", {})).toMatchObject({ ok: false, error: { code: "editor.infrastructure-failed", reason: { source: "publication", phase: "write" } } })
    expect(session.state()).toBe(before)
  })

  it("rejects a malformed answer during load with a typed error", async () => {
    await expect(createEditorSession({
      publication: stubPublication({ draft: async () => undefined as never }), policy: allowPolicy(), clock: fakeClock(),
      context, actor: "ana", sessionId: "tab-1", capabilities, manifest: referenceManifest,
    })).rejects.toEqual({ code: "editor.load-failed", reason: { stage: "draft", cause: "repository" } })
  })

  it("reports a leave closed by a forced dispose as expired telemetry", async () => {
    const events: string[] = []
    const base = await seedDraft()
    const gate = deferred<void>()
    const { session } = await makeEditor({
      repository: { ...base, saveDraft: async (...args) => { await gate.promise; return base.saveDraft(...args) } },
      telemetry: event => { events.push(`${event.command}:${event.outcome}`) },
    })
    const save = session.execute("design.save", {})
    const leaving = session.requestLeave({ intent: "navigate" })
    const disposing = session.dispose()
    session.dispose({ forced: true, reason: "logout" })
    await Promise.all([save, leaving, disposing])
    expect(events).toEqual(["session.requestLeave:expired", "session.dispose:expired", "session.dispose:forced-dispose"])
    gate.resolve()
  })
})

it("the command catalog cannot be changed by its consumers", () => {
  for (const definition of DESIGN_COMMANDS) {
    expect(() => (definition.actions as PublicationAction[]).pop()).toThrow(TypeError)
    expect(() => { (definition as { risk: string }).risk = "read" }).toThrow(TypeError)
  }
})

describe("host callbacks and closing", () => {
  it("a throwing telemetry callback or listener changes neither the result, the other listeners nor the queue", async () => {
    const heard: number[] = []
    let reported = 0
    const { session } = await makeEditor({
      repository: await seedDraft(), telemetry: () => { reported++; throw new Error("telemetry-secret") },
    })
    session.subscribe(() => { throw new Error("listener-secret") })
    session.subscribe(({ state }) => { heard.push(state.localRevision) })
    const results = await Promise.all([
      session.execute("design.setControl", { control: "readingWidth", value: 70 }),
      session.execute("design.save", {}),
      session.updatePreferences({ theme: "dark" }),
    ])
    expect(results.map(result => result.ok)).toEqual([true, true, true])
    expect(heard).toEqual([1, 1, 1])
    expect(reported).toBe(2)
    expect(session.state()).toMatchObject({ dirty: false, localRevision: 1, draft: { draftVersion: 2 } })
  })

  it("a listener may start and await another operation of the session, which joins the queue", async () => {
    const { session } = await makeEditor({ repository: await seedDraft() })
    let saved: Promise<ExecuteResult> | undefined
    session.subscribe(async () => { await (saved ??= session.execute("design.save", {})) })
    expect(await session.execute("design.setControl", { control: "readingWidth", value: 70 })).toMatchObject({ ok: true, value: { dirty: true } })
    expect(await saved).toMatchObject({ ok: true, value: { dirty: false, draft: { draftVersion: 2 } } })
  })

  it("simultaneous graceful disposes answer allowed, and other queued operations expire", async () => {
    const { session } = await makeEditor({ repository: await seedDraft() })
    const [first, second, command, leaving] = await Promise.all([
      session.dispose(), session.dispose(), session.execute("design.state", {}), session.requestLeave({ intent: "close" }),
    ])
    expect([first, second]).toEqual([{ status: "allowed" }, { status: "allowed" }])
    expect(command).toMatchObject({ ok: false, error: { code: "editor.session-expired" } })
    expect(leaving).toEqual({ status: "expired", reason: { writeDelivered: false } })
    expect(await session.dispose()).toEqual({ status: "allowed" })
  })

  it("a graceful dispose queued behind a forced one still expires", async () => {
    const { session } = await makeEditor({ repository: await seedDraft() })
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const pending = session.dispose()
    session.dispose({ forced: true, reason: "logout" })
    expect(await pending).toEqual({ status: "expired", reason: { writeDelivered: false } })
    expect(await session.dispose()).toEqual({ status: "expired", reason: { writeDelivered: false } })
  })
})

describe("a new lock keeps the stored user preferences", () => {
  it("ignores only the locked key, says so, and the next update keeps the other choices", async () => {
    const stored: Record<string, unknown>[] = []
    const persistUser = (user: object) => { stored.push({ ...user }) }
    const repository = await seedDraft()
    const first = await makeEditor({ repository, preferences: preferences({ persistUser }) })
    await first.session.updatePreferences({ theme: "dark", editorDensity: "compact", motion: "reduced", historyDepth: 7 })

    const host = { historyDepth: 20 }
    const { session } = await makeEditor({ repository, preferences: preferences({ host, user: stored[0], lockedOptions: ["historyDepth"], persistUser }) })
    expect(session.preferences().values).toMatchObject({ theme: "dark", editorDensity: "compact", motion: "reduced", historyDepth: 20 })
    expect(session.preferences().effective).toMatchObject({ theme: "dark", motion: "reduced" })
    expect(session.preferences().diagnostics).toEqual([
      { code: "editor.preferences-invalid", layer: "user", option: "historyDepth", reason: { layer: "user", issue: "locked" } },
    ])
    expect(await session.updatePreferences({ editorPanel: "start" })).toMatchObject({ ok: true })
    expect(stored[1]).toMatchObject({ theme: "dark", editorDensity: "compact", motion: "reduced", editorPanel: "start" })
    expect(stored[1]).not.toHaveProperty("historyDepth")
    expect(await session.updatePreferences({ historyDepth: 5 })).toMatchObject({ ok: false, error: { code: "editor.preferences-invalid", option: "historyDepth" } })
  })
})

describe("rejected promises from host callbacks", () => {
  it("absorbs rejected promises returned by telemetry and subscribe listeners", async () => {
    const rejections: unknown[] = []
    const onRejection = (reason: unknown) => { rejections.push(reason) }
    process.on("unhandledRejection", onRejection)
    try {
      const telemetry = async (): Promise<void> => { throw new Error("telemetry-rejection-secret") }
      const listener = async (): Promise<void> => { throw new Error("listener-rejection-secret") }
      const { session } = await makeEditor({
        repository: await seedDraft(),
        telemetry: telemetry as unknown as (event: unknown) => void,
      })
      session.subscribe(listener as unknown as () => void)
      expect(await session.execute("design.setControl", { control: "readingWidth", value: 70 })).toMatchObject({ ok: true })
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(rejections).toEqual([])
      expect(await session.execute("design.save", {})).toMatchObject({ ok: true })
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(rejections).toEqual([])
    } finally {
      process.off("unhandledRejection", onRejection)
    }
  })
})
