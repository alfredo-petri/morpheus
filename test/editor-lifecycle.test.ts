import { describe, expect, it } from "vitest"
import type { DesignRepository, DesignDraft } from "../src/publication/index.ts"
import { createEditorSession } from "../src/editor/index.ts"
import type { EditorSession, UserPreferenceValues } from "../src/editor/index.ts"
import { capabilities, context, profiles } from "./fixtures.ts"
import { referenceManifest } from "../src/core/index.ts"
import {
  allowPolicy,
  deferred,
  fakeClock,
  makeEditor,
  preferences,
  seedDraft,
  spyRepository,
} from "./editor-helpers.ts"

const userKeys = [
  "locale", "theme", "motion", "editorDensity", "editorPanel", "previewTheme", "previewMotion",
  "previewDefaultWidth", "previewCompare", "historyDepth", "undoAfterSave", "leaveWithUnsaved",
].sort()

function gatedRepository(base: DesignRepository, gate: Promise<void>, onSave?: () => void): DesignRepository {
  return {
    ...base,
    saveDraft: async (...args) => {
      onSave?.()
      await gate
      return base.saveDraft(...args)
    },
  }
}

describe("C9/C13: preference updates and queue", () => {
  it("awaits persistUser with the complete normalized user layer before applying preferences", async () => {
    const persisted: Partial<UserPreferenceValues>[] = []
    const gate = deferred<void>()
    const { session } = await makeEditor({
      repository: await seedDraft(),
      preferences: preferences({
        host: { theme: "system" },
        persistUser: async user => {
          persisted.push(user)
          await gate.promise
        },
      }),
    })
    const events: unknown[] = []
    const unsubscribe = session.subscribe(snapshot => events.push(snapshot))
    expect(events).toEqual([])
    const before = session.preferences()
    const pending = session.updatePreferences({ theme: "dark", locale: "pt-BR" })
    await Promise.resolve()
    await Promise.resolve()
    expect(persisted).toHaveLength(1)
    expect(Object.keys(persisted[0]!).sort()).toEqual(userKeys)
    expect(persisted[0]).toMatchObject({ theme: "dark", locale: "pt-BR" })
    expect(session.preferences()).toBe(before)
    gate.resolve()
    const result = await pending
    expect(result.ok).toBe(true)
    expect(session.preferences().values).toMatchObject({ theme: "dark", locale: "pt-BR" })
    expect(session.preferences().locale).toBe("pt-BR")
    expect(session.preferences().effective.previewTheme).toBe("dark")
    expect(events).toHaveLength(1)
    expect(Object.isFrozen((events[0] as { state: unknown }).state)).toBe(true)
    unsubscribe()
    unsubscribe()
    expect(await session.updatePreferences({ theme: "light" })).toMatchObject({ ok: true })
    expect(events).toHaveLength(1)
  })

  it("rejects invalid, out-of-scope or locked patches without changing state or calling persistUser", async () => {
    let calls = 0
    const { session } = await makeEditor({
      repository: await seedDraft(),
      preferences: preferences({ lockedOptions: ["theme"], persistUser: async () => { calls++ } }),
    })
    const beforePreferences = session.preferences()
    for (const patch of [{ theme: "light" }, { previewWidths: [360] }, { previewWidths: [360], theme: "dark" }, { historyDepth: 0 }]) {
      const result = await session.updatePreferences(patch as never)
      expect(result.ok).toBe(false)
      if (!result.ok && result.error.code === "editor.preferences-invalid") {
        expect(result.error.reason.layer).toBe("user")
      }
    }
    expect(calls).toBe(0)
    expect(session.preferences()).toBe(beforePreferences)
  })

  it("rejects without applying when persistUser fails", async () => {
    const { session } = await makeEditor({
      repository: await seedDraft(),
      preferences: preferences({ persistUser: async () => { throw new Error("secret-host-message") } }),
    })
    const before = session.preferences()
    await expect(session.updatePreferences({ theme: "dark" })).rejects.toThrow(/secret-host-message/)
    expect(session.preferences()).toBe(before)
  })

  it("serializes updatePreferences, system motion and inherited theme in the same FIFO queue", async () => {
    const persisted: Partial<UserPreferenceValues>[] = []
    const gate = deferred<void>()
    const { session } = await makeEditor({
      repository: await seedDraft(),
      preferences: preferences({
        host: { theme: "inherit", motion: "full" },
        persistUser: async user => { persisted.push(user); await gate.promise },
      }),
    })
    const update = session.updatePreferences({ locale: "pt-BR" })
    const reduced = session.updateSystemReducedMotion(true)
    const inherited = session.updateInheritedTheme("dark")
    const results: string[] = []
    void update.then(value => { results.push(`update:${value.ok}`) })
    void reduced.then(value => { results.push(`reduced:${value.ok}`) })
    void inherited.then(value => { results.push(`inherited:${value.ok}`) })
    await Promise.resolve()
    await Promise.resolve()
    expect(persisted).toHaveLength(1)
    expect(results).toEqual([])
    gate.resolve()
    await Promise.all([update, reduced, inherited])
    expect(results[0]).toBe("update:true")
    expect(results[1]).toBe("reduced:true")
    expect(results[2]).toBe("inherited:true")
    expect(persisted).toHaveLength(1)
    expect(session.preferences().effective).toEqual({ theme: "dark", motion: "reduced", previewTheme: "dark", previewMotion: "reduced" })
    const cleared = await session.updateInheritedTheme(null)
    expect(cleared.ok && cleared.value.effective.theme).toBe("system")
    expect(session.preferences().effective.previewTheme).toBe("system")
  })

  it("runs a pending save and a following local edit strictly in FIFO order", async () => {
    const base = await seedDraft()
    const gate = deferred<void>()
    let saveStarted = false
    const { session } = await makeEditor({
      repository: gatedRepository(base, gate.promise, () => { saveStarted = true }),
    })
    const savePromise = session.execute("design.save", {})
    while (!saveStarted) await Promise.resolve()
    const editPromise = session.execute("design.setControl", { control: "readingWidth", value: 70 })
    gate.resolve()
    const save = await savePromise
    const edit = await editPromise
    expect(save.ok).toBe(true)
    if (save.ok) {
      expect((save.value as { dirty: boolean }).dirty).toBe(false)
      expect((save.value as { draft?: { draftVersion: number } }).draft?.draftVersion).toBe(2)
    }
    expect(edit.ok).toBe(true)
    expect(session.state()).toMatchObject({ draft: { draftVersion: 2, open: true }, localRevision: 1, dirty: true })
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(70)
  })
})

