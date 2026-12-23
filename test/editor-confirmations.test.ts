import { randomBytes } from "node:crypto"
import { describe, expect, it } from "vitest"
import type { DesignConfig, DesignManifest } from "../src/core/index.ts"
import { referenceManifest } from "../src/core/index.ts"
import type { DesignRepository } from "../src/publication/index.ts"
import type { ConfirmationStore } from "../src/editor/index.ts"
import { createInMemoryDesignRepository } from "../src/publication/index.ts"
import { makeEditor, preferences, samplePresets, seedDraft, seedPublished, spyRepository } from "./editor-helpers.ts"
import { capabilities, context, deepFreeze, profiles } from "./fixtures.ts"

const editedX: DesignConfig = deepFreeze({
  ...profiles,
  preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 64 } } },
})
const editedY: DesignConfig = deepFreeze({
  ...profiles,
  preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 60 } } },
})

function memoryStore(): ConfirmationStore & { records: Map<string, { expiresAt: number; consumed: boolean }>; calls: { key: string; expiresAt: Date; now: Date }[] } {
  const records = new Map<string, { expiresAt: number; consumed: boolean }>()
  const calls: { key: string; expiresAt: Date; now: Date }[] = []
  return {
    records,
    calls,
    async consume(key, input) {
      calls.push({ key, expiresAt: input.expiresAt, now: input.now })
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

function validSecret(format: "hex" | "base64url"): string {
  const bytes = randomBytes(32)
  return format === "hex" ? `hex:${bytes.toString("hex")}` : `base64url:${bytes.toString("base64url")}`
}

describe("C10: confirmation validation and HMAC secrets", () => {
  it("rejects invalid HMAC secrets and missing stores before reading the repository", async () => {
    const sixteen = Buffer.from(Array.from({ length: 32 }, (_, index) => index % 16))
    const fifteen = Buffer.from(Array.from({ length: 32 }, (_, index) => index % 15))
    const validHex = `hex:${randomBytes(32).toString("hex")}`
    const validBase = `base64url:${randomBytes(32).toString("base64url")}`
    const badSecrets: unknown[] = [
      undefined,
      "",
      randomBytes(32).toString("hex"),
      `hex:${"0".repeat(64)}`,
      `hex:${randomBytes(15).toString("hex")}`,
      `hex:${fifteen.toString("hex")}`,
      `base64url:${randomBytes(32).toString("base64url").slice(0, 42)}`,
      "base64url:!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!",
      `base64url:${"A".repeat(43)}`,
      `base64url:${fifteen.toString("base64url")}`,
      `utf8:${"a".repeat(64)}`,
    ]
    for (const secret of badSecrets) {
      const spy = spyRepository(await seedDraft())
      await expect(makeEditor({
        repository: spy.repository,
        confirmation: { mode: "hmac", ...(secret === undefined ? {} : { secret: secret as string }), store: memoryStore() },
      })).rejects.toEqual({ code: "editor.config-invalid", reason: { field: "confirmation" } })
      expect(spy.calls).toEqual([])
    }
    const missingStoreSpy = spyRepository(await seedDraft())
    await expect(makeEditor({
      repository: missingStoreSpy.repository,
      confirmation: { mode: "hmac", secret: validHex },
    })).rejects.toEqual({ code: "editor.config-invalid", reason: { field: "confirmation" } })
    expect(missingStoreSpy.calls).toEqual([])

    for (const secret of [validHex, validBase, `hex:${sixteen.toString("hex")}`, `base64url:${sixteen.toString("base64url")}`]) {
      const harness = await makeEditor({
        repository: await seedDraft(),
        confirmation: { mode: "hmac", secret, store: memoryStore() },
      })
      expect(harness.session.state().origin).toBe("draft")
    }
  })

  it("never exposes the HMAC secret in state, preferences, tool catalog, telemetry or errors", async () => {
    const secret = validSecret("hex")
    const telemetry: unknown[] = []
    const store = memoryStore()
    const { session } = await makeEditor({
      repository: await seedDraft(),
      tools: { sensitive: { publish: true } },
      confirmation: { mode: "hmac", secret, store },
      telemetry: event => telemetry.push(event),
    })
    const exposed: unknown[] = [session.state(), session.preferences(), session.toolCatalog(), telemetry]
    await session.execute("design.state", {})
    const challenge = await session.execute("design.publish", {})
    expect(challenge.ok).toBe(false)
    exposed.push(challenge, telemetry)
    expect(JSON.stringify(exposed)).not.toContain(secret.slice(4))
    expect(JSON.stringify(challenge)).not.toContain("secret")
  })
})

describe("C10: session confirmation flow and token lifetime", () => {
  it("issues a confirmation challenge with summary before any write, then executes once", async () => {
    const spy = spyRepository(await seedDraft())
    const { session } = await makeEditor({ repository: spy.repository, tools: { sensitive: { publish: true } } })
    const callsBefore = spy.calls.length
    const challenge = await session.execute("design.publish", {})
    expect(challenge.ok).toBe(false)
    if (!challenge.ok) {
      expect(challenge.error.code).toBe("editor.confirmation-required")
      const error = challenge.error as { confirmation?: string; summary?: Record<string, unknown> }
      expect(typeof error.confirmation).toBe("string")
      expect(error.summary).toMatchObject({ command: "design.publish", draftVersion: 1, head: null })
      expect(Array.isArray(error.summary?.changes)).toBe(true)
      expect((error.summary?.changes as unknown[]).length).toBeGreaterThan(0)
    }
    expect(spy.calls.filter(call => call === "saveDraft" || call === "commitPublication")).toEqual([])
    expect(spy.calls.length).toBeGreaterThan(callsBefore)
    const token = (challenge.ok ? "" : (challenge.error as { confirmation?: string }).confirmation)!
    const confirmed = await session.execute("design.publish", {}, { confirmation: token })
    expect(confirmed.ok).toBe(true)
    expect(session.state()).toMatchObject({ origin: "head", head: 1, dirty: false })
    expect(spy.calls.filter(call => call === "commitPublication")).toHaveLength(1)
  })

  it("expires tokens with the session clock and refuses replayed tokens", async () => {
    const base = await seedDraft()
    const repo: DesignRepository = {
      ...base,
      commitPublication: async () => {
        throw new Error("commit-outcome-unknown")
      },
    }
    const clock = (await import("./editor-helpers.ts")).fakeClock()
    const { session } = await makeEditor({
      repository: repo,
      clock,
      tools: { sensitive: { publish: true } },
      confirmation: { mode: "session", ttlMs: 1000 },
    })
    const challenge = await session.execute("design.publish", {})
    if (challenge.ok) throw new Error("expected challenge")
    const token = (challenge.error as { confirmation: string }).confirmation
    const first = await session.execute("design.publish", {}, { confirmation: token })
    expect(first).toMatchObject({ ok: false, error: { code: "editor.infrastructure-failed" } })
    // State did not change, so the replayed token still matches the binding and is reported as reused.
    const reused = await session.execute("design.publish", {}, { confirmation: token })
    expect(reused).toMatchObject({ ok: false, error: { code: "editor.confirmation-reused" } })

    const second = await session.execute("design.publish", {})
    const expiring = (second.ok ? "" : (second.error as { confirmation: string }).confirmation)
    clock.advance(1000)
    const expired = await session.execute("design.publish", {}, { confirmation: expiring })
    expect(expired).toMatchObject({ ok: false, error: { code: "editor.confirmation-expired" } })
  })

  it("marks a token stale after any local edit and preserves local work", async () => {
    const { session } = await makeEditor({ repository: await seedDraft(), tools: { sensitive: { publish: true } } })
    const challenge = await session.execute("design.publish", {})
    const token = (challenge.ok ? "" : (challenge.error as { confirmation: string }).confirmation)
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const before = session.state()
    const stale = await session.execute("design.publish", {}, { confirmation: token })
    expect(stale).toMatchObject({ ok: false, error: { code: "editor.confirmation-stale" } })
    expect(session.state()).toMatchObject({ dirty: true, localRevision: 1, canUndo: true })
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(70)
    expect(before.config?.preferences.editorial?.controls?.readingWidth).toBe(70)
  })

  it("does not accept a token from another command or state and rejects confirmation on non-sensitive variants", async () => {
    const { session } = await makeEditor({
      repository: await seedDraft(),
      presets: samplePresets,
      tools: { sensitive: { publish: true, restoreReplace: true, presetReplace: true } },
    })
    const challenge = await session.execute("design.publish", {})
    const token = (challenge.ok ? "" : (challenge.error as { confirmation: string }).confirmation)
    expect(await session.execute(
      "design.applyPreset",
      { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "replace" },
      { confirmation: token },
    )).toMatchObject({ ok: false, error: { code: "editor.confirmation-stale" } })
    expect(await session.execute("design.state", {}, { confirmation: token })).toMatchObject({
      ok: false, error: { code: "editor.invalid-command" },
    })
    expect(await session.execute(
      "design.applyPreset",
      { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "merge" },
      { confirmation: "anything" },
    )).toMatchObject({ ok: false, error: { code: "editor.invalid-command" } })
    expect(await session.execute("design.restore", { revision: 1 }, { confirmation: "anything" })).toMatchObject({
      ok: false, error: { code: "editor.invalid-command" },
    })
  })

  it("keeps sensitive variants disabled by default without consulting policy or storage", async () => {
    const spy = spyRepository(await seedDraft())
    const harness = await makeEditor({ repository: spy.repository, presets: samplePresets })
    const policyBefore = harness.policy.calls.length
    const callsBefore = spy.calls.length
    expect(await harness.session.execute("design.publish", {})).toMatchObject({
      ok: false, error: { code: "editor.action-disabled" },
    })
    expect(await harness.session.execute(
      "design.applyPreset",
      { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "replace" },
    )).toMatchObject({ ok: false, error: { code: "editor.action-disabled" } })
    expect(await harness.session.execute("design.restore", { revision: 1, replace: true })).toMatchObject({
      ok: false, error: { code: "editor.action-disabled" },
    })
    expect(harness.policy.calls.length).toBe(policyBefore)
    expect(spy.calls.length).toBe(callsBefore)
  })

  it("uses the same Clock for HMAC store now/expiresAt and retains consumed proofs until expiry", async () => {
    const store = memoryStore()
    const clock = (await import("./editor-helpers.ts")).fakeClock()
    const base = await seedDraft()
    const repo: DesignRepository = {
      ...base,
      commitPublication: async () => {
        throw new Error("commit-outcome-unknown")
      },
    }
    const secret = validSecret("base64url")
    const { session } = await makeEditor({
      repository: repo,
      clock,
      tools: { sensitive: { publish: true } },
      confirmation: { mode: "hmac", secret, store, ttlMs: 5000 },
    })
    const challenge = await session.execute("design.publish", {})
    const token = (challenge.ok ? "" : (challenge.error as { confirmation: string }).confirmation)
    expect(token).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    expect(store.calls).toEqual([])
    const expectedNow = new Date("2026-12-21T12:00:00.000Z")
    const expectedExpires = new Date(expectedNow.getTime() + 5000)
    const first = await session.execute("design.publish", {}, { confirmation: token })
    expect(first).toMatchObject({ ok: false, error: { code: "editor.infrastructure-failed" } })
    expect(store.calls).toHaveLength(1)
    expect(store.calls[0]!.now.getTime()).toBe(expectedNow.getTime())
    expect(store.calls[0]!.expiresAt.getTime()).toBe(expectedExpires.getTime())
    const key = store.calls[0]!.key
    expect(store.records.get(key)).toEqual({ expiresAt: expectedExpires.getTime(), consumed: true })
    const reused = await session.execute("design.publish", {}, { confirmation: token })
    expect(reused).toMatchObject({ ok: false, error: { code: "editor.confirmation-reused" } })
    expect(store.records.has(key)).toBe(true)
    expect(store.calls[0]!.now.getTime()).toBe(expectedNow.getTime())

    const next = await session.execute("design.publish", {})
    const expiring = (next.ok ? "" : (next.error as { confirmation: string }).confirmation)
    clock.advance(5000)
    const expired = await session.execute("design.publish", {}, { confirmation: expiring })
    expect(expired).toMatchObject({ ok: false, error: { code: "editor.confirmation-expired" } })
    expect(store.calls.at(-1)!.now.getTime()).toBe(expectedNow.getTime() + 5000)
    expect(store.calls.at(-1)!.expiresAt.getTime()).toBe(expectedExpires.getTime())
  })

  it("consumes HMAC tokens atomically so concurrent calls execute exactly once", async () => {
    const store = memoryStore()
    const base = await seedDraft()
    let commits = 0
    const repo: DesignRepository = {
      ...base,
      commitPublication: async () => {
        commits++
        throw new Error("commit-outcome-unknown")
      },
    }
    const { session } = await makeEditor({
      repository: repo,
      tools: { sensitive: { publish: true } },
      confirmation: { mode: "hmac", secret: validSecret("hex"), store },
    })
    const challenge = await session.execute("design.publish", {})
    const token = (challenge.ok ? "" : (challenge.error as { confirmation: string }).confirmation)
    const results = await Promise.all([
      session.execute("design.publish", {}, { confirmation: token }),
      session.execute("design.publish", {}, { confirmation: token }),
    ])
    expect(commits).toBe(1)
    expect(results.filter(result => !result.ok && result.error.code === "editor.infrastructure-failed")).toHaveLength(1)
    expect(results.filter(result => !result.ok && result.error.code === "editor.confirmation-reused")).toHaveLength(1)
  })

  it("consumes session tokens atomically so concurrent calls execute exactly once", async () => {
    const base = await seedDraft()
    let commits = 0
    const repo: DesignRepository = {
      ...base,
      commitPublication: async () => {
        commits++
        throw new Error("commit-outcome-unknown")
      },
    }
    const { session } = await makeEditor({ repository: repo, tools: { sensitive: { publish: true } } })
    const challenge = await session.execute("design.publish", {})
    const token = (challenge.ok ? "" : (challenge.error as { confirmation: string }).confirmation)
    const results = await Promise.all([
      session.execute("design.publish", {}, { confirmation: token }),
      session.execute("design.publish", {}, { confirmation: token }),
    ])
    expect(commits).toBe(1)
    expect(results.filter(result => !result.ok && result.error.code === "editor.infrastructure-failed")).toHaveLength(1)
    expect(results.filter(result => !result.ok && result.error.code === "editor.confirmation-reused")).toHaveLength(1)
  })

  it("maps a ConfirmationStore failure to a typed infrastructure error", async () => {
    const store: ConfirmationStore = { consume: async () => { throw new Error("secret-store-message") } }
    const { session } = await makeEditor({
      repository: await seedDraft(),
      tools: { sensitive: { publish: true } },
      confirmation: { mode: "hmac", secret: validSecret("hex"), store },
    })
    const challenge = await session.execute("design.publish", {})
    const token = (challenge.ok ? "" : (challenge.error as { confirmation: string }).confirmation)
    const failed = await session.execute("design.publish", {}, { confirmation: token })
    expect(failed).toMatchObject({
      ok: false, error: { code: "editor.infrastructure-failed", reason: { source: "confirmation", phase: "authorize" } },
    })
    expect(JSON.stringify(failed)).not.toContain("secret-store-message")
  })
})

describe("C10/Round 19: sensitive actions, stale sessions and publish summary", () => {
  it("issues a publish conflict before a token for a stale session and leaves the other draft untouched", async () => {
    const clock = (await import("./editor-helpers.ts")).fakeClock()
    const repository = await seedDraft()
    const { session } = await makeEditor({ repository, clock, tools: { sensitive: { publish: true } } })
    const spy = spyRepository(repository)
    const other = await makeEditor({ repository: spy.repository, clock, sessionId: "tab-2" })
    await other.session.execute("design.setControl", { control: "readingWidth", value: 66 })
    expect((await other.session.execute("design.save", {})).ok).toBe(true)
    const stateBefore = session.state()
    const conflict = await session.execute("design.publish", {})
    expect(conflict).toMatchObject({
      ok: false, error: { code: "publication.conflict", reason: { head: null, draftVersion: 2 } },
    })
    if (!conflict.ok) {
      expect((conflict.error as { confirmation?: string }).confirmation).toBeUndefined()
      expect((conflict.error as { summary?: unknown }).summary).toBeUndefined()
    }
    expect(session.state()).toBe(stateBefore)
    const stored = await repository.draft(context)
    expect(stored?.draftVersion).toBe(2)
    expect(stored?.config.preferences.editorial?.controls?.readingWidth).toBe(66)
    expect(await session.execute("design.reload", {}, { discard: true })).toMatchObject({ ok: true })
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(66)
  })

  it("conflicts stale replace-preset and replace-restore sessions before issuing a token", async () => {
    const clock = (await import("./editor-helpers.ts")).fakeClock()
    // applyPreset replace stale
    {
      const { repository: repo, service } = await seedPublished()
      const { session } = await makeEditor({
        repository: repo, clock, presets: samplePresets,
        tools: { sensitive: { presetReplace: true } },
      })
      expect(session.state().origin).toBe("head")
      const otherDraft = await service.saveDraft({ context, actor: "ana", config: editedX, expectedDraftVersion: 2 })
      expect(otherDraft.ok).toBe(true)
      const stateBefore = session.state()
      const conflict = await session.execute(
        "design.applyPreset",
        { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "replace" },
      )
      expect(conflict).toMatchObject({
        ok: false, error: { code: "draft.conflict", reason: { draftVersion: 3 } },
      })
      if (!conflict.ok) expect((conflict.error as { confirmation?: string }).confirmation).toBeUndefined()
      expect(session.state()).toBe(stateBefore)
      expect((await repo.draft(context))?.config).toEqual(editedX)
      expect((await repo.draft(context))?.draftVersion).toBe(3)
    }
    // restore replace stale
    {
      const { repository, service } = await seedPublished()
      const open = await service.saveDraft({ context, actor: "ana", config: editedX, expectedDraftVersion: 2 })
      expect(open.ok).toBe(true)
      const { session } = await makeEditor({
        repository, clock, tools: { sensitive: { restoreReplace: true } },
      })
      // Another tab changes the open draft behind this session.
      const saved = await service.saveDraft({ context, actor: "ana", config: editedY, expectedDraftVersion: 3 })
      expect(saved.ok).toBe(true)
      const stateBefore = session.state()
      const conflict = await session.execute("design.restore", { revision: 1, replace: true })
      expect(conflict).toMatchObject({
        ok: false, error: { code: "draft.conflict", reason: { draftVersion: 4 } },
      })
      if (!conflict.ok) expect((conflict.error as { confirmation?: string }).confirmation).toBeUndefined()
      expect(session.state()).toBe(stateBefore)
      expect((await repository.draft(context))?.config).toEqual(editedY)
      expect((await repository.draft(context))?.draftVersion).toBe(4)
    }
  })

  it("summarises publish after a migration (difference cannot be computed), first publication and null baseline leave", async () => {
    const manifest: DesignManifest = deepFreeze({
      patterns: referenceManifest.patterns.map(pattern =>
        pattern.id === "editorial" ? { ...pattern, version: "1.1.0" } : pattern),
    })
    const migrations = {
      patterns: [{ pattern: "editorial", from: "1.0.0", to: "1.1.0", steps: [{ op: "mapControlValue" as const, control: "readingWidth", from: 72, to: 80 }] }],
    }
    const repository = createInMemoryDesignRepository()
    const oldConfig: DesignConfig = deepFreeze({ ...profiles, patterns: { editorial: "1.0.0", product: "1.0.0" } })
    const saved = await repository.saveDraft(context, {
      config: oldConfig, base: null, state: "open", origin: "edit", restoredFrom: null,
    }, { draftVersion: null })
    expect(saved.ok).toBe(true)
    const committed = await repository.commitPublication(context, {
      expectedHead: null,
      expectedDraftVersion: 1,
      revision: {
        number: 1, previous: null, config: oldConfig, publishedAt: "2026-12-21T12:00:00.000Z",
        actor: "ana", restoredFrom: null,
      },
      event: {
        type: "DesignRevisionPublished", organization: context.organization, surface: context.surface,
        revision: 1, previous: null, restoredFrom: null, publishedAt: "2026-12-21T12:00:00.000Z",
      },
    })
    expect(committed.ok).toBe(true)
    const { session } = await makeEditor({
      repository, manifest, migrations,
      tools: { sensitive: { publish: true } },
    })
    expect(session.state().origin).toBe("head")
    const migrated = await session.execute("design.migrate", {})
    expect(migrated.ok).toBe(true)
    expect(session.state()).toMatchObject({ origin: "draft", dirty: false, localRevision: 1 })
    expect(session.state().config?.patterns.editorial).toBe("1.1.0")
    const challenge = await session.execute("design.publish", {})
    expect(challenge.ok).toBe(false)
    if (!challenge.ok) {
      expect(challenge.error.code).toBe("editor.confirmation-required")
      const summary = (challenge.error as { summary?: Record<string, unknown> }).summary
      expect(summary).toMatchObject({ command: "design.publish", draftVersion: 3, head: 1 })
      expect(summary?.changes).toBeUndefined()
      expect(summary?.changesError).toMatchObject({ code: "migration.required" })
      const token = (challenge.error as { confirmation: string }).confirmation
      const published = await session.execute("design.publish", {}, { confirmation: token })
      expect(published.ok).toBe(true)
      expect(session.state()).toMatchObject({ origin: "head", head: 2, draft: { draftVersion: 4, open: false }, dirty: false })
      expect(session.state().published).toMatchObject({ revision: 2 })
      expect(session.state().config?.patterns.editorial).toBe("1.1.0")
    }
  })

  it("runs replace-preset, restore-replace and lossy-migrate confirmation flows end to end", async () => {
    const clock = (await import("./editor-helpers.ts")).fakeClock()
    // replace preset
    {
      const repository = await seedDraft()
      const { session } = await makeEditor({
        repository, clock, presets: samplePresets,
        tools: { sensitive: { presetReplace: true } },
      })
      await session.execute("design.setControl", { control: "readingWidth", value: 70 })
      const before = session.state()
      expect(await session.execute(
        "design.applyPreset",
        { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "replace" },
      )).toMatchObject({ ok: false, error: { code: "editor.unsaved-changes" } })
      expect(session.state()).toBe(before)
      const challenge = await session.execute(
        "design.applyPreset",
        { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "replace" },
        { discard: true },
      )
      expect(challenge).toMatchObject({ ok: false, error: { code: "editor.confirmation-required" } })
      expect(session.state()).toBe(before)
      const token = (challenge.ok ? "" : (challenge.error as { confirmation: string }).confirmation)
      const summary = (challenge.ok ? null : (challenge.error as unknown as { summary: { command: string; changes: readonly unknown[] } }).summary)
      expect(summary?.command).toBe("design.applyPreset")
      expect(summary?.changes.length).toBeGreaterThan(0)
      const confirmed = await session.execute(
        "design.applyPreset",
        { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "replace" },
        { discard: true, confirmation: token },
      )
      expect(confirmed.ok).toBe(true)
      expect(session.state()).toMatchObject({ origin: "draft", dirty: false, localRevision: 2, canUndo: false })
      expect(session.state().config?.preferences.editorial?.controls).toEqual({ readingWidth: 72, motion: "none" })
    }
    // restore replace with confirmation, dirty discard and validation failures preserving local state
    {
      const { repository, service } = await seedPublished()
      const second = await service.saveDraft({ context, actor: "ana", config: editedX, expectedDraftVersion: 2 })
      expect(second.ok).toBe(true)
      const secondPublished = await service.publish({ context, actor: "ana", capabilities, expectedHead: 1, expectedDraftVersion: 3 })
      expect(secondPublished.ok).toBe(true)
      const { session } = await makeEditor({
        repository, clock, tools: { sensitive: { restoreReplace: true } },
      })
      expect(session.state().origin).toBe("head")
      await session.execute("design.setControl", { control: "readingWidth", value: 70 })
      const challenge = await session.execute("design.restore", { revision: 1, replace: true }, { discard: true })
      expect(challenge).toMatchObject({ ok: false, error: { code: "editor.confirmation-required" } })
      const token = (challenge.ok ? "" : (challenge.error as { confirmation: string }).confirmation)
      const summary = (challenge.ok ? null : (challenge.error as unknown as { summary: { command: string; changes: readonly unknown[] } }).summary)
      expect(summary?.command).toBe("design.restore")
      expect(summary?.changes.length).toBeGreaterThan(0)
      // Local edit invalidates the challenge and keeps all local work.
      await session.execute("design.setControl", { control: "readingWidth", value: 71 })
      const stale = await session.execute("design.restore", { revision: 1, replace: true }, { discard: true, confirmation: token })
      expect(stale).toMatchObject({ ok: false, error: { code: "editor.confirmation-stale" } })
      expect(session.state()).toMatchObject({ dirty: true, localRevision: 2 })
      expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(71)
      const fresh = await session.execute("design.restore", { revision: 1, replace: true }, { discard: true })
      const freshToken = (fresh.ok ? "" : (fresh.error as { confirmation: string }).confirmation)
      const confirmed = await session.execute("design.restore", { revision: 1, replace: true }, { discard: true, confirmation: freshToken })
      expect(confirmed.ok).toBe(true)
      expect(session.state()).toMatchObject({ origin: "draft", dirty: false, localRevision: 3, canUndo: false })
      expect(session.state().config).toEqual(profiles)
      expect(session.state().published).toMatchObject({ revision: 2, config: editedX })
    }
    // lossy migration with confirmation, plan-derived losses and disabled variant refusal
    {
      const manifest: DesignManifest = deepFreeze({
        patterns: referenceManifest.patterns.map(pattern =>
          pattern.id === "editorial" ? { ...pattern, version: "1.1.0" } : pattern),
      })
      const migrations = {
        patterns: [{ pattern: "editorial", from: "1.0.0", to: "1.1.0", steps: [{ op: "dropControl" as const, control: "readingWidth" }] }],
      }
      const oldConfig: DesignConfig = deepFreeze({ ...profiles, patterns: { editorial: "1.0.0", product: "1.0.0" } })
      const repository = createInMemoryDesignRepository()
      await repository.saveDraft(context, { config: oldConfig, base: null, state: "open", origin: "edit", restoredFrom: null }, { draftVersion: null })
      const disabled = await makeEditor({ repository, manifest, migrations })
      const disabledBefore = disabled.session.state()
      expect(await disabled.session.execute("design.migrate", {}, { confirmation: "unused" })).toMatchObject({
        ok: false, error: { code: "editor.action-disabled" },
      })
      expect(disabled.session.state()).toBe(disabledBefore)
      expect((await repository.draft(context))?.draftVersion).toBe(1)

      const { session } = await makeEditor({
        repository, manifest, migrations,
        tools: { sensitive: { migrationLosses: true } },
      })
      const challenge = await session.execute("design.migrate", {})
      expect(challenge).toMatchObject({ ok: false, error: { code: "editor.confirmation-required" } })
      if (challenge.ok) throw new Error("expected challenge")
      const summary = (challenge.error as unknown as { summary: { command: string; losses: readonly { control: string; value: unknown }[] } }).summary
      expect(summary.command).toBe("design.migrate")
      expect(summary.losses).toEqual([
        { pattern: "editorial", profile: "editorial", kind: "control", id: "readingWidth", value: 72 },
      ])
      const token = (challenge.error as { confirmation: string }).confirmation
      const confirmed = await session.execute("design.migrate", {}, { confirmation: token })
      expect(confirmed.ok).toBe(true)
      expect(session.state()).toMatchObject({ origin: "draft", dirty: false, localRevision: 1, canUndo: false })
      expect(session.state().config?.patterns.editorial).toBe("1.1.0")
      expect(session.state().config?.preferences.editorial?.controls).toEqual({})
      expect(Array.isArray(session.state().resolution)).toBe(false)
      const stored = await repository.draft(context)
      expect(stored?.origin).toBe("migration")
      expect(stored?.draftVersion).toBe(2)
    }
    // lossless migrate with a confirmation is invalid-command even when the command is sensitive
    {
      const manifest: DesignManifest = deepFreeze({
        patterns: referenceManifest.patterns.map(pattern =>
          pattern.id === "editorial" ? { ...pattern, version: "1.1.0" } : pattern),
      })
      const migrations = {
        patterns: [{ pattern: "editorial", from: "1.0.0", to: "1.1.0", steps: [{ op: "mapControlValue" as const, control: "readingWidth", from: 72, to: 80 }] }],
      }
      const oldConfig: DesignConfig = deepFreeze({ ...profiles, patterns: { editorial: "1.0.0", product: "1.0.0" } })
      const repository = createInMemoryDesignRepository()
      await repository.saveDraft(context, { config: oldConfig, base: null, state: "open", origin: "edit", restoredFrom: null }, { draftVersion: null })
      const { session } = await makeEditor({
        repository, manifest, migrations,
        tools: { sensitive: { migrationLosses: true } },
      })
      const before = session.state()
      expect(await session.execute("design.migrate", {}, { confirmation: "x" })).toMatchObject({
        ok: false, error: { code: "editor.invalid-command" },
      })
      expect(session.state()).toBe(before)
      expect((await repository.draft(context))?.draftVersion).toBe(1)
    }
  })

  it("covers stale replace-migration sessions and local edits preserving state", async () => {
    const manifest: DesignManifest = deepFreeze({
      patterns: referenceManifest.patterns.map(pattern =>
        pattern.id === "editorial" ? { ...pattern, version: "1.1.0" } : pattern),
    })
    const migrations = {
      patterns: [{ pattern: "editorial", from: "1.0.0", to: "1.1.0", steps: [{ op: "dropControl" as const, control: "readingWidth" }] }],
    }
    const oldConfig: DesignConfig = deepFreeze({ ...profiles, patterns: { editorial: "1.0.0", product: "1.0.0" } })
    const repository = createInMemoryDesignRepository()
    await repository.saveDraft(context, { config: oldConfig, base: null, state: "open", origin: "edit", restoredFrom: null }, { draftVersion: null })
    const { session } = await makeEditor({
      repository, manifest, migrations,
      tools: { sensitive: { migrationLosses: true } },
    })
    // Another tab writes a new draft version behind the session.
    const saved = await repository.saveDraft(context, {
      config: oldConfig, base: null, state: "open", origin: "edit", restoredFrom: null,
    }, { draftVersion: 1 })
    expect(saved.ok).toBe(true)
    const stateBefore = session.state()
    const conflict = await session.execute("design.migrate", {})
    expect(conflict).toMatchObject({
      ok: false, error: { code: "draft.conflict", reason: { draftVersion: 2 } },
    })
    if (!conflict.ok) expect((conflict.error as { confirmation?: string }).confirmation).toBeUndefined()
    expect(session.state()).toBe(stateBefore)
    expect((await repository.draft(context))?.draftVersion).toBe(2)
    expect((await repository.draft(context))?.config).toEqual(oldConfig)
  })
})
