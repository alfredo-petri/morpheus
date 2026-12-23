import { describe, expect, it } from "vitest"
import { EDITOR_ERROR_CODES, DESIGN_COMMANDS, type EditorCommand, type EditorSession } from "../src/editor/index.ts"
import type { DesignConfig } from "../src/core/index.ts"
import { referenceManifest } from "../src/core/index.ts"
import type { DesignRepository, PublicationAction, PublicationPolicy } from "../src/publication/index.ts"
import { createInMemoryDesignRepository } from "../src/publication/index.ts"
import { capabilities, context, deepFreeze, identity, profiles } from "./fixtures.ts"
import {
  makeEditor,
  samplePresets,
  seedDraft,
  seedPublished,
  spyRepository,
} from "./editor-helpers.ts"

const EXAMPLES: Readonly<Record<EditorCommand, unknown>> = {
  "design.options": {},
  "design.state": {},
  "design.compare": { from: 1, to: "head" },
  "design.revisions": { limit: 5 },
  "design.revision": { number: 1 },
  "design.setIdentity": { identity },
  "design.setPattern": { pattern: "editorial", version: "1.0.0" },
  "design.setControl": { control: "readingWidth", value: 70 },
  "design.setSection": { section: "notes", variant: "list" },
  "design.reset": {},
  "design.undo": {},
  "design.redo": {},
  "design.reload": {},
  "design.save": {},
  "design.applyPreset": { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "merge" },
  "design.publish": {},
  "design.restore": { revision: 1 },
  "design.migrate": {},
}

const INVALID_EXAMPLES: Readonly<Record<EditorCommand, unknown>> = {
  ...EXAMPLES,
  "design.options": { extra: true },
  "design.state": { extra: true },
  "design.compare": { from: 0, to: "head" },
  "design.revisions": { limit: 0 },
  "design.revision": { number: 1.5 },
  "design.setIdentity": { identity: { ...identity, radius: -1 } },
  "design.setPattern": { pattern: "editorial" },
  "design.setControl": { control: "readingWidth", value: true },
  "design.setSection": { section: "notes" },
  "design.reset": { extra: true },
  "design.undo": { extra: true },
  "design.redo": { extra: true },
  "design.reload": { extra: true },
  "design.save": { extra: true },
  "design.applyPreset": { preset: { id: "a", version: "1.0.0" }, mode: "unknown" },
  "design.publish": { extra: true },
  "design.restore": { revision: 0 },
  "design.migrate": { extra: true },
}

const EXPECTED_ACTIONS: Readonly<Record<EditorCommand, readonly PublicationAction[]>> = {
  "design.options": ["draft.read", "published.read"],
  "design.state": ["draft.read", "published.read"],
  "design.compare": ["compare"],
  "design.revisions": ["revision.list"],
  "design.revision": ["revision.read"],
  "design.setIdentity": ["draft.read", "published.read"],
  "design.setPattern": ["draft.read", "published.read"],
  "design.setControl": ["draft.read", "published.read"],
  "design.setSection": ["draft.read", "published.read"],
  "design.reset": ["draft.read", "published.read"],
  "design.undo": ["draft.read", "published.read"],
  "design.redo": ["draft.read", "published.read"],
  "design.reload": ["draft.read", "published.read"],
  "design.save": ["draft.read", "published.read", "draft.write"],
  "design.applyPreset": ["preset.apply", "draft.read", "published.read"],
  "design.publish": ["publish", "revision.read", "draft.read", "published.read"],
  "design.restore": ["restore", "revision.read", "draft.read", "published.read"],
  "design.migrate": ["draft.read", "published.read", "draft.write"],
}

interface MutablePolicy extends PublicationPolicy {
  readonly calls: PublicationAction[]
  deny: PublicationAction | null
}

function mutablePolicy(): MutablePolicy {
  const policy: MutablePolicy = {
    calls: [],
    deny: null,
    authorize: async ({ action }) => {
      policy.calls.push(action)
      return { allowed: policy.deny !== action }
    },
  }
  return policy
}

