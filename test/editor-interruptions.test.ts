import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { referenceManifest } from "../src/core/index.ts"
import type { DesignConfig, DesignManifest, MigrationRegistry } from "../src/core/index.ts"
import { createEditorSession, DESIGN_COMMANDS } from "../src/editor/index.ts"
import type { ConfirmationStore, EditorCommand, EditorSession, EditorSessionPorts } from "../src/editor/index.ts"
import { createDesignPublication, createInMemoryDesignRepository } from "../src/publication/index.ts"
import type { DesignPublication, DesignRepository, PublicationAction } from "../src/publication/index.ts"
import { capabilities, context, deepFreeze, identity, profiles } from "./fixtures.ts"
import { allowPolicy, fakeClock } from "./editor-helpers.ts"

/**
 * Runs every operation once to record each call it makes to the host (policy, publication port,
 * confirmation store, persistUser, clock) and to WebCrypto, then runs it again interrupting at the
 * start and at the end of every one of those calls. Whatever the moment, the answer, the state,
 * the stored data and the notifications have to tell the same story.
 */

type Phase = "start" | "end"
interface Call {
  readonly name: string
  readonly kind: "policy" | "read" | "write" | "store" | "persist" | "clock" | "crypto"
  allowed?: boolean
  /** The session was already closed when the call started. */
  readonly closed: boolean
}

interface World {
  readonly session: EditorSession
  readonly repository: DesignRepository
  readonly calls: Call[]
  readonly heard: unknown[]
  readonly telemetry: { readonly command: string; readonly outcome: string }[]
  readonly host: { readonly manifest: DesignManifest; readonly presets: { presets: { controls: Record<string, unknown> }[] }; readonly migrations: { patterns: { steps: unknown[] }[] } }
  denied: PublicationAction | null
  closed: boolean
  interrupt: ((index: number, phase: Phase) => void) | null
}

let activeWorld: World | null = null
const subtle = Object.getPrototypeOf(globalThis.crypto.subtle) as Record<string, (...args: unknown[]) => Promise<unknown>>
const CRYPTO = ["digest", "sign", "verify", "importKey"] as const
const originals = new Map<string, (...args: unknown[]) => Promise<unknown>>()

function record(world: World, call: Omit<Call, "closed">): { readonly call: Call; readonly index: number } {
  const entry: Call = { ...call, closed: world.closed }
  const index = world.calls.push(entry) - 1
  world.interrupt?.(index, "start")
  return { call: entry, index }
}

async function observed<T>(world: World, call: Omit<Call, "closed">, run: () => Promise<T>): Promise<T> {
  const { index } = record(world, call)
  try {
    return await run()
  } finally {
    world.interrupt?.(index, "end")
  }
}

beforeAll(() => {
  for (const name of CRYPTO) {
    const original = subtle[name]!
    originals.set(name, original)
    subtle[name] = function (...args) {
      const world = activeWorld
      return world ? observed(world, { name: `crypto.${name}`, kind: "crypto" }, () => original.apply(this, args)) : original.apply(this, args)
    }
  }
})
afterAll(() => { for (const [name, original] of originals) subtle[name] = original })

const manifestNext = (): DesignManifest => ({
  patterns: structuredClone(referenceManifest.patterns).map(pattern => pattern.id === "editorial" ? { ...pattern, version: "1.1.0" } : pattern),
})
const config = (readingWidth: number): DesignConfig => deepFreeze({
  ...profiles, preferences: { ...profiles.preferences, editorial: { controls: { readingWidth } } },
})
/** Stored at first: revision 1 (72), then an open draft (64) at version 3. The rival tab always writes 50. */
const RIVAL = 50

async function seed(closedDraft: boolean): Promise<DesignRepository> {
  const repository = createInMemoryDesignRepository()
  const save = (stored: DesignConfig, base: number | null, draftVersion: number | null) =>
    repository.saveDraft(context, { config: stored, base, state: "open", origin: "edit", restoredFrom: null }, { draftVersion })
  const publish = (stored: DesignConfig, number: number, expectedDraftVersion: number) => {
    const published = { previous: number === 1 ? null : number - 1, publishedAt: "2026-12-21T12:00:00.000Z", restoredFrom: null }
    return repository.commitPublication(context, {
      expectedHead: published.previous, expectedDraftVersion, revision: { number, config: stored, actor: "ana", ...published },
      event: { type: "DesignRevisionPublished", ...context, revision: number, ...published },
    })
  }
  await save(profiles, null, null)
  await publish(profiles, 1, 1)
  await save(config(64), 1, 2)
  if (closedDraft) await publish(config(64), 2, 3)
  return repository
}

