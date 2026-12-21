import { describe, expect, it } from "vitest"
import type { DesignConfig, DesignContext, HostCapabilities, PresetRegistry } from "../src/core/index.ts"
import { diffDesign, referenceManifest } from "../src/core/index.ts"
import type {
  DesignEventSink,
  DesignPublication,
  DesignRepository,
  PublicationAction,
  PublicationPolicy,
} from "../src/publication/index.ts"
import { createDesignPublication, createInMemoryDesignRepository } from "../src/publication/index.ts"
import { capabilities, context, deepFreeze, profiles } from "./fixtures.ts"
import { allow, barrier, clock, collect, editedX } from "./publication-helpers.ts"

function setup(overrides: { repository?: DesignRepository; policy?: PublicationPolicy; events?: DesignEventSink; presets?: PresetRegistry } = {}) {
  const repository = overrides.repository ?? createInMemoryDesignRepository()
  const events = collect()
  const service = createDesignPublication({
    repository,
    policy: overrides.policy ?? allow,
    clock,
    events: overrides.events ?? events,
    manifest: referenceManifest,
    ...(overrides.presets ? { presets: overrides.presets } : {}),
  })
  return { repository, service, events }
}

async function publishFirst(service: DesignPublication, config: DesignConfig = profiles, at: DesignContext = context) {
  const saved = await service.saveDraft({ context: at, actor: "ana", config, expectedDraftVersion: null })
  if (!saved.ok) throw new Error(JSON.stringify(saved.error))
  const published = await service.publish({ context: at, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: saved.value.draftVersion })
  if (!published.ok) throw new Error(JSON.stringify(published.error))
  return published.value.revision
}

function isDeepFrozen(value: unknown): boolean {
  if (value === null || typeof value !== "object") return true
  return Object.isFrozen(value) && Object.values(value).every(isDeepFrozen)
}

describe("C2: immutability and sequence", () => {
  it("returns frozen revisions that later input mutations cannot change", async () => {
    const { service } = setup()
    const mutable = structuredClone(editedX) as unknown as { preferences: { editorial: { controls: { readingWidth: number } } } }
    const saved = await service.saveDraft({ context, actor: "ana", config: mutable, expectedDraftVersion: null })
    mutable.preferences.editorial.controls.readingWidth = 80
    const published = await service.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: saved.ok ? saved.value.draftVersion : 0 })
    if (!published.ok) throw new Error(JSON.stringify(published.error))
    expect(isDeepFrozen(published.value.revision)).toBe(true)
    expect(published.value.revision.config).toEqual(editedX)
    const read = await service.revision({ context, actor: "ana", number: 1 })
    expect(read.ok && isDeepFrozen(read.value) && read.value.config).toEqual(editedX)
  })

  it("numbers revisions without gaps and refuses to append an existing number", async () => {
    const { service, repository } = setup()
    await publishFirst(service)
    for (const [config, expectedHead, draftVersion] of [[editedX, 1, 2], [profiles, 2, 4]] as const) {
      const saved = await service.saveDraft({ context, actor: "ana", config, expectedDraftVersion: draftVersion })
      expect(saved.ok).toBe(true)
      expect((await service.publish({ context, actor: "ana", capabilities, expectedHead, expectedDraftVersion: draftVersion + 1 })).ok).toBe(true)
    }
    const listed = await service.revisions({ context, actor: "ana", limit: 10 })
    expect(listed.ok && listed.value.map(revision => [revision.number, revision.previous])).toEqual([[3, 2], [2, 1], [1, null]])
    const again = await repository.commitPublication(context, {
      expectedHead: 3,
      expectedDraftVersion: 6,
      revision: { number: 3, previous: 2, config: profiles, publishedAt: "2026-12-21T12:00:00.000Z", actor: "ana", restoredFrom: null },
      event: { type: "DesignRevisionPublished", ...context, revision: 3, previous: 2, restoredFrom: null, publishedAt: "2026-12-21T12:00:00.000Z" },
    })
    expect(again).toEqual({ ok: false, conflict: { head: 3, draftVersion: 6 } })
  })
})

