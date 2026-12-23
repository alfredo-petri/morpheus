import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { referenceManifest } from "../src/core/index.ts"
import type { DesignConfig, DesignManifest } from "../src/core/index.ts"
import { createInMemoryDesignRepository } from "../src/publication/index.ts"
import type { ConfirmationStore, ExecuteResult } from "../src/editor/index.ts"
import { capabilities, context, deepFreeze, identity, profiles } from "./fixtures.ts"
import {
  fakeClock,
  makeEditor,
  seedDraft,
  seedPublished,
} from "./editor-helpers.ts"

const MODES = ["session", "hmac"] as const
type Mode = (typeof MODES)[number]

function hmacSecret(): string {
  return `hex:${randomBytes(32).toString("hex")}`
}

function memoryStore(fail = false): ConfirmationStore & { fail: boolean } {
  const records = new Map<string, { expiresAt: number; consumed: boolean }>()
  return {
    fail,
    async consume(key, input) {
      if (this.fail) throw new Error("store-secret-sentinel")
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

function confirmationOptions(mode: Mode, store: ConfirmationStore & { fail: boolean } = memoryStore()) {
  return mode === "session"
    ? { mode: "session" as const, ttlMs: 60_000 }
    : { mode: "hmac" as const, secret: hmacSecret(), store, ttlMs: 60_000 }
}

type MutablePattern = {
  id: string
  version: string
  controls: Record<string, unknown>
  constraints: unknown[]
  sources?: string[]
  sections: Record<string, { default?: unknown; variants?: string[] }>
}
type MutableManifest = { patterns: MutablePattern[] }

function mutableManifest(): { manifest: DesignManifest; raw: MutableManifest } {
  const raw = structuredClone(referenceManifest) as unknown as MutableManifest
  return { manifest: raw as unknown as DesignManifest, raw }
}

function pattern(raw: MutableManifest, id: string): MutablePattern {
  const found = raw.patterns.find(item => item.id === id)
  if (!found) throw new Error(`missing pattern ${id}`)
  return found
}

function hybridSections(raw: MutableManifest, source: "editorial" | "product"): void {
  const hybrid = pattern(raw, "hybrid")
  hybrid.sections = source === "editorial"
    ? {
      hero: { default: { pattern: "editorial", variant: "typographic" } },
      articles: { default: { pattern: "editorial", variant: "list" } },
      projects: { default: { pattern: "editorial", variant: "list" } },
    }
    : {
      hero: { default: { pattern: "product", variant: "showcase" } },
      articles: { default: { pattern: "product", variant: "cards" } },
      projects: { default: { pattern: "product", variant: "grid" } },
    }
}

function hybridConfig(): DesignConfig {
  const config: DesignConfig = {
    schemaVersion: 1,
    context,
    identity,
    activePattern: "hybrid",
    patterns: { editorial: "1.0.0", product: "1.0.0", hybrid: "1.0.0" },
    preferences: {
      hybrid: { controls: { readingWidth: 70 } },
      editorial: { controls: { readingWidth: 72, motion: "none" } },
      product: { controls: { density: "compact", previewEffects: "off" } },
    },
  }
  return deepFreeze(config)
}

function challenge(result: ExecuteResult): { token: string; summary: { changes?: readonly { path: readonly (string | number)[]; effective: boolean }[]; losses?: readonly { id: string; value: unknown }[] } } {
  expect(result.ok).toBe(false)
  if (result.ok) throw new Error("expected confirmation challenge")
  expect(result.error.code).toBe("editor.confirmation-required")
  const error = result.error as unknown as { confirmation?: string; summary?: { changes?: readonly { path: readonly (string | number)[]; effective: boolean }[]; losses?: readonly { id: string; value: unknown }[] } }
  expect(typeof error.confirmation).toBe("string")
  expect(error.confirmation!.length).toBeGreaterThan(0)
  return { token: error.confirmation!, summary: error.summary ?? {} }
}

function effectiveAt(summary: { changes?: readonly { path: readonly (string | number)[]; effective: boolean }[] }, path: readonly (string | number)[]): boolean | undefined {
  return summary.changes?.find(change => JSON.stringify(change.path) === JSON.stringify(path))?.effective
}

describe("Round 2 I1: confirmation token binds the presented summary, manifest and plan", () => {
  it("rejects a publish confirmation when the manifest changes between challenge and confirmation in both modes", async () => {
    for (const mode of MODES) {
      const { manifest, raw } = mutableManifest()
      hybridSections(raw, "editorial")
      const repository = await seedDraft(hybridConfig())
      const { session } = await makeEditor({
        repository,
        manifest,
        tools: { sensitive: { publish: true } },
        confirmation: confirmationOptions(mode),
      })
      const first = challenge(await session.execute("design.publish", {}))
      expect(effectiveAt(first.summary, ["preferences", "product", "controls", "density"])).toBe(false)
      hybridSections(raw, "product")
      const result = await session.execute("design.publish", {}, { confirmation: first.token })
      expect(result.ok, mode).toBe(false)
      if (!result.ok) expect(result.error.code).toBe("editor.confirmation-stale")
      const draft = await repository.draft(context)
      const head = await repository.head(context)
      expect(head).toBeNull()
      expect(draft).toMatchObject({ state: "open", draftVersion: 1 })
      expect(draft?.config).toEqual(hybridConfig())
      expect(session.state()).toMatchObject({ origin: "draft", head: null, localRevision: 0, dirty: false })
      expect(session.state().config).toEqual(hybridConfig())
      const fresh = challenge(await session.execute("design.publish", {}))
      expect(effectiveAt(fresh.summary, ["preferences", "product", "controls", "density"])).toBe(true)
    }
  })

  it("rejects an applyPreset replace confirmation when the manifest changes in both modes", async () => {
    const presets = {
      presets: [{
        id: "hybrid-tune",
        version: "1.0.0",
        pattern: "editorial",
        patternVersion: "1.0.0",
        activate: false,
        controls: { motion: "subtle" },
      }],
    }
    for (const mode of MODES) {
      const { manifest, raw } = mutableManifest()
      hybridSections(raw, "editorial")
      const repository = await seedDraft(hybridConfig())
      const { session } = await makeEditor({
        repository,
        manifest,
        presets,
        tools: { sensitive: { presetReplace: true } },
        confirmation: confirmationOptions(mode),
      })
      const first = challenge(await session.execute(
        "design.applyPreset",
        { preset: { id: "hybrid-tune", version: "1.0.0" }, mode: "replace" },
      ))
      expect(effectiveAt(first.summary, ["preferences", "editorial", "controls", "motion"])).toBe(true)
      hybridSections(raw, "product")
      const result = await session.execute(
        "design.applyPreset",
        { preset: { id: "hybrid-tune", version: "1.0.0" }, mode: "replace" },
        { confirmation: first.token },
      )
      expect(result.ok, mode).toBe(false)
      if (!result.ok) expect(result.error.code).toBe("editor.confirmation-stale")
      expect((await repository.draft(context))?.draftVersion).toBe(1)
      expect((await repository.draft(context))?.config).toEqual(hybridConfig())
      expect(session.state()).toMatchObject({ localRevision: 0, dirty: false })
      const fresh = challenge(await session.execute(
        "design.applyPreset",
        { preset: { id: "hybrid-tune", version: "1.0.0" }, mode: "replace" },
      ))
      expect(effectiveAt(fresh.summary, ["preferences", "editorial", "controls", "motion"])).toBe(false)
    }
  })

  it("rejects a restore replace confirmation when the manifest changes in both modes", async () => {
    const baseConfig = hybridConfig()
    const targetConfig = deepFreeze<DesignConfig>({
      ...baseConfig,
      preferences: {
        ...baseConfig.preferences,
        editorial: { controls: { readingWidth: 66, motion: "subtle" } },
      },
    })
    for (const mode of MODES) {
      const { manifest, raw } = mutableManifest()
      hybridSections(raw, "editorial")
      const { repository, service } = await seedPublished(baseConfig)
      const open = await service.saveDraft({ context, actor: "ana", config: targetConfig, expectedDraftVersion: 2 })
      expect(open.ok).toBe(true)
      if (!open.ok) continue
      const published = await service.publish({
        context,
        actor: "ana",
        capabilities,
        expectedHead: 1,
        expectedDraftVersion: open.value.draftVersion,
      })
      expect(published.ok).toBe(true)
      if (!published.ok) continue
      const { session } = await makeEditor({
        repository,
        manifest,
        tools: { sensitive: { restoreReplace: true } },
        confirmation: confirmationOptions(mode),
      })
      const first = challenge(await session.execute("design.restore", { revision: 1, replace: true }))
      expect(effectiveAt(first.summary, ["preferences", "editorial", "controls", "motion"])).toBe(true)
      hybridSections(raw, "product")
      const result = await session.execute(
        "design.restore",
        { revision: 1, replace: true },
        { confirmation: first.token },
      )
      expect(result.ok, mode).toBe(false)
      if (!result.ok) expect(result.error.code).toBe("editor.confirmation-stale")
      expect((await repository.head(context))?.number).toBe(2)
      expect((await repository.draft(context))?.draftVersion).toBe(open.value.draftVersion + 1)
      expect((await repository.draft(context))?.state).toBe("closed")
      expect(session.state()).toMatchObject({ origin: "head", head: 2, localRevision: 0, dirty: false })
      expect(session.state().config).toEqual(targetConfig)
      const fresh = challenge(await session.execute("design.restore", { revision: 1, replace: true }))
      expect(effectiveAt(fresh.summary, ["preferences", "editorial", "controls", "motion"])).toBe(false)
    }
  })

  it("rejects a lossy migrate confirmation when the manifest adds losses and presents all losses on the next challenge in both modes", async () => {
    const migrations = {
      patterns: [
        { pattern: "editorial", from: "1.0.0", to: "1.1.0", steps: [{ op: "dropControl" as const, control: "readingWidth" }] },
        { pattern: "editorial", from: "1.1.0", to: "1.2.0", steps: [{ op: "dropControl" as const, control: "motion" }] },
      ],
    }
    const oldConfig: DesignConfig = deepFreeze({
      ...profiles,
      preferences: { editorial: { controls: { readingWidth: 72, motion: "none" } } },
    })
    for (const mode of MODES) {
      const { manifest, raw } = mutableManifest()
      pattern(raw, "editorial").version = "1.1.0"
      const repository = createInMemoryDesignRepository()
      await repository.saveDraft(context, {
        config: oldConfig,
        base: null,
        state: "open",
        origin: "edit",
        restoredFrom: null,
      }, { draftVersion: null })
      const { session } = await makeEditor({
        repository,
        manifest,
        migrations,
        tools: { sensitive: { migrationLosses: true } },
        confirmation: confirmationOptions(mode),
      })
      const first = challenge(await session.execute("design.migrate", {}))
      expect(first.summary.losses?.map(item => item.id)).toEqual(["readingWidth"])
      pattern(raw, "editorial").version = "1.2.0"
      const result = await session.execute("design.migrate", {}, { confirmation: first.token })
      expect(result.ok, mode).toBe(false)
      if (!result.ok) expect(result.error.code).toBe("editor.confirmation-stale")
      expect((await repository.draft(context))?.draftVersion).toBe(1)
      expect((await repository.draft(context))?.config).toEqual(oldConfig)
      expect((await repository.head(context))).toBeNull()
      expect(session.state()).toMatchObject({ origin: "draft", localRevision: 0, dirty: false })
      expect(session.state().config).toEqual(oldConfig)
      const fresh = challenge(await session.execute("design.migrate", {}))
      expect(fresh.summary.losses?.map(item => item.id).sort()).toEqual(["motion", "readingWidth"])
    }
  })

  it("binds the migration destination and plan even when losses stay the same in both modes", async () => {
    const oldConfig: DesignConfig = deepFreeze({
      ...profiles,
      preferences: { editorial: { controls: { readingWidth: 72, motion: "none" } } },
    })
    for (const mode of MODES) {
      const migrations = {
        patterns: [{
          pattern: "editorial",
          from: "1.0.0",
          to: "1.1.0",
          steps: [
            { op: "mapControlValue" as const, control: "readingWidth", from: 72, to: 80 },
            { op: "dropControl" as const, control: "motion" },
          ],
        }],
      }
      const { manifest, raw } = mutableManifest()
      pattern(raw, "editorial").version = "1.1.0"
      const repository = createInMemoryDesignRepository()
      await repository.saveDraft(context, {
        config: oldConfig,
        base: null,
        state: "open",
        origin: "edit",
        restoredFrom: null,
      }, { draftVersion: null })
      const { session } = await makeEditor({
        repository,
        manifest,
        migrations,
        tools: { sensitive: { migrationLosses: true } },
        confirmation: confirmationOptions(mode),
      })
      const first = challenge(await session.execute("design.migrate", {}))
      expect(first.summary.losses?.map(item => item.id)).toEqual(["motion"])
      migrations.patterns[0]!.steps[0] = { op: "mapControlValue", control: "readingWidth", from: 72, to: 82 }
      const result = await session.execute("design.migrate", {}, { confirmation: first.token })
      expect(result.ok, mode).toBe(false)
      if (!result.ok) expect(result.error.code).toBe("editor.confirmation-stale")
      expect((await repository.draft(context))?.draftVersion).toBe(1)
      expect((await repository.draft(context))?.config).toEqual(oldConfig)
      expect(session.state()).toMatchObject({ localRevision: 0, dirty: false })
      expect(session.state().config).toEqual(oldConfig)
    }
  })

  it("recomputes resolution and options consistently when the host mutates the shared manifest reference", async () => {
    const { manifest, raw } = mutableManifest()
    const { session } = await makeEditor({ repository: await seedDraft(), manifest })
    const initial = session.state()
    expect(Array.isArray(initial.resolution)).toBe(false)
    pattern(raw, "editorial").controls.extra = { kind: "choice", values: ["a", "b"], default: "a" }
    const changed = session.state()
    expect(Array.isArray(changed.resolution)).toBe(false)
    const changedResolution = changed.resolution as { controls?: Record<string, unknown> } | readonly unknown[] | null
    expect((changedResolution as { controls: Record<string, unknown> }).controls).toHaveProperty("extra")
    const options = await session.execute("design.options", {})
    expect(options.ok).toBe(true)
    if (options.ok && options.command === "design.options") {
      expect(options.value.controls).toHaveProperty("extra")
    }
    pattern(raw, "editorial").constraints = [
      { control: "readingWidth", equals: 72, target: "motion", allowed: ["none"] },
    ]
    const invalid = session.state()
    expect(Array.isArray(invalid.resolution)).toBe(true)
    const blocked = await session.execute("design.options", {})
    expect(blocked).toMatchObject({ ok: false, error: { code: "editor.config-invalid" } })
    if (!blocked.ok && blocked.error.code === "editor.config-invalid") {
      expect(blocked.error.errors).toEqual(invalid.resolution)
    }
  })

  it("rejects confirmation when the presented discard intent changes", async () => {
    for (const mode of MODES) {
      const { manifest } = mutableManifest()
      const presets = {
        presets: [{
          id: "replace-editorial",
          version: "1.0.0",
          pattern: "editorial",
          patternVersion: "1.0.0",
          activate: true,
          controls: { readingWidth: 64 },
        }],
      }
      const { session } = await makeEditor({
        repository: await seedDraft(),
        manifest,
        presets,
        tools: { sensitive: { presetReplace: true } },
        confirmation: confirmationOptions(mode),
      })
      const first = challenge(await session.execute(
        "design.applyPreset",
        { preset: { id: "replace-editorial", version: "1.0.0" }, mode: "replace" },
        { discard: true },
      ))
      const result = await session.execute(
        "design.applyPreset",
        { preset: { id: "replace-editorial", version: "1.0.0" }, mode: "replace" },
        { discard: false, confirmation: first.token },
      )
      expect(result.ok, mode).toBe(false)
      if (!result.ok) expect(result.error.code).toBe("editor.confirmation-stale")
      expect((await session.state().config)).toEqual(profiles)
    }
  })
})

describe("Round 2 adjustment 3: leave and graceful dispose reject clock or store failures", () => {
  it("distinguishes Clock failure from ConfirmationStore failure on requestLeave, preserves state and keeps the queue moving", async () => {
    const clock = fakeClock()
    let failClock = true
    const flakyClock = {
      now: () => {
        if (failClock) throw new Error("clock-secret-sentinel")
        return clock.now()
      },
      advance: clock.advance,
      set: clock.set,
    }
    const store = memoryStore()
    const { session } = await makeEditor({
      repository: await seedDraft(),
      clock: flakyClock,
      tools: { sensitive: { publish: true } },
      confirmation: { mode: "hmac", secret: hmacSecret(), store, ttlMs: 60_000 },
    })
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const before = session.state()
    await expect(session.requestLeave({ intent: "navigate" })).rejects.toThrow(/^Clock failure$/)
    expect(session.state()).toBe(before)
    expect(await session.execute("design.state", {})).toMatchObject({ ok: true, value: { dirty: true } })
    expect(session.state()).toBe(before)

    failClock = false
    const challengeResult = await session.requestLeave({ intent: "navigate" })
    expect(challengeResult.status).toBe("confirmation-required")
    if (challengeResult.status !== "confirmation-required") return
    store.fail = true
    let failure: unknown
    try {
      await session.requestLeave({ intent: "navigate", decision: { confirmation: challengeResult.confirmation } })
    } catch (error) {
      failure = error
    }
    expect(failure).toBeInstanceOf(TypeError)
    expect((failure as Error).message).toBe("Confirmation store failure")
    expect((failure as Error).message).not.toContain("clock-secret-sentinel")
    expect((failure as Error).message).not.toContain("store-secret-sentinel")
    expect(session.state()).toBe(before)
    expect(await session.execute("design.state", {})).toMatchObject({ ok: true, value: { dirty: true } })
  })

  it("distinguishes Clock failure from ConfirmationStore failure on graceful dispose, preserves state and keeps the queue moving", async () => {
    const clock = fakeClock()
    let failClock = true
    const flakyClock = {
      now: () => {
        if (failClock) throw new Error("clock-secret-sentinel")
        return clock.now()
      },
      advance: clock.advance,
      set: clock.set,
    }
    const store = memoryStore()
    const { session } = await makeEditor({
      repository: await seedDraft(),
      clock: flakyClock,
      tools: { sensitive: { publish: true } },
      confirmation: { mode: "hmac", secret: hmacSecret(), store, ttlMs: 60_000 },
    })
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const before = session.state()
    await expect(session.dispose()).rejects.toThrow(/^Clock failure$/)
    expect(session.state()).toBe(before)
    expect(await session.execute("design.state", {})).toMatchObject({ ok: true, value: { dirty: true } })
    expect(session.state()).toBe(before)

    failClock = false
    const challengeResult = await session.dispose()
    expect(challengeResult.status).toBe("confirmation-required")
    if (challengeResult.status !== "confirmation-required") return
    store.fail = true
    let failure: unknown
    try {
      await session.dispose({ confirmation: challengeResult.confirmation })
    } catch (error) {
      failure = error
    }
    expect(failure).toBeInstanceOf(TypeError)
    expect((failure as Error).message).toBe("Confirmation store failure")
    expect((failure as Error).message).not.toContain("clock-secret-sentinel")
    expect((failure as Error).message).not.toContain("store-secret-sentinel")
    expect(session.state()).toBe(before)
    expect(await session.execute("design.state", {})).toMatchObject({ ok: true, value: { dirty: true } })
    store.fail = false
    expect(await session.dispose({ confirmation: challengeResult.confirmation })).toEqual({ status: "allowed" })
    expect(await session.execute("design.state", {})).toMatchObject({ ok: false, error: { code: "editor.session-expired" } })
  })
})

describe("Round 2 adjustment 4: documentation and spec match the implemented contract", () => {
  it("documents manifest policy, lookup infrastructure failure and leave rejections, and aligns spec items", () => {
    const editorDoc = readFileSync("docs/editor.md", "utf8")
    const mcpDoc = readFileSync("docs/design-mcp.md", "utf8")
    const spec = readFileSync("specs/005-editor-adapters.md", "utf8")

    expect(editorDoc).toContain("Clock failure")
    expect(editorDoc).toContain("Confirmation store failure")
    expect(editorDoc).toContain("Manifest updates")
    expect(editorDoc).toContain("same manifest reference")
    expect(mcpDoc).not.toContain("A rejected lookup promise is treated as `denied`")
    expect(mcpDoc).toMatch(/rejected lookup[^\n]*infrastructure-failed/i)
    expect(spec).not.toContain("TelemetryReason = CommandErrorCodeByCommand[EditorCommand] | \"logout\" | \"revocation\" | \"shutdown\"")
    expect(spec).toContain("TelemetryReason = CommandErrorCodeByCommand[EditorCommand] | EditorErrorCode")
    expect(spec).toContain("PresetError[\"code\"]")
    expect(spec).not.toContain("`design.setPattern` só escolhe o padrão ativo e nunca altera a versão guardada de um padrão: se `patterns` já tiver uma versão diferente da pedida (por exemplo, uma versão mais antiga que exige migração), o comando falha atomicamente com `pattern.version-mismatch` (`errors` estruturado e `reason: { expected, stored, issue: \"migration-required\" }`) sem mudar config, resolution, histórico, `localRevision` ou `dirty`; somente `design.migrate` altera versões de padrões.")
    expect(spec).toContain("resumo canônico")
    expect(spec).toContain("Política de atualização do manifesto")
    expect(spec).not.toContain("Rejeição de `options.session` em lookup `call` ou `list` é tratada como `denied` fail-closed")
    expect(spec).toContain("Clock failure")
    expect(spec).toContain("Confirmation store failure")
    const history = spec.slice(spec.indexOf("- **Histórico e proteção contra perda"), spec.indexOf("- **dirty, histórico"))
    expect(history).toContain("action-disabled")
    const patternSection = spec.slice(spec.indexOf("- **`design.setPattern`, confirmação e migração explícita"), spec.indexOf("- **Resumo de confirmação"))
    expect(patternSection).toContain("versão inexistente")
    expect(patternSection).toContain("Hybrid")
  })
})