interface Scenario {
  readonly name: string
  readonly actions: readonly PublicationAction[]
  readonly run: (session: EditorSession, confirmation?: string) => Promise<unknown>
  readonly confirmed?: true
  readonly manifest?: () => DesignManifest
  readonly migrations?: MigrationRegistry
  /** The operation starts from a closed draft instead of the open one. */
  readonly closedDraft?: true
  readonly clean?: true
}

const actionsOf = (command: EditorCommand) => DESIGN_COMMANDS.find(definition => definition.name === command)!.actions
const command = (name: EditorCommand, input: unknown, options: Partial<Scenario> & { readonly label?: string; readonly discard?: true } = {}): Scenario => {
  const { label, discard, ...rest } = options
  return {
    name: label ? `${name} ${label}` : name,
    actions: actionsOf(name),
    run: (session, confirmation) => session.execute(name, input, { ...(discard ? { discard } : {}), ...(confirmation === undefined ? {} : { confirmation }) }),
    ...rest,
  }
}

const LOSSLESS: MigrationRegistry = { patterns: [{ pattern: "editorial", from: "1.0.0", to: "1.1.0", steps: [{ op: "mapControlValue", control: "readingWidth", from: 64, to: 80 }] }] }
const LOSSY: MigrationRegistry = { patterns: [{ pattern: "editorial", from: "1.0.0", to: "1.1.0", steps: [{ op: "dropControl", control: "readingWidth" }] }] }
const preset = (mode: "merge" | "replace") => ({ preset: { id: "focus", version: "1.0.0" }, mode })

const SCENARIOS: readonly Scenario[] = [
  command("design.options", {}),
  command("design.state", {}),
  command("design.compare", { from: 1, to: "draft" }),
  command("design.revisions", { limit: 5 }),
  command("design.revision", { number: 1 }),
  command("design.setIdentity", { identity: { ...identity, radius: 8 } }),
  command("design.setPattern", { pattern: "product", version: "1.0.0" }),
  command("design.setControl", { control: "readingWidth", value: 66 }),
  command("design.setSection", { section: "notes", variant: "list" }),
  command("design.reset", {}),
  command("design.undo", {}),
  command("design.redo", {}),
  command("design.reload", {}, { discard: true }),
  command("design.save", {}),
  command("design.applyPreset", preset("merge"), { label: "merge", discard: true }),
  command("design.applyPreset", preset("replace"), { label: "replace, challenge", discard: true }),
  command("design.applyPreset", preset("replace"), { label: "replace, confirmed", discard: true, confirmed: true }),
  command("design.publish", {}, { label: "challenge", clean: true }),
  command("design.publish", {}, { label: "confirmed", clean: true, confirmed: true }),
  command("design.restore", { revision: 1 }, { label: "keep", closedDraft: true, discard: true }),
  command("design.restore", { revision: 1, replace: true }, { label: "replace, challenge", discard: true }),
  command("design.restore", { revision: 1, replace: true }, { label: "replace, confirmed", discard: true, confirmed: true }),
  command("design.migrate", {}, { label: "lossless", clean: true, manifest: manifestNext, migrations: LOSSLESS }),
  command("design.migrate", {}, { label: "withLosses, challenge", clean: true, manifest: manifestNext, migrations: LOSSY }),
  command("design.migrate", {}, { label: "withLosses, confirmed", clean: true, manifest: manifestNext, migrations: LOSSY, confirmed: true }),
  { name: "updatePreferences", actions: [], run: session => session.updatePreferences({ theme: "dark", historyDepth: 1 }) },
  { name: "updateSystemReducedMotion", actions: [], run: session => session.updateSystemReducedMotion(true) },
  { name: "updateInheritedTheme", actions: [], run: session => session.updateInheritedTheme("dark") },
  { name: "requestLeave challenge", actions: [], run: session => session.requestLeave({ intent: "navigate" }) },
  { name: "requestLeave confirmed", actions: [], confirmed: true, run: (session, confirmation) => session.requestLeave({ intent: "navigate", ...(confirmation === undefined ? {} : { decision: { confirmation } }) }) },
  { name: "dispose challenge", actions: [], run: session => session.dispose() },
  { name: "dispose confirmed", actions: [], confirmed: true, run: (session, confirmation) => session.dispose(confirmation === undefined ? {} : { confirmation }) },
]

const READS = ["published", "draft", "revision", "revisions", "compare"] as const
const WRITES = ["saveDraft", "applyPreset", "publish", "restore"] as const