describe("C9: forced and graceful dispose, leave protection and telemetry", () => {
  it("closes the FIFO queue immediately on forced dispose, preserves snapshots and absorbs later failures", async () => {
    const base = await seedDraft()
    const gate = deferred<void>()
    let saveStarted = false
    const telemetry: unknown[] = []
    let persistCalls = 0
    const wrapped: DesignRepository = {
      ...base,
      saveDraft: async (...args) => {
        saveStarted = true
        await gate.promise
        return base.saveDraft(...args)
      },
    }
    const { session } = await makeEditor({
      repository: wrapped,
      telemetry: event => telemetry.push(event),
      preferences: preferences({ persistUser: async () => { persistCalls++ } }),
    })
    const listener: unknown[] = []
    session.subscribe(snapshot => listener.push(snapshot))
    const state = session.state()
    const prefs = session.preferences()
    const tools = session.toolCatalog()
    const inFlight = session.execute("design.save", {})
    while (!saveStarted) await Promise.resolve()
    const pendingSave = session.execute("design.save", {})
    const pendingPreferences = session.updatePreferences({ theme: "dark" })
    const pendingLeave = session.requestLeave({ intent: "navigate" })
    session.dispose({ forced: true, reason: "logout" })
    const [a, b, c, d] = await Promise.all([inFlight, pendingSave, pendingPreferences, pendingLeave])
    expect(a).toMatchObject({ ok: false, command: "design.save", error: { code: "editor.session-expired", reason: { writeDelivered: true } } })
    expect(b).toMatchObject({ ok: false, error: { code: "editor.session-expired", reason: { writeDelivered: false } } })
    expect(c).toMatchObject({ ok: false, error: { code: "editor.session-expired", reason: { writeDelivered: false } } })
    expect(d).toMatchObject({ status: "expired", reason: { writeDelivered: false } })
    expect(persistCalls).toBe(0)
    expect(listener).toEqual([])
    expect(session.state()).toBe(state)
    expect(session.preferences()).toBe(prefs)
    expect(session.toolCatalog()).toBe(tools)
    expect(() => { (session.state() as { dirty: boolean }).dirty = true }).toThrow(TypeError)
    gate.reject(new Error("secret-late-rejection"))
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(session.state()).toBe(state)
    expect(listener).toEqual([])
    expect(telemetry).toContainEqual(expect.objectContaining({
      command: "session.dispose", outcome: "forced-dispose", reason: "logout", discardedDirty: false,
    }))
    expect(telemetry.some(event => (event as { outcome: string }).outcome === "ok")).toBe(false)
    expect(JSON.stringify(telemetry)).not.toContain("secret-late-rejection")
    const after = await session.execute("design.state", {})
    expect(after).toMatchObject({ ok: false, error: { code: "editor.session-expired", reason: { writeDelivered: false } } })
    const afterPrefs = await session.updatePreferences({ theme: "dark" })
    expect(afterPrefs).toMatchObject({ ok: false, error: { code: "editor.session-expired", reason: { writeDelivered: false } } })
    const afterDispose = await session.dispose()
    expect(afterDispose).toMatchObject({ status: "expired", reason: { writeDelivered: false } })
    let subscribed = false
    const unsubscribe = session.subscribe(() => { subscribed = true })
    unsubscribe()
    expect(subscribed).toBe(false)
  })

  it("resolves an in-flight persistUser as expired with writeDelivered true and swallows a later rejection", async () => {
    const gate = deferred<void>()
    let persistStarted = false
    const { session } = await makeEditor({
      repository: await seedDraft(),
      preferences: preferences({
        persistUser: async () => { persistStarted = true; await gate.promise },
      }),
    })
    const before = session.preferences()
    const update = session.updatePreferences({ theme: "dark" })
    while (!persistStarted) await Promise.resolve()
    session.dispose({ forced: true, reason: "shutdown" })
    const result = await update
    expect(result).toMatchObject({ ok: false, error: { code: "editor.session-expired", reason: { writeDelivered: true } } })
    expect(session.preferences()).toBe(before)
    gate.reject(new Error("late-host-failure"))
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(session.preferences()).toBe(before)
  })

  it("requires confirmation for graceful dispose when dirty and completes idempotently after confirmation", async () => {
    const { session } = await makeEditor({ repository: await seedDraft() })
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const first = await session.dispose()
    expect(first.status).toBe("confirmation-required")
    if (first.status !== "confirmation-required") return
    expect(first.state).toMatchObject({ intent: "dispose", dirty: true, draftVersion: 1 })
    expect(first.state.changes.length).toBeGreaterThan(0)
    const stateBefore = session.state()
    expect(session.state()).toBe(stateBefore)
    // Editing invalidates the challenge without discarding anything.
    await session.execute("design.setControl", { control: "readingWidth", value: 71 })
    const stale = await session.dispose({ confirmation: first.confirmation })
    expect(stale).toEqual({ status: "stale" })
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(71)
    const second = await session.dispose()
    expect(second.status).toBe("confirmation-required")
    if (second.status !== "confirmation-required") return
    const closed = await session.dispose({ confirmation: second.confirmation })
    expect(closed).toEqual({ status: "allowed" })
    const frozen = session.state()
    expect(session.state()).toBe(frozen)
    expect(await session.dispose()).toEqual({ status: "allowed" })
    expect(await session.execute("design.state", {})).toMatchObject({
      ok: false, error: { code: "editor.session-expired", reason: { writeDelivered: false } },
    })
    expect(await session.requestLeave({ intent: "navigate" })).toEqual({ status: "expired", reason: { writeDelivered: false } })
  })

  it("closes queued operations as expired without running them when graceful dispose wins the queue", async () => {
    const spy = spyRepository(await seedDraft())
    const { session } = await makeEditor({ repository: spy.repository })
    const dispose = session.dispose()
    const queued = session.execute("design.save", {})
    expect(await dispose).toEqual({ status: "allowed" })
    expect(await queued).toMatchObject({
      ok: false, error: { code: "editor.session-expired", reason: { writeDelivered: false } },
    })
    expect(spy.calls.filter(call => call === "saveDraft")).toEqual([])
  })

  it("covers requestLeave intents, cancel, confirmation, stale and always-confirm on empty sessions", async () => {
    const { session } = await makeEditor({ repository: await seedDraft() })
    for (const intent of ["navigate", "reload", "switch-session", "close", "dispose"] as const) {
      expect(await session.requestLeave({ intent })).toEqual({ status: "allowed" })
    }
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const state = session.state()
    const challenge = await session.requestLeave({ intent: "navigate" })
    expect(challenge.status).toBe("confirmation-required")
    if (challenge.status !== "confirmation-required") return
    expect(challenge.state).toMatchObject({ intent: "navigate", dirty: true, draftVersion: 1 })
    expect(challenge.state.changes).toContainEqual(expect.objectContaining({ path: ["preferences", "editorial", "controls", "readingWidth"] }))
    expect(await session.requestLeave({ intent: "navigate", decision: "cancel" })).toEqual({ status: "cancelled" })
    expect(session.state()).toBe(state)
    await session.execute("design.setControl", { control: "readingWidth", value: 71 })
    expect(await session.requestLeave({ intent: "navigate", decision: { confirmation: challenge.confirmation } })).toEqual({ status: "stale" })
    const fresh = await session.requestLeave({ intent: "close" })
    if (fresh.status !== "confirmation-required") throw new Error("expected challenge")
    expect(await session.requestLeave({ intent: "close", decision: { confirmation: fresh.confirmation } })).toEqual({ status: "allowed" })
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(71)

    const always = await makeEditor({
      preferences: preferences({ host: { leaveWithUnsaved: "always-confirm" } }),
    })
    const emptyChallenge = await always.session.requestLeave({ intent: "navigate" })
    expect(emptyChallenge).toMatchObject({
      status: "confirmation-required",
      state: { intent: "navigate", dirty: false, draftVersion: null, changes: [] },
    })

    const initial = await makeEditor({ initialConfig: profiles, preferences: preferences({ host: { leaveWithUnsaved: "confirm" } }) })
    const initialChallenge = await initial.session.requestLeave({ intent: "close" })
    expect(initialChallenge.status).toBe("confirmation-required")
    if (initialChallenge.status === "confirmation-required") {
      expect(initialChallenge.state.dirty).toBe(true)
      expect(initialChallenge.state.draftVersion).toBeNull()
      expect(initialChallenge.state.changes.length).toBeGreaterThan(0)
      expect(initialChallenge.state.changes[0]).toMatchObject({ path: ["activePattern"] })
    }
  })

  it("records stable telemetry codes for commands and graceful leaves", async () => {
    const events: { command: string; outcome: string; reason?: string; discardedDirty?: boolean; durationMs?: number }[] = []
    const { session } = await makeEditor({
      repository: await seedDraft(),
      telemetry: event => events.push(event as typeof events[number]),
      clock: fakeClock(),
    })
    await session.updateSystemReducedMotion(true)
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const rejected = await session.execute("design.options", {})
    expect(rejected.ok).toBe(true)
    const unknown = await session.execute("design.setControl", { control: "no-such", value: "x" })
    expect(unknown.ok).toBe(false)
    expect(events).toContainEqual(expect.objectContaining({ command: "design.setControl", outcome: "error", reason: "control.unknown" }))
    const leave = await session.requestLeave({ intent: "navigate" })
    expect(leave.status).toBe("confirmation-required")
    await session.requestLeave({ intent: "navigate", decision: "cancel" })
    expect(events).toContainEqual(expect.objectContaining({ command: "session.requestLeave", outcome: "confirmation-required" }))
    expect(events).toContainEqual(expect.objectContaining({ command: "session.requestLeave", outcome: "cancelled" }))
    expect(events.every(event => typeof event.durationMs === "number" && event.durationMs >= 0)).toBe(true)
  })
})