describe("R7/C10: DESIGN_COMMANDS catalog", () => {
  it("defines every canonical command with strict input schemas, actions, risk, sensitivity and variants", () => {
    expect(DESIGN_COMMANDS.map(definition => definition.name)).toEqual(Object.keys(EXAMPLES))
    for (const definition of DESIGN_COMMANDS) {
      expect(definition.actions, definition.name).toEqual(EXPECTED_ACTIONS[definition.name])
      expect(definition.risk, definition.name).toBe(["design.options", "design.state", "design.compare", "design.revisions", "design.revision"].includes(definition.name) ? "read" : "edit")
      expect(definition.sensitive, definition.name).toBe(["design.applyPreset", "design.publish", "design.restore", "design.migrate"].includes(definition.name))
      expect(definition.input.safeParse(EXAMPLES[definition.name]).success, definition.name).toBe(true)
      expect(definition.input.safeParse(INVALID_EXAMPLES[definition.name]).success, definition.name).toBe(false)
    }
    const variants = Object.fromEntries(DESIGN_COMMANDS.map(definition => [definition.name, definition.variants]))
    expect(variants["design.applyPreset"]).toEqual(["merge", "replace"])
    expect(variants["design.restore"]).toEqual(["keep", "replace"])
    expect(variants["design.migrate"]).toEqual(["lossless", "withLosses"])
    expect(variants["design.publish"]).toEqual(["publish"])
    expect(variants["design.state"]).toEqual(["standard"])
    expect([...EDITOR_ERROR_CODES]).toContain("editor.infrastructure-failed")
  })
})

describe("C10: static action authorization and fidelity across every command", () => {
  it("preauthorizes every declared action before reading, denying each action with zero reads, no token or summary", async () => {
    for (const definition of DESIGN_COMMANDS) {
      const policy = mutablePolicy()
      const spy = spyRepository(await seedDraft())
      const { session } = await makeEditor({
        repository: spy.repository,
        policy,
        presets: samplePresets,
        tools: { sensitive: { publish: true, restoreReplace: true, presetReplace: true, migrationLosses: true } },
      })
      const input = EXAMPLES[definition.name]
      for (const action of definition.actions) {
        policy.calls.length = 0
        spy.calls.length = 0
        policy.deny = action
        const result = await session.execute(definition.name, input)
        expect(result.ok, `${definition.name} denying ${action}`).toBe(false)
        if (!result.ok) {
          expect(result.error.code, `${definition.name} denying ${action}`).toBe("publication.unauthorized")
          expect((result.error as { reason?: { action?: string } }).reason?.action).toBe(action)
          expect((result.error as { confirmation?: string }).confirmation).toBeUndefined()
          expect((result.error as { summary?: unknown }).summary).toBeUndefined()
        }
        expect(policy.calls, `${definition.name} ${action}`).toEqual(definition.actions.slice(0, definition.actions.indexOf(action) + 1))
        expect(spy.calls, `${definition.name} denying ${action}`).toEqual([])
      }
      policy.deny = null
      policy.calls.length = 0
      spy.calls.length = 0
      await session.execute(definition.name, input)
      expect(policy.calls.every(action => definition.actions.includes(action)), definition.name).toBe(true)
    }
  })

  it("reports only declared actions on the publish conflict path", async () => {
    const { repository, service } = await seedPublished()
    const editedX = deepFreeze({ ...profiles, preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 64 } } } })
    const open = await service.saveDraft({ context, actor: "ana", config: editedX, expectedDraftVersion: 2 })
    expect(open.ok).toBe(true)
    const base = repository
    let conflict = false
    const repo: DesignRepository = {
      ...base,
      commitPublication: async () => {
        if (conflict) return { ok: false, conflict: { head: 2, draftVersion: 3 } }
        return base.commitPublication(context, {
          expectedHead: 1, expectedDraftVersion: 3,
          revision: { number: 2, previous: 1, config: editedX, publishedAt: "2026-12-21T12:00:00.000Z", actor: "ana", restoredFrom: null },
          event: { type: "DesignRevisionPublished", ...context, revision: 2, previous: 1, restoredFrom: null, publishedAt: "2026-12-21T12:00:00.000Z" },
        })
      },
    }
    const policy = mutablePolicy()
    const { session } = await makeEditor({ repository: repo, policy, tools: { sensitive: { publish: true } } })
    // The challenge was issued before the conflict appears at commit time.
    const challenge = await session.execute("design.publish", {})
    if (challenge.ok) throw new Error("expected challenge")
    const token = (challenge.error as { confirmation: string }).confirmation
    conflict = true
    const callsBefore = policy.calls.length
    const result = await session.execute("design.publish", {}, { confirmation: token })
    expect(result).toMatchObject({ ok: false, error: { code: "publication.conflict", reason: { head: 2, draftVersion: 3 } } })
    const called = policy.calls.slice(callsBefore)
    expect(called).toContain("revision.read")
    const declared = DESIGN_COMMANDS.find(definition => definition.name === "design.publish")!.actions
    expect(called.every(action => declared.includes(action))).toBe(true)
    expect(session.state()).toMatchObject({ origin: "draft", head: 1, draft: { draftVersion: 3, open: true } })
  })
})