async function start(scenario: Scenario, mode: "session" | "hmac"): Promise<{ readonly world: World; readonly confirmation?: string }> {
  const repository = await seed(scenario.closedDraft === true)
  const manifest = scenario.manifest?.() ?? structuredClone(referenceManifest) as DesignManifest
  const presets = { presets: [{ id: "focus", version: "1.0.0", pattern: "editorial", patternVersion: "1.0.0", activate: true, controls: { readingWidth: 60 } }] }
  const migrations = structuredClone(scenario.migrations ?? { patterns: [] })
  const service = createDesignPublication({ repository, policy: allowPolicy(), clock: fakeClock(), events: { deliver: async () => {} }, manifest, presets })
  const consumed = new Set<string>()
  let world!: World
  const port = { ...service } as unknown as Record<string, (request: unknown) => Promise<unknown>>
  for (const [names, kind] of [[READS, "read"], [WRITES, "write"]] as const) {
    for (const name of names) {
      const method = port[name]!
      port[name] = request => observed(world, { name: `publication.${name}`, kind }, () => method(request))
    }
  }
  const store: ConfirmationStore = {
    consume: key => observed(world, { name: "store.consume", kind: "store" }, async () => {
      if (consumed.has(key)) return false
      consumed.add(key)
      return true
    }),
  }
  const clock = fakeClock()
  const ports: EditorSessionPorts = {
    publication: port as unknown as DesignPublication,
    policy: {
      authorize: async ({ action }) => {
        const { call, index } = record(world, { name: `policy.${action}`, kind: "policy" })
        call.allowed = action !== world.denied
        await Promise.resolve()
        world.interrupt?.(index, "end")
        return { allowed: call.allowed }
      },
    },
    clock: {
      now: () => {
        record(world, { name: "clock.now", kind: "clock" })
        return clock.now()
      },
    },
    context, actor: "ana", sessionId: "tab-1", capabilities, manifest, presets, migrations,
    tools: { sensitive: { publish: true, restoreReplace: true, presetReplace: true, migrationLosses: true } },
    confirmation: mode === "session" ? { mode } : { mode, secret: `hex:${Array.from({ length: 32 }, (_, index) => index.toString(16).padStart(2, "0")).join("")}`, store },
    preferences: {
      host: { theme: "inherit" },
      persistUser: () => observed(world, { name: "persistUser", kind: "persist" }, async () => {}),
    },
    telemetry: event => { world.telemetry.push(event) },
  }
  const partial: Omit<World, "session"> = {
    repository, calls: [], heard: [], telemetry: [], denied: null, closed: false, interrupt: null,
    host: { manifest, presets, migrations: migrations as unknown as World["host"]["migrations"] },
  }
  world = partial as World
  const session = await createEditorSession(ports)
  ;(world as { session: EditorSession }).session = session
  if (!scenario.clean) {
    // Unsaved work with both undo and redo available.
    await session.execute("design.setControl", { control: "readingWidth", value: 70 })
    await session.execute("design.setControl", { control: "readingWidth", value: 71 })
    await session.execute("design.undo", {})
  }
  let confirmation: string | undefined
  if (scenario.confirmed) {
    const challenge = await scenario.run(session) as { readonly confirmation?: string; readonly error?: { readonly confirmation?: string } }
    confirmation = challenge.confirmation ?? challenge.error?.confirmation
    if (confirmation === undefined) throw new Error(`${scenario.name}: expected a challenge, got ${JSON.stringify(challenge)}`)
  }
  session.subscribe(snapshot => { world.heard.push(snapshot); if (world.closed) throw new Error("notified after closing") })
  world.calls.length = 0
  world.telemetry.length = 0
  return confirmation === undefined ? { world } : { world, confirmation }
}

interface Finished {
  readonly world: World
  readonly result: { readonly ok?: boolean; readonly status?: string; readonly value?: unknown; readonly confirmation?: string; readonly reason?: { readonly writeDelivered: boolean }; readonly error?: { readonly code: string; readonly reason?: Record<string, unknown>; readonly confirmation?: string } }
  readonly before: { readonly state: ReturnType<EditorSession["state"]>; readonly preferences: ReturnType<EditorSession["preferences"]>; readonly stored: unknown }
  readonly stored: { readonly draft: Awaited<ReturnType<DesignRepository["draft"]>>; readonly head: Awaited<ReturnType<DesignRepository["head"]>> }
}

const storedIn = async (repository: DesignRepository) => ({ draft: await repository.draft(context), head: await repository.head(context) })

