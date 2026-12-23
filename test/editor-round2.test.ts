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
  const presets = {
    presets: [{ id: "hybrid-tune", version: "1.0.0", pattern: "editorial", patternVersion: "1.0.0", activate: false, controls: { motion: "subtle" } }],
  }
  const restoreSource = deepFreeze<DesignConfig>({
    ...hybridConfig(),
    preferences: { ...hybridConfig().preferences, editorial: { controls: { readingWidth: 66, motion: "subtle" } } },
  })
  /** Revision 1 is the restore source and the open draft holds the Hybrid configuration. */
  async function seedHybrid() {
    const { repository, service } = await seedPublished(restoreSource)
    const saved = await service.saveDraft({ context, actor: "ana", config: hybridConfig(), expectedDraftVersion: 2 })
    expect(saved.ok).toBe(true)
    return repository
  }
  const sensitive = [
    { command: "design.publish", input: {}, path: ["preferences", "editorial", "controls", "motion"] },
    { command: "design.applyPreset", input: { preset: { id: "hybrid-tune", version: "1.0.0" }, mode: "replace" }, path: ["preferences", "editorial", "controls", "motion"] },
    { command: "design.restore", input: { revision: 1, replace: true }, path: ["preferences", "editorial", "controls", "motion"] },
  ] as const

  for (const { command, input, path } of sensitive) {
    it(`${command}: a host manifest change does not reach the session, whose confirmation applies what was presented`, async () => {
      for (const mode of MODES) {
        const { manifest, raw } = mutableManifest()
        hybridSections(raw, "editorial")
        const { session } = await makeEditor({
          repository: await seedHybrid(), manifest, presets,
          tools: { sensitive: { publish: true, presetReplace: true, restoreReplace: true } },
          confirmation: confirmationOptions(mode),
        })
        const first = challenge(await session.execute(command, input))
        expect(effectiveAt(first.summary, path), mode).toBe(true)
        hybridSections(raw, "product")
        expect(effectiveAt(challenge(await session.execute(command, input)).summary, path), mode).toBe(true)
        expect(await session.execute(command, input, { confirmation: first.token }), mode).toMatchObject({ ok: true })
      }
    })

    it(`${command}: a session created with another manifest refuses the token as stale without writing`, async () => {
      const confirmation = confirmationOptions("hmac")
      const repository = await seedHybrid()
      const open = async (source: "editorial" | "product") => {
        const { manifest, raw } = mutableManifest()
        hybridSections(raw, source)
        return (await makeEditor({
          repository, manifest, presets, confirmation,
          tools: { sensitive: { publish: true, presetReplace: true, restoreReplace: true } },
        })).session
      }
      const first = challenge(await (await open("editorial")).execute(command, input))
      const renewed = await open("product")
      const before = renewed.state()
      expect(await renewed.execute(command, input, { confirmation: first.token })).toMatchObject({ ok: false, error: { code: "editor.confirmation-stale" } })
      expect(renewed.state()).toBe(before)
      expect(await repository.draft(context)).toMatchObject({ state: "open", draftVersion: 3, config: hybridConfig() })
      expect((await repository.head(context))?.number).toBe(1)
      expect(effectiveAt(challenge(await renewed.execute(command, input)).summary, path)).toBe(false)
    })
  }

  it("binds the losses, destination and plan of a migration to the token of a session created again", async () => {
    const oldConfig: DesignConfig = deepFreeze({
      ...profiles,
      preferences: { editorial: { controls: { readingWidth: 72, motion: "none" } } },
    })
    const steps = (to: number) => [
      { op: "mapControlValue" as const, control: "readingWidth", from: 72, to },
      { op: "dropControl" as const, control: "motion" },
    ]
    const registry = (first: ReturnType<typeof steps>) => ({
      patterns: [
        { pattern: "editorial", from: "1.0.0", to: "1.1.0", steps: first },
        { pattern: "editorial", from: "1.1.0", to: "1.2.0", steps: [{ op: "dropControl" as const, control: "readingWidth" }] },
      ],
    })
    const repository = createInMemoryDesignRepository()
    await repository.saveDraft(context, { config: oldConfig, base: null, state: "open", origin: "edit", restoredFrom: null }, { draftVersion: null })
    const confirmation = confirmationOptions("hmac")
    const open = async (version: string, to: number) => {
      const { manifest, raw } = mutableManifest()
      pattern(raw, "editorial").version = version
      return (await makeEditor({ repository, manifest, migrations: registry(steps(to)), confirmation, tools: { sensitive: { migrationLosses: true } } })).session
    }
    const first = challenge(await (await open("1.1.0", 80)).execute("design.migrate", {}))
    expect(first.summary.losses?.map(item => item.id)).toEqual(["motion"])
    // The same losses with another destination, and a longer plan with more losses.
    for (const [version, to, losses] of [["1.1.0", 82, ["motion"]], ["1.2.0", 80, ["motion", "readingWidth"]]] as const) {
      const renewed = await open(version, to)
      const before = renewed.state()
      expect(await renewed.execute("design.migrate", {}, { confirmation: first.token })).toMatchObject({ ok: false, error: { code: "editor.confirmation-stale" } })
      expect(renewed.state()).toBe(before)
      expect(await repository.draft(context)).toMatchObject({ draftVersion: 1, config: oldConfig })
      expect(challenge(await renewed.execute("design.migrate", {})).summary.losses?.map(item => item.id).sort()).toEqual(losses)
    }
    expect(await (await open("1.1.0", 80)).execute("design.migrate", {}, { confirmation: first.token })).toMatchObject({ ok: true })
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
    expect(editorDoc).toContain("### Host data")
    expect(editorDoc).not.toContain("same manifest reference")
    expect(mcpDoc).not.toContain("A rejected lookup promise is treated as `denied`")
    expect(mcpDoc).toMatch(/rejected lookup[^\n]*infrastructure-failed/i)
    expect(spec).not.toContain("TelemetryReason = CommandErrorCodeByCommand[EditorCommand] | \"logout\" | \"revocation\" | \"shutdown\"")
    expect(spec).toContain("TelemetryReason = CommandErrorCodeByCommand[EditorCommand] | EditorErrorCode")
    expect(spec).toContain("PresetError[\"code\"]")
    expect(spec).not.toContain("`design.setPattern` só escolhe o padrão ativo e nunca altera a versão guardada de um padrão: se `patterns` já tiver uma versão diferente da pedida (por exemplo, uma versão mais antiga que exige migração), o comando falha atomicamente com `pattern.version-mismatch` (`errors` estruturado e `reason: { expected, stored, issue: \"migration-required\" }`) sem mudar config, resolution, histórico, `localRevision` ou `dirty`; somente `design.migrate` altera versões de padrões.")
    expect(spec).toContain("resumo canônico")
    expect(spec).toContain("Dados do host capturados na criação")
    expect(spec).not.toContain("a sessão detecta na próxima observação")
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