describe("C3: full validation and current authorization", () => {
  it("never publishes a configuration that fails contrast or that the renderers cannot draw", async () => {
    const { service, events } = setup()
    const navy = { ...profiles, identity: { ...profiles.identity, brand: { l: 0.32, c: 0.1, h: 260 } } }
    await service.saveDraft({ context, actor: "ana", config: navy, expectedDraftVersion: null })
    const rejected = await service.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 })
    expect(rejected.ok || [rejected.error.code, rejected.error.errors?.every(error => error.code === "contrast.insufficient")])
      .toEqual(["publication.invalid", true])

    const product = deepFreeze({ ...profiles, activePattern: "product" })
    await service.saveDraft({ context, actor: "ana", config: product, expectedDraftVersion: 1 })
    const narrow: HostCapabilities = { ...capabilities, renderers: { ...capabilities.renderers, projects: ["list", "grid"] } }
    const unsupported = await service.publish({ context, actor: "ana", capabilities: narrow, expectedHead: null, expectedDraftVersion: 2 })
    expect(unsupported.ok || unsupported.error.errors?.map(error => error.code)).toEqual(["variant.unsupported"])
    expect((await service.published({ context, actor: "site" }))).toEqual({ ok: true, value: null })
    expect(events.delivered).toEqual([])
  })

  it("asks the policy with the action of each operation before reading any data", async () => {
    const asked: PublicationAction[] = []
    const reads: string[] = []
    const memory = createInMemoryDesignRepository()
    const spied: DesignRepository = Object.fromEntries(Object.entries(memory).map(([name, method]) =>
      [name, (...args: unknown[]) => { reads.push(name); return (method as (...a: unknown[]) => unknown)(...args) }])) as unknown as DesignRepository
    const deny: PublicationPolicy = { authorize: async ({ action }) => { asked.push(action); return { allowed: false } } }
    const { service } = setup({ repository: spied, policy: deny })
    const session = { context, actor: "eve" }
    const results = [
      await service.published(session),
      await service.revision({ ...session, number: 1 }),
      await service.revisions({ ...session, limit: 5 }),
      await service.draft(session),
      await service.saveDraft({ ...session, config: profiles, expectedDraftVersion: null }),
      await service.publish({ ...session, capabilities, expectedHead: null, expectedDraftVersion: 1 }),
      await service.restore({ ...session, revision: 1, expectedDraftVersion: null }),
      await service.compare({ ...session, from: "head", to: "draft" }),
    ]
    expect(asked).toEqual(["published.read", "revision.read", "revision.list", "draft.read", "draft.write", "publish", "restore", "compare"])
    expect(results.map(result => !result.ok && result.error.code)).toEqual(Array(8).fill("publication.unauthorized"))
    expect(reads).toEqual([])
  })

  it("blocks a publication when the permission is revoked after saving", async () => {
    let allowed = true
    const { service } = setup({ policy: { authorize: async () => ({ allowed }) } })
    await service.saveDraft({ context, actor: "ana", config: profiles, expectedDraftVersion: null })
    allowed = false
    const result = await service.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 })
    expect(result.ok || result.error.code).toBe("publication.unauthorized")
  })

  it("reports only the numbers of a conflict when the actor cannot read drafts or revisions", async () => {
    const writer: PublicationPolicy = { authorize: async ({ action }) => ({ allowed: action === "draft.write" || action === "publish" }) }
    const memory = createInMemoryDesignRepository()
    await publishFirst(setup({ repository: memory }).service)
    await setup({ repository: memory }).service.saveDraft({ context, actor: "ana", config: editedX, expectedDraftVersion: 2 })
    await setup({ repository: memory }).service.publish({ context, actor: "ana", capabilities, expectedHead: 1, expectedDraftVersion: 3 })
    const { service } = setup({ repository: memory, policy: writer })
    expect(await service.saveDraft({ context, actor: "bob", config: profiles, expectedDraftVersion: 2 }))
      .toEqual({ ok: false, error: { code: "draft.conflict", reason: { draftVersion: 4 } } })
    expect(await service.publish({ context, actor: "bob", capabilities, expectedHead: 1, expectedDraftVersion: 2 }))
      .toEqual({ ok: false, error: { code: "publication.conflict", reason: { head: 2, draftVersion: 4 } } })
  })

  it("rejects an unchanged publication and a closed draft", async () => {
    const { service } = setup()
    await publishFirst(service)
    expect(await service.publish({ context, actor: "ana", capabilities, expectedHead: 1, expectedDraftVersion: 2 }))
      .toEqual({ ok: false, error: { code: "draft.not-found", reason: {} } })
    await service.saveDraft({ context, actor: "ana", config: profiles, expectedDraftVersion: 2 })
    expect(await service.publish({ context, actor: "ana", capabilities, expectedHead: 1, expectedDraftVersion: 3 }))
      .toEqual({ ok: false, error: { code: "publication.unchanged", reason: { head: 1 } } })
  })

  it("treats a configuration with reordered keys as unchanged", async () => {
    const { service } = setup()
    await publishFirst(service)
    const reordered = {
      ...profiles,
      patterns: { product: "1.0.0", editorial: "1.0.0" },
      preferences: { product: profiles.preferences.product, editorial: profiles.preferences.editorial },
    }
    expect(Object.keys(reordered.patterns)).not.toEqual(Object.keys(profiles.patterns))
    await service.saveDraft({ context, actor: "ana", config: reordered, expectedDraftVersion: 2 })
    expect(await service.publish({ context, actor: "ana", capabilities, expectedHead: 1, expectedDraftVersion: 3 }))
      .toEqual({ ok: false, error: { code: "publication.unchanged", reason: { head: 1 } } })
  })
})