async function perform(scenario: Scenario, mode: "session" | "hmac", interrupt?: (world: World, index: number, phase: Phase) => void): Promise<Finished> {
  const { world, confirmation } = await start(scenario, mode)
  const before = { state: world.session.state(), preferences: world.session.preferences(), stored: await storedIn(world.repository) }
  world.interrupt = interrupt ? (index, phase) => interrupt(world, index, phase) : null
  activeWorld = world
  try {
    const result = await scenario.run(world.session, confirmation) as Finished["result"]
    // Let anything still in flight run to its end before looking at the outcome.
    await new Promise(resolve => setTimeout(resolve, 0))
    await new Promise(resolve => setTimeout(resolve, 0))
    world.interrupt = null
    return { world, result, before, stored: await storedIn(world.repository) }
  } finally {
    activeWorld = null
  }
}

const code = (finished: Finished): string => finished.result.status ?? (finished.result.ok ? "ok" : finished.result.error!.code)
const isExpired = (finished: Finished) => code(finished) === "editor.session-expired" || code(finished) === "expired"
const isChallenge = (finished: Finished) => code(finished) === "editor.confirmation-required" || code(finished) === "confirmation-required"

/** The answer, the snapshots and the notifications agree, whatever interrupted the operation. */
function expectCoherent(finished: Finished, label: string): void {
  const { world, result, before } = finished
  const changed = world.session.state() !== before.state || world.session.preferences() !== before.preferences
  if (result.ok === true) {
    if (result.value !== null && typeof result.value === "object" && "localRevision" in result.value) expect(result.value, label).toBe(world.session.state())
  } else if (result.ok === false) {
    expect(changed, `${label}: refused but changed`).toBe(false)
    expect(world.heard, `${label}: refused but notified`).toEqual([])
  }
  if (!changed) expect(world.heard, `${label}: notified without a change`).toEqual([])
  else if (!world.closed) expect(world.heard, `${label}: changed without one notification`).toEqual([{ state: world.session.state(), preferences: world.session.preferences() }])
}

/** Before a write, a consumed proof, or an answer, every declared action was asked again after the last other call. */
function expectAuthorized(finished: Finished, scenario: Scenario, label: string): void {
  if (scenario.actions.length === 0) return
  const { calls } = finished.world
  const asked = calls.filter(call => call.kind !== "clock")
  const check = (end: number, what: string) => {
    const round = asked.slice(Math.max(0, end - scenario.actions.length), end)
    expect(round.map(call => call.name).sort(), `${label}: ${what}`).toEqual(scenario.actions.map(action => `policy.${action}`).sort())
    expect(round.every(call => call.allowed), `${label}: ${what} was denied`).toBe(true)
  }
  asked.forEach((call, index) => { if (call.kind === "write" || call.kind === "store") check(index, call.name) })
  const wrote = asked.some(call => call.kind === "write")
  if (!wrote && (finished.result.ok === true || isChallenge(finished))) check(asked.length, "answer")
}

const LONG = 120_000