describe("C11: tool catalog variants and annotations", () => {
  it("derives per-variant availability, configured/available and dependsOnPlan", async () => {
    const defaultSession = (await makeEditor({ repository: await seedDraft() })).session
    const defaultCatalog = defaultSession.toolCatalog()
    expect(defaultCatalog.entries).toHaveLength(18)
    expect(defaultCatalog.has("design_publish")).toBe(true)
    expect(defaultCatalog.has("not_a_tool" as never)).toBe(false)
    const entry = (session: EditorSession, name: string) => session.toolCatalog().entries.find(item => item.name === name)!
    const variant = (session: EditorSession, name: string, id: string) => entry(session, name).variants.find(item => item.id === id)!
    expect(variant(defaultSession, "design_apply_preset", "merge")).toEqual({ id: "merge", sensitive: false, configured: true, dependsOnPlan: false, available: true })
    expect(variant(defaultSession, "design_apply_preset", "replace")).toEqual({ id: "replace", sensitive: true, configured: false, dependsOnPlan: false, available: false })
    expect(variant(defaultSession, "design_restore", "keep")).toEqual({ id: "keep", sensitive: false, configured: true, dependsOnPlan: false, available: true })
    expect(variant(defaultSession, "design_restore", "replace")).toEqual({ id: "replace", sensitive: true, configured: false, dependsOnPlan: false, available: false })
    expect(variant(defaultSession, "design_migrate", "lossless")).toEqual({ id: "lossless", sensitive: false, configured: true, dependsOnPlan: false, available: true })
    expect(variant(defaultSession, "design_migrate", "withLosses")).toEqual({ id: "withLosses", sensitive: true, configured: false, dependsOnPlan: true, available: false })
    expect(variant(defaultSession, "design_publish", "publish")).toEqual({ id: "publish", sensitive: true, configured: false, dependsOnPlan: false, available: false })
    expect(entry(defaultSession, "design_publish").annotations).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: false })
    expect(entry(defaultSession, "design_state").annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true })
    expect(entry(defaultSession, "design_apply_preset").annotations).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: false })
    expect(entry(defaultSession, "design_save").annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: false })

    const configured = (await makeEditor({
      repository: await seedDraft(),
      tools: {
        enabled: ["design_options", "design_apply_preset", "design_migrate", "design_publish"],
        sensitive: { migrationLosses: true, presetReplace: true, publish: true },
      },
    })).session
    expect(variant(configured, "design_state", "standard")).toEqual({ id: "standard", sensitive: false, configured: false, dependsOnPlan: false, available: false })
    const optionsEntry = configured.toolCatalog().entries.find(item => item.name === "design_options")!
    expect(optionsEntry.variants[0]).toEqual({ id: "standard", sensitive: false, configured: true, dependsOnPlan: false, available: true })
    expect(variant(configured, "design_apply_preset", "replace")).toEqual({ id: "replace", sensitive: true, configured: true, dependsOnPlan: false, available: true })
    expect(variant(configured, "design_apply_preset", "merge").configured).toBe(true)
    expect(variant(configured, "design_migrate", "withLosses")).toEqual({ id: "withLosses", sensitive: true, configured: true, dependsOnPlan: true, available: false })
    expect(variant(configured, "design_publish", "publish")).toEqual({ id: "publish", sensitive: true, configured: true, dependsOnPlan: false, available: true })
    expect(variant(defaultSession, "design_options", "standard").configured).toBe(true)
  })
})