describe("C4: concurrent drafts", () => {
  it("lets exactly one of two first writes win and keeps the version continuous", async () => {
    const memory = createInMemoryDesignRepository()
    const racing = setup({ repository: barrier(memory, "saveDraft", 2) }).service
    const results = await Promise.all([editedX, profiles].map(config =>
      racing.saveDraft({ context, actor: "ana", config, expectedDraftVersion: null })))
    expect(results.filter(result => result.ok)).toHaveLength(1)
    expect(results.find(result => !result.ok)).toMatchObject({ ok: false, error: { code: "draft.conflict", reason: { draftVersion: 1 } } })

    const { service } = setup({ repository: memory })
    const published = await service.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 })
    expect(published.ok).toBe(true)
    const restored = await service.restore({ context, actor: "ana", revision: 1, expectedDraftVersion: 2 })
    expect(restored.ok && restored.value.draftVersion).toBe(3)
    const again = setup({ repository: barrier(memory, "saveDraft", 2) }).service
    const twice = await Promise.all([3, 3].map(expectedDraftVersion =>
      again.saveDraft({ context, actor: "ana", config: editedX, expectedDraftVersion })))
    expect(twice.map(result => result.ok).sort()).toEqual([false, true])
  })
})

describe("C5: restore", () => {
  it("copies an old revision into the draft without touching revisions", async () => {
    const { service, events } = setup()
    await publishFirst(service)
    await service.saveDraft({ context, actor: "ana", config: editedX, expectedDraftVersion: 2 })
    await service.publish({ context, actor: "ana", capabilities, expectedHead: 1, expectedDraftVersion: 3 })
    const delivered = events.delivered.length

    expect(await service.restore({ context, actor: "ana", revision: 9, expectedDraftVersion: 4 }))
      .toEqual({ ok: false, error: { code: "revision.not-found", reason: { revision: 9 } } })
    const restored = await service.restore({ context, actor: "ana", revision: 1, expectedDraftVersion: 4 })
    expect(restored).toMatchObject({ ok: true, value: { config: profiles, base: 2, state: "open", origin: "restore", restoredFrom: 1, draftVersion: 5 } })
    expect(events.delivered).toHaveLength(delivered)
    expect((await service.published({ context, actor: "site" }))).toMatchObject({ ok: true, value: { number: 2, config: editedX } })

    // An open draft is replaced only with confirmation; a stale version is a conflict first.
    expect(await service.restore({ context, actor: "ana", revision: 2, expectedDraftVersion: 4 }))
      .toMatchObject({ ok: false, error: { code: "draft.conflict", reason: { draftVersion: 5 } } })
    expect(await service.restore({ context, actor: "ana", revision: 2, expectedDraftVersion: 5 }))
      .toEqual({ ok: false, error: { code: "draft.exists", reason: { draftVersion: 5 } } })

    const published = await service.publish({ context, actor: "ana", capabilities, expectedHead: 2, expectedDraftVersion: 5 })
    expect(published).toMatchObject({ ok: true, value: { revision: { number: 3, previous: 2, restoredFrom: 1, config: profiles } } })
    expect(events.delivered.at(-1)).toMatchObject({ revision: 3, previous: 2, restoredFrom: 1 })
  })

  it("F3 (spec 004): keeps restoredFrom through edits, presets and migrations and points it to the latest restore", async () => {
    const presets = { presets: [{ id: "calm-reading", version: "1.0.0", pattern: "editorial", patternVersion: "1.0.0", activate: true, controls: { readingWidth: 64 } }] }
    const { service, events } = setup({ presets })
    const session = { context, actor: "ana" }
    const rounder = (radius: number) => deepFreeze({ ...profiles, identity: { ...profiles.identity, radius } })
    await publishFirst(service)
    await service.saveDraft({ ...session, config: editedX, expectedDraftVersion: 2 })
    await service.publish({ ...session, capabilities, expectedHead: 1, expectedDraftVersion: 3 })

    const steps = [
      await service.restore({ ...session, revision: 1, expectedDraftVersion: 4 }),
      await service.saveDraft({ ...session, config: rounder(8), expectedDraftVersion: 5 }),
      await service.applyPreset({ ...session, capabilities, preset: { id: "calm-reading", version: "1.0.0" }, mode: "merge", expectedDraftVersion: 6 }),
      await service.saveDraft({ ...session, config: rounder(10), expectedDraftVersion: 7, origin: "migration" }),
      await service.restore({ ...session, revision: 2, expectedDraftVersion: 8, replace: true }),
      await service.saveDraft({ ...session, config: rounder(12), expectedDraftVersion: 9 }),
    ]
    expect(steps.map(step => step.ok && [step.value.origin, step.value.restoredFrom])).toEqual([
      ["restore", 1], ["edit", 1], ["preset", 1], ["migration", 1], ["restore", 2], ["edit", 2],
    ])
    const published = await service.publish({ ...session, capabilities, expectedHead: 2, expectedDraftVersion: 10 })
    expect(published).toMatchObject({ ok: true, value: { revision: { number: 3, restoredFrom: 2 } } })
    expect(events.delivered.at(-1)).toMatchObject({ revision: 3, restoredFrom: 2 })

    // The closed draft mirrors revision 3; the next edit starts a draft that was not restored.
    const next = await service.saveDraft({ ...session, config: rounder(14), expectedDraftVersion: 11 })
    expect(next.ok && next.value.restoredFrom).toBe(null)
    const fourth = await service.publish({ ...session, capabilities, expectedHead: 3, expectedDraftVersion: 12 })
    expect(fourth).toMatchObject({ ok: true, value: { revision: { number: 4, restoredFrom: null } } })
    expect(events.delivered.at(-1)).toMatchObject({ revision: 4, restoredFrom: null })
  })

  it("requires a migration to restore a revision of an older pattern version", async () => {
    const { service, repository } = setup()
    const old = { ...profiles, patterns: { ...profiles.patterns, product: "0.9.0" } }
    await repository.saveDraft(context, { config: old, base: null, state: "open", origin: "edit", restoredFrom: null }, { draftVersion: null })
    await repository.commitPublication(context, {
      expectedHead: null,
      expectedDraftVersion: 1,
      revision: { number: 1, previous: null, config: old, publishedAt: "2026-01-01T00:00:00.000Z", actor: "ana", restoredFrom: null },
      event: { type: "DesignRevisionPublished", ...context, revision: 1, previous: null, restoredFrom: null, publishedAt: "2026-01-01T00:00:00.000Z" },
    })
    const restored = await service.restore({ context, actor: "ana", revision: 1, expectedDraftVersion: 2 })
    expect(restored.ok || [restored.error.code, restored.error.errors]).toEqual(["migration.required", [
      { code: "migration.required", path: ["patterns", "product"], reason: { stored: "0.9.0", registered: "1.0.0" } },
    ]])
  })
})