for (const mode of ["session", "hmac"] as const) {
  describe(`${mode} tokens: every operation, interrupted at every call it makes`, () => {
    // Operations without a token do the same in both modes.
    for (const scenario of SCENARIOS.filter(({ name }) => mode === "session" || /challenge|confirmed/.test(name))) {
      it(scenario.name, async () => {
        const plain = await perform(scenario, mode)
        const calls = plain.world.calls.map(call => ({ ...call }))
        expect(isExpired(plain), `${scenario.name}: ${JSON.stringify(plain.result)}`).toBe(false)
        expect(plain.result.ok === true || plain.result.status === "allowed" || isChallenge(plain), `${scenario.name}: ${JSON.stringify(plain.result)}`).toBe(true)
        expectCoherent(plain, "uninterrupted")
        expectAuthorized(plain, scenario, "uninterrupted")
        const points = calls.flatMap((call, index) => (call.kind === "clock" ? ["start"] as const : ["start", "end"] as const).map(phase => ({ index, phase, name: call.name })))
        if (scenario.actions.length > 0) expect(points.length).toBeGreaterThan(0)

        for (const { index, phase, name } of points) {
          const at = `${name}#${index} ${phase}`

          // 1. The host closes the session.
          {
            let answeredBefore = false
            const finished = await perform(scenario, mode, (world, current, moment) => {
              if (current !== index || moment !== phase || world.closed) return
              answeredBefore = world.telemetry.length > 0
              world.session.dispose({ forced: true, reason: "logout" })
              world.closed = true
            })
            const { world, result } = finished
            const label = `dispose at ${at}`
            expectCoherent(finished, label)
            // WebCrypto is local computation; the clock is also read for the telemetry of the dispose itself.
            const late = world.calls.filter(call => call.closed && call.kind !== "clock" && call.kind !== "crypto").map(call => call.name)
            expect(late, `${label}: calls after closing`).toEqual([])
            if (isExpired(finished)) {
              const delivered = world.calls.some(call => call.kind === "write" || call.kind === "persist")
              expect(result.reason?.writeDelivered ?? result.error?.reason?.writeDelivered, `${label}: writeDelivered`).toBe(delivered)
              expect(world.session.state(), label).toBe(finished.before.state)
              expect(world.session.preferences(), label).toBe(finished.before.preferences)
              if (!delivered) expect(finished.stored, `${label}: written without delivery`).toEqual(finished.before.stored)
              expect(world.telemetry.filter(event => event.outcome === "ok" || event.outcome === "allowed"), label).toEqual([])
            } else {
              // Only the clock read for telemetry comes after the answer.
              expect(name, `${label}: answered ${code(finished)}`).toBe("clock.now")
              expect(code(finished), `${label} ${answeredBefore}`).toBe(code(plain))
            }
          }

          // 2. A permission is revoked.
          for (const action of scenario.actions) {
            const finished = await perform(scenario, mode, (world, current, moment) => {
              if (current === index && moment === phase) world.denied = action
            })
            const label = `revoke ${action} at ${at}`
            expectCoherent(finished, label)
            expectAuthorized(finished, scenario, label)
            if (code(finished) === "publication.unauthorized") {
              expect(finished.result.error, label).toEqual({ code: "publication.unauthorized", reason: { action } })
              expect(finished.stored, `${label}: refused but written`).toEqual(finished.before.stored)
            } else {
              expect(code(finished), label).toBe(code(plain))
            }
          }

          // 3. Another tab saves over the same draft.
          {
            let rivalWrote = false
            const finished = await perform(scenario, mode, (world, current, moment) => {
              if (current !== index || moment !== phase || rivalWrote) return
              rivalWrote = true
              // The rival read the draft before this operation; the in-memory adapter checks and writes before its first await.
              void world.repository.saveDraft(context, { config: config(RIVAL), base: 1, state: "open", origin: "edit", restoredFrom: null }, { draftVersion: scenario.closedDraft ? 4 : 3 })
            })
            const label = `rival save at ${at}`
            expectCoherent(finished, label)
            const { draft } = finished.stored
            const { session, calls: made } = finished.world
            const rivalStored = draft?.config.preferences.editorial?.controls?.readingWidth === RIVAL
            const wrote = made.some(call => call.kind === "write")
            if (wrote && finished.result.ok === true) {
              // Accepted: the session holds what its own write stored, and the rival save lost its race.
              expect(rivalStored, `${label}: accepted over the rival draft`).toBe(false)
              expect(session.state().draft?.draftVersion, label).toBe(draft?.draftVersion)
              expect(session.state().config, label).toEqual(plain.world.session.state().config)
            } else {
              const saved = draft?.draftVersion !== (finished.before.stored as Finished["stored"]).draft?.draftVersion
              if (saved) expect(rivalStored, `${label}: the rival draft was lost`).toBe(true)
              if (finished.result.ok === false && !isChallenge(finished)) expect(["draft.conflict", "publication.conflict", "draft.exists"], label).toContain(code(finished))
            }
          }

          // 4. The host changes its own manifest, presets and migrations objects.
          {
            const finished = await perform(scenario, mode, (world, current, moment) => {
              if (current !== index || moment !== phase) return
              world.host.presets.presets[0]!.controls.readingWidth = 55
              for (const migration of world.host.migrations.patterns) migration.steps = []
              ;(world.host.manifest.patterns[0]!.controls as Record<string, unknown>).late = { kind: "choice", values: ["a"], default: "a" }
            })
            const label = `host change at ${at}`
            expectCoherent(finished, label)
            expect(code(finished), label).toBe(code(plain))
            expect(finished.world.session.state().config, label).toEqual(plain.world.session.state().config)
            expect(finished.stored.draft?.config, `${label}: stored`).toEqual(plain.stored.draft?.config)
            expect(finished.stored.head?.config, `${label}: published`).toEqual(plain.stored.head?.config)
          }
        }
      }, LONG)
    }
  })
}

it("covers every canonical command and both variants of the sensitive ones", () => {
  const names = new Set(SCENARIOS.map(scenario => scenario.name.split(" ")[0]))
  for (const definition of DESIGN_COMMANDS) expect(names, definition.name).toContain(definition.name)
})