describe("C10: reconsultation, denial effects and other-session tokens", () => {
  it("reconsults the policy before the port and leaves state unchanged without notifications on denial", async () => {
    const spy = spyRepository(await seedDraft())
    let calls = 0
    let denyOn = 0
    const policy: PublicationPolicy = {
      authorize: async () => {
        calls++
        return { allowed: calls !== denyOn }
      },
    }
    const { session } = await makeEditor({ repository: spy.repository, policy })
    const before = session.state()
    const events: unknown[] = []
    session.subscribe(snapshot => events.push(snapshot))
    spy.calls.length = 0
    calls = 0
    denyOn = 4
    const result = await session.execute("design.save", {})
    expect(result).toMatchObject({ ok: false, error: { code: "publication.unauthorized", reason: { action: "draft.read" } } })
    expect(spy.calls).toEqual([])
    expect(session.state()).toBe(before)
    expect(events).toEqual([])

    calls = 0
    denyOn = 1
    const local = await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    expect(local).toMatchObject({ ok: false, error: { code: "publication.unauthorized", reason: { action: "draft.read" } } })
    expect(session.state()).toBe(before)
    expect(events).toEqual([])
    calls = 0
    denyOn = 2
    const localSecond = await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    expect(localSecond).toMatchObject({ ok: false, error: { code: "publication.unauthorized", reason: { action: "published.read" } } })
    expect(session.state()).toBe(before)
    expect(events).toEqual([])
    denyOn = 0
    calls = 0
    const stateResult = await session.execute("design.state", {})
    expect(stateResult).toMatchObject({ ok: true, value: before })
  })

  it("keeps state snapshots unchanged and does not notify subscribers on denied local and read commands", async () => {
    for (const command of ["design.options", "design.state", "design.setIdentity", "design.setPattern", "design.setControl", "design.setSection", "design.reset", "design.undo", "design.redo"] as const) {
      const policy = mutablePolicy()
      const { session } = await makeEditor({ repository: await seedDraft(), policy })
      // Build some history so undo/redo would otherwise act.
      policy.deny = null
      await session.execute("design.setControl", { control: "readingWidth", value: 70 })
      // The session starts clean after loading; edit then undo keeps redo available.
      await session.execute("design.undo", {})
      const stateBefore = session.state()
      const events: unknown[] = []
      session.subscribe(snapshot => events.push(snapshot))
      for (const action of ["draft.read", "published.read"] as const) {
        policy.deny = action
        const result = await session.execute(command, EXAMPLES[command])
        expect(result, `${command} ${action}`).toMatchObject({
          ok: false, error: { code: "publication.unauthorized", reason: { action } },
        })
        expect(session.state(), `${command} ${action}`).toBe(stateBefore)
        expect(events, `${command} ${action}`).toEqual([])
      }
      policy.deny = null
    }
  })

  it("rejects a token issued by another session without effects", async () => {
    const repository = await seedDraft()
    const first = await makeEditor({ repository, tools: { sensitive: { publish: true } }, sessionId: "tab-a" })
    const second = await makeEditor({ repository, tools: { sensitive: { publish: true } }, sessionId: "tab-b" })
    const challenge = await first.session.execute("design.publish", {})
    const token = (challenge.ok ? "" : (challenge.error as { confirmation: string }).confirmation)
    const result = await second.session.execute("design.publish", {}, { confirmation: token })
    expect(result).toMatchObject({ ok: false, error: { code: "editor.confirmation-stale" } })
    expect(second.session.state().head).toBeNull()
    expect((await repository.head(context))).toBeNull()
  })
})

describe("final policy round", () => {
  it("asks all declared actions simultaneously before returning an answer", async () => {
    let simultaneous = false
    let calls = 0
    const started: PublicationAction[] = []
    const pending: ((decision: { allowed: boolean }) => void)[] = []
    const policy: PublicationPolicy = {
      authorize: async ({ action }) => {
        if (!simultaneous) return { allowed: true }
        calls++
        if (calls <= 2) return { allowed: true }
        started.push(action)
        return await new Promise<{ allowed: boolean }>(resolve => { pending.push(resolve) })
      },
    }
    const { session } = await makeEditor({ repository: await seedDraft(), policy })
    simultaneous = true
    let settled = false
    const resultPromise = session.execute("design.options", {}).then(result => { settled = true; return result })
    for (let tick = 0; tick < 20 && !settled && started.length < 2; tick++) await Promise.resolve()
    const startedBeforeDecision = [...started]
    for (const resolve of pending) resolve({ allowed: true })
    expect(await resultPromise).toMatchObject({ ok: true })
    expect(startedBeforeDecision).toEqual(["draft.read", "published.read"])
  })
})