describe("C6: comparison and version rule in the service", () => {
  it("compares the draft, the head and numbered revisions", async () => {
    const { service } = setup()
    await publishFirst(service)
    await service.saveDraft({ context, actor: "ana", config: editedX, expectedDraftVersion: 2 })
    const compared = await service.compare({ context, actor: "ana", from: "head", to: "draft" })
    expect(compared.ok && compared.value.map(change => change.path.join("."))).toEqual(["preferences.editorial.controls.readingWidth"])
    expect(await service.compare({ context, actor: "ana", from: 1, to: 7 }))
      .toEqual({ ok: false, error: { code: "revision.not-found", reason: { revision: 7 } } })
  })

  it("blocks older versions for migration and rejects newer ones as unsupported", async () => {
    const { service } = setup()
    const older = await service.saveDraft({ context, actor: "ana", config: { ...profiles, patterns: { ...profiles.patterns, editorial: "0.9.0" } }, expectedDraftVersion: null })
    expect(older.ok || older.error.code).toBe("migration.required")
    const newer = await service.saveDraft({ context, actor: "ana", config: { ...profiles, patterns: { ...profiles.patterns, editorial: "1.1.0" } }, expectedDraftVersion: null })
    expect(newer.ok || newer.error.code).toBe("schema.unsupported-version")
    const schema = await service.saveDraft({ context, actor: "ana", config: { ...profiles, schemaVersion: 2 }, expectedDraftVersion: null })
    expect(schema.ok || schema.error.code).toBe("schema.unsupported-version")
    const missing = await service.saveDraft({ context, actor: "ana", config: { ...profiles, patterns: { editorial: "1.0.0" } }, expectedDraftVersion: null })
    expect(missing.ok).toBe(true)
    const invalid = await service.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 })
    expect(invalid.ok || [invalid.error.code, invalid.error.errors?.map(error => error.code)])
      .toEqual(["publication.invalid", ["pattern.version-mismatch"]])
  })
})

/** Appends revisions written by another release straight through the port, as a shared database would. */
async function storeRevisions(repository: DesignRepository, configs: readonly DesignConfig[]) {
  let draftVersion: number | null = null
  for (const [index, config] of configs.entries()) {
    const saved = await repository.saveDraft(context, { config, base: index === 0 ? null : index, state: "open", origin: "edit", restoredFrom: null }, { draftVersion })
    if (!saved.ok) throw new Error("draft write failed")
    const number = index + 1
    const previous = index === 0 ? null : index
    const at = "2026-01-01T00:00:00.000Z"
    const committed = await repository.commitPublication(context, {
      expectedHead: previous,
      expectedDraftVersion: saved.value.draftVersion,
      revision: { number, previous, config, publishedAt: at, actor: "ana", restoredFrom: null },
      event: { type: "DesignRevisionPublished", ...context, revision: number, previous, restoredFrom: null, publishedAt: at },
    })
    if (!committed.ok) throw new Error("commit failed")
    draftVersion = saved.value.draftVersion + 1
  }
}

describe("F1 (spec 004): newer versions in compare", () => {
  const newer = (config: DesignConfig, radius: number): DesignConfig =>
    ({ ...config, identity: { ...config.identity, radius }, patterns: { ...config.patterns, editorial: "1.1.0" } })
  const unsupported = { code: "schema.unsupported-version", path: ["patterns", "editorial"], reason: { stored: "1.1.0", registered: "1.0.0" } }

  it("rejects snapshots whose pattern version is newer than the manifest, even when both sides agree", async () => {
    const { service, repository } = setup()
    await storeRevisions(repository, [newer(profiles, 4), newer(profiles, 8), profiles])
    expect(diffDesign(newer(profiles, 4), newer(profiles, 8)).ok).toBe(true)
    expect(await service.compare({ context, actor: "ana", from: 1, to: 2 })).toEqual({
      ok: false,
      error: {
        code: "schema.unsupported-version",
        reason: {},
        errors: [{ ...unsupported, reason: { ...unsupported.reason, side: "from" } }, { ...unsupported, reason: { ...unsupported.reason, side: "to" } }],
      },
    })
    expect(await service.compare({ context, actor: "ana", from: 3, to: 2 })).toEqual({
      ok: false,
      error: { code: "schema.unsupported-version", reason: {}, errors: [{ ...unsupported, reason: { ...unsupported.reason, side: "to" } }] },
    })
  })

  it("still compares two snapshots of the same older version", async () => {
    const { service, repository } = setup()
    const older = (radius: number): DesignConfig =>
      ({ ...profiles, identity: { ...profiles.identity, radius }, patterns: { ...profiles.patterns, editorial: "0.9.0" } })
    await storeRevisions(repository, [older(4), older(8)])
    const compared = await service.compare({ context, actor: "ana", from: 1, to: 2 })
    expect(compared.ok && compared.value.map(change => change.path.join("."))).toEqual(["identity.radius"])
  })
})

describe("F2 (spec 004): effective with an active Hybrid in the service", () => {
  it("compare passes the manifest so changes to the profiles of used sources are effective", async () => {
    const { service } = setup()
    const hybrid: DesignConfig = deepFreeze({
      ...profiles,
      activePattern: "hybrid",
      patterns: { ...profiles.patterns, hybrid: "1.0.0" },
      preferences: {
        editorial: { controls: { readingWidth: 72, motion: "subtle" } },
        product: { controls: { density: "comfortable", previewEffects: "on" }, sections: { work: { variant: "grid" } } },
        hybrid: { controls: { readingWidth: 64 } },
      },
    })
    const changed: DesignConfig = deepFreeze({
      ...hybrid,
      preferences: {
        editorial: { controls: { readingWidth: 70, motion: "none" } },
        product: { controls: { density: "compact", previewEffects: "off" }, sections: { work: { variant: "bento" } } },
        hybrid: { controls: { readingWidth: 60 } },
      },
    })
    await publishFirst(service, hybrid)
    const saved = await service.saveDraft({ context, actor: "ana", config: changed, expectedDraftVersion: 2 })
    expect(saved.ok).toBe(true)
    const compared = await service.compare({ context, actor: "ana", from: "head", to: "draft" })
    expect(compared.ok && compared.value.filter(change => change.effective).map(change => change.path.join("."))).toEqual([
      "preferences.editorial.controls.motion",
      "preferences.hybrid.controls.readingWidth",
      "preferences.product.controls.density",
      "preferences.product.controls.previewEffects",
      "preferences.product.sections.work.variant",
    ])
  })

  it("judges a whole controls object by its IDs, with compare passing the manifest", async () => {
    const hybrid: DesignConfig = deepFreeze({
      ...profiles,
      activePattern: "hybrid",
      patterns: { ...profiles.patterns, hybrid: "1.0.0" },
      preferences: {
        product: { sections: { work: { variant: "grid" } } },
        hybrid: { controls: { readingWidth: 64 } },
      },
    })
    const plain: DesignConfig = deepFreeze({
      ...hybrid,
      preferences: { ...hybrid.preferences, editorial: { sections: { work: { variant: "list" } } } },
    })
    const shadowed: DesignConfig = deepFreeze({
      ...plain,
      preferences: { ...plain.preferences, editorial: { sections: { work: { variant: "list" } }, controls: { readingWidth: 72 } } },
    })
    const mixed: DesignConfig = deepFreeze({
      ...plain,
      preferences: { ...plain.preferences, editorial: { sections: { work: { variant: "list" } }, controls: { readingWidth: 72, motion: "none" } } },
    })

    const removed = setup()
    await publishFirst(removed.service, shadowed)
    expect((await removed.service.saveDraft({ context, actor: "ana", config: plain, expectedDraftVersion: 2 })).ok).toBe(true)
    const removal = await removed.service.compare({ context, actor: "ana", from: "head", to: "draft" })
    expect(removal.ok && removal.value).toEqual([
      { path: ["preferences", "editorial", "controls"], kind: "removed", before: { readingWidth: 72 }, effective: false },
    ])

    const added = setup()
    await publishFirst(added.service, plain)
    expect((await added.service.saveDraft({ context, actor: "ana", config: mixed, expectedDraftVersion: 2 })).ok).toBe(true)
    const addition = await added.service.compare({ context, actor: "ana", from: "head", to: "draft" })
    expect(addition.ok && addition.value).toEqual([
      { path: ["preferences", "editorial", "controls"], kind: "added", after: { readingWidth: 72, motion: "none" }, effective: true },
    ])
  })
})

describe("C9: isolation", () => {
  const contexts: DesignContext[] = [
    { organization: "acme", surface: "public" },
    { organization: "acme", surface: "admin" },
    { organization: "globex", surface: "public" },
    { organization: "globex", surface: "admin" },
  ]

  it("never crosses organizations or surfaces with the same IDs", async () => {
    const { service, events } = setup()
    for (const [index, at] of contexts.entries()) {
      const config = { ...profiles, context: at, identity: { ...profiles.identity, radius: index } }
      await publishFirst(service, config, at)
      await service.saveDraft({ context: at, actor: "ana", config: { ...config, activePattern: "product" }, expectedDraftVersion: 2 })
    }
    for (const [index, at] of contexts.entries()) {
      const head = await service.published({ context: at, actor: "site" })
      expect(head).toMatchObject({ ok: true, value: { number: 1, context: at, config: { activePattern: "editorial", identity: { radius: index } } } })
      const draft = await service.draft({ context: at, actor: "ana" })
      expect(draft).toMatchObject({ ok: true, value: { context: at, draftVersion: 3, config: { activePattern: "product" } } })
    }
    expect(events.delivered.map(event => [event.organization, event.surface, event.revision]))
      .toEqual(contexts.map(at => [at.organization, at.surface, 1]))
    const foreign = await service.saveDraft({ context: contexts[1]!, actor: "ana", config: profiles, expectedDraftVersion: 3 })
    expect(foreign.ok || foreign.error.errors).toEqual([{ code: "context.mismatch", path: ["context"], reason: { fields: ["surface"] } }])
  })

  it("refuses data the repository returns for another context", async () => {
    const memory = createInMemoryDesignRepository()
    await publishFirst(setup({ repository: memory }).service)
    const leaking: DesignRepository = { ...memory, head: () => memory.head(context), draft: () => memory.draft(context) }
    const { service } = setup({ repository: leaking })
    const other = { organization: "globex", surface: "public" } as const
    expect(await service.published({ context: other, actor: "site" }))
      .toEqual({ ok: false, error: { code: "publication.context-mismatch", reason: {} } })
    expect(await service.draft({ context: other, actor: "ana" }))
      .toEqual({ ok: false, error: { code: "publication.context-mismatch", reason: {} } })
  })
})

describe("page arguments (issue #4, item 5)", () => {
  it("rejects a limit or before that is not a positive integer, before reading", async () => {
    const reads: string[] = []
    const memory = createInMemoryDesignRepository()
    const spied: DesignRepository = { ...memory, revisions: (...args) => { reads.push("revisions"); return memory.revisions(...args) } }
    const { service } = setup({ repository: spied })
    for (const page of [{ limit: Number.NaN }, { limit: -1 }, { limit: 0 }, { limit: 2.5 }, { limit: 1001 }, { limit: 5, before: 0 }, { limit: 5, before: Number.POSITIVE_INFINITY }]) {
      const result = await service.revisions({ context, actor: "ana", ...page })
      expect(result.ok || [result.error.code, result.error.errors?.map(error => error.code)], JSON.stringify(page))
        .toEqual(["publication.invalid", ["schema.invalid"]])
    }
    expect(reads).toEqual([])
    expect((await service.revisions({ context, actor: "ana", limit: 1000, before: 3 })).ok).toBe(true)
    for (const limit of [Number.NaN, -1, 0, 1.5, 1001]) await expect(service.relayEvents({ limit })).rejects.toThrow(RangeError)
    await expect(service.relayEvents({ limit: 1000 })).resolves.toEqual({ delivered: 0, pending: 0 })
  })
})

describe("C9: defective adapter after a commit", () => {
  it("answers context-mismatch, keeps the stored revision and leaves its event pending", async () => {
    const memory = createInMemoryDesignRepository()
    const other = { organization: "globex", surface: "public" } as const
    const defective: DesignRepository = {
      ...memory,
      commitPublication: async (at, commit) => {
        const result = await memory.commitPublication(at, commit)
        return result.ok ? { ok: true, value: { ...result.value, context: other } } : result
      },
    }
    const { service, events } = setup({ repository: defective })
    await service.saveDraft({ context, actor: "ana", config: profiles, expectedDraftVersion: null })
    expect(await service.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 }))
      .toEqual({ ok: false, error: { code: "publication.context-mismatch", reason: {} } })
    expect(await memory.head(context)).toMatchObject({ number: 1 })
    expect(events.delivered).toEqual([])
    expect(await memory.pendingEvents({ limit: 5 })).toMatchObject([{ revision: 1 }])
  })
})

describe("C10: events", () => {
  it("carries no configuration or actor and keeps the revision when the sink fails", async () => {
    const failing: DesignEventSink = { deliver: async () => { throw new Error("bus down") } }
    const { service, repository } = setup({ events: failing })
    await service.saveDraft({ context, actor: "ana", config: profiles, expectedDraftVersion: null })
    const result = await service.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 })
    expect(result).toMatchObject({ ok: true, value: { revision: { number: 1 }, delivery: "pending" } })
    const [event] = await repository.pendingEvents({ limit: 5 })
    expect(Object.keys(event ?? {}).sort()).toEqual(["organization", "previous", "publishedAt", "restoredFrom", "revision", "surface", "type"])
  })
})

describe("C10a: failure between confirmation and delivery", () => {
  it("relays a pending event exactly once after the process is lost", async () => {
    const memory = createInMemoryDesignRepository()
    const hanging: DesignEventSink = { deliver: () => new Promise(() => {}) }
    const lost = setup({ repository: memory, events: hanging }).service
    await lost.saveDraft({ context, actor: "ana", config: profiles, expectedDraftVersion: null })
    void lost.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 })
    await new Promise(resolve => setImmediate(resolve))

    expect(await memory.head(context)).toMatchObject({ number: 1 })
    expect(await memory.pendingEvents({ limit: 5 })).toMatchObject([{ revision: 1 }])
    const { service, events } = setup({ repository: memory })
    expect(await service.relayEvents({ limit: 5 })).toEqual({ delivered: 1, pending: 0 })
    expect(await service.relayEvents({ limit: 5 })).toEqual({ delivered: 0, pending: 0 })
    expect(events.delivered.map(event => event.revision)).toEqual([1])
  })

  it("redelivers once with the same key when the process is lost after delivering", async () => {
    const memory = createInMemoryDesignRepository()
    let crash = true
    const crashing: DesignRepository = {
      ...memory,
      markDelivered: async key => {
        if (crash) { crash = false; throw new Error("lost before marking") }
        return memory.markDelivered(key)
      },
    }
    const first = setup({ repository: crashing })
    await first.service.saveDraft({ context, actor: "ana", config: profiles, expectedDraftVersion: null })
    const result = await first.service.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 })
    expect(result.ok && result.value.delivery).toBe("pending")
    const relay = setup({ repository: memory, events: first.events })
    expect(await relay.service.relayEvents({ limit: 5 })).toEqual({ delivered: 1, pending: 0 })
    expect(await relay.service.relayEvents({ limit: 5 })).toEqual({ delivered: 0, pending: 0 })
    const keys = first.events.delivered.map(event => [event.organization, event.surface, event.revision])
    expect(keys).toEqual([["acme", "public", 1], ["acme", "public", 1]])
  })

  it("reports pending events of the page read, and stops at the first failure", async () => {
    const memory = createInMemoryDesignRepository()
    const down = setup({ repository: memory, events: { deliver: async () => { throw new Error("down") } } }).service
    const contexts = ["a", "b", "c"].map(organization => ({ organization, surface: "public" }) as const)
    for (const at of contexts) await publishFirst(down, { ...profiles, context: at }, at)
    expect(await down.relayEvents({ limit: 2 })).toEqual({ delivered: 0, pending: 2 })
    let calls = 0
    const flaky = setup({ repository: memory, events: { deliver: async event => { calls++; if (event.organization === "b") throw new Error("rejected") } } }).service
    expect(await flaky.relayEvents({ limit: 10 })).toEqual({ delivered: 1, pending: 2 })
    expect(calls).toBe(2)
  })

  it("relays pending events of several contexts, each with its own key", async () => {
    const memory = createInMemoryDesignRepository()
    const down = setup({ repository: memory, events: { deliver: async () => { throw new Error("down") } } }).service
    const admin = { organization: "acme", surface: "admin" } as const
    await publishFirst(down, profiles, context)
    await publishFirst(down, { ...profiles, context: admin }, admin)
    const { service, events } = setup({ repository: memory })
    expect(await service.relayEvents({ limit: 10 })).toEqual({ delivered: 2, pending: 0 })
    expect(events.delivered.map(event => [event.surface, event.revision])).toEqual([["public", 1], ["admin", 1]])
  })
})
