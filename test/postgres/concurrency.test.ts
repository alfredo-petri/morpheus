import { afterAll, describe, expect, it } from "vitest"
import type { DesignConfig, DesignContext } from "../../src/core/index.ts"
import { referenceManifest } from "../../src/core/index.ts"
import type { SqlClient } from "../../src/postgres/index.ts"
import { createPostgresDesignRepository } from "../../src/postgres/index.ts"
import type { DesignEventSink, DesignRepository, DesignRevisionPublished, NewRevision } from "../../src/publication/index.ts"
import { createDesignPublication } from "../../src/publication/index.ts"
import { capabilities, context, profiles } from "../fixtures.ts"
import { allow, clock, collect } from "../publication-helpers.ts"
import { freshSchema, pgClient, pool } from "./support.ts"

const N = 8
const database = pool(N + 4)
afterAll(() => database.end())

const draftData = (config: DesignConfig) => ({ config, base: null, state: "open", origin: "edit", restoredFrom: null }) as const
const at = (organization: string, surface: "public" | "admin" = "public"): DesignContext => ({ organization, surface })
const configFor = (where: DesignContext, radius = 6): DesignConfig => ({ ...profiles, context: where, identity: { ...profiles.identity, radius } })

function commit(where: DesignContext, number: number, expectedHead: number | null, expectedDraftVersion: number, radius = 6) {
  const revision: NewRevision = { number, previous: expectedHead, config: configFor(where, radius), publishedAt: "2026-12-21T12:00:00.000Z", actor: `racer-${radius}`, restoredFrom: null }
  const event: DesignRevisionPublished = { type: "DesignRevisionPublished", ...where, revision: number, previous: expectedHead, restoredFrom: null, publishedAt: revision.publishedAt }
  return { expectedHead, expectedDraftVersion, revision, event }
}

async function setup(client: SqlClient = pgClient(database), events: DesignEventSink = collect()) {
  const schema = await freshSchema(database)
  const repository = createPostgresDesignRepository(client, { schema })
  const service = createDesignPublication({ repository, policy: allow, clock, events, manifest: referenceManifest })
  return { schema, repository, service }
}

const winners = (results: readonly { ok: boolean }[]) => results.filter(result => result.ok).length

describe("C15: real concurrency on PostgreSQL", () => {
  it("lets exactly one of N first draft writes and N first publications win", async () => {
    const { repository, schema } = await setup()
    const drafts = await Promise.all(Array.from({ length: N }, (_, index) => repository.saveDraft(context, draftData(configFor(context, index)), { draftVersion: null })))
    expect(winners(drafts)).toBe(1)
    for (const result of drafts) if (!result.ok) expect(result.conflict).toEqual({ head: null, draftVersion: 1 })

    const firsts = await Promise.all(Array.from({ length: N }, (_, index) => repository.commitPublication(context, commit(context, 1, null, 1, index))))
    expect(winners(firsts)).toBe(1)
    for (const result of firsts) if (!result.ok) expect(result.conflict).toEqual({ head: 1, draftVersion: 2 })
    const { rows } = await database.query(`SELECT (SELECT count(*) FROM "${schema}".design_revision)::int AS revisions, (SELECT count(*) FROM "${schema}".design_outbox)::int AS events`)
    expect(rows[0]).toEqual({ revisions: 1, events: 1 })
  })

  it("serializes N publications and N draft writes against the same state without gaps", async () => {
    // Every writer proposes a different configuration, so no round can be unchanged.
    const distinct = (motion: number) => ({ ...profiles, identity: { ...profiles.identity, motion } })
    const { service, repository } = await setup()
    let version: number | null = null
    let head: number | null = null
    for (let round = 0; round < 3; round++) {
      const saves = await Promise.all(Array.from({ length: N }, (_, index) =>
        service.saveDraft({ context, actor: `writer-${index}`, config: distinct(round * N + index), expectedDraftVersion: version })))
      expect(winners(saves)).toBe(1)
      const saved = saves.find(result => result.ok)
      if (!saved?.ok) throw new Error("no winner")
      version = saved.value.draftVersion
      const publishes = await Promise.all(Array.from({ length: N }, (_, index) =>
        service.publish({ context, actor: `publisher-${index}`, capabilities, expectedHead: head, expectedDraftVersion: version as number })))
      expect(winners(publishes)).toBe(1)
      for (const result of publishes) if (!result.ok) expect(result.error.code).toBe("publication.conflict")
      head = (head ?? 0) + 1
      version += 1
    }
    const listed = await repository.revisions(context, { limit: 10 })
    expect(listed.map(revision => [revision.number, revision.previous])).toEqual([[3, 2], [2, 1], [1, null]])
  })

  describe("a draft write racing a publication of the same draft version", () => {
    const x = configFor(context, 3)
    const y = { ...configFor(context, 3), activePattern: "product" }

    /** Pauses the publication's transaction before it starts or right after it locks the draft row. */
    function gated(base: SqlClient, hooks: { beforeTransaction?: () => Promise<void>; afterLock?: () => Promise<void> }): SqlClient {
      return {
        ...base,
        transaction: async run => {
          await hooks.beforeTransaction?.()
          return base.transaction(sql => run({
            ...sql,
            query: async (text, values) => {
              const result = await sql.query(text, values)
              if (text.includes("FOR UPDATE")) await hooks.afterLock?.()
              return result
            },
          }))
        },
      }
    }

    async function race(hooks: Parameters<typeof gated>[1], during: (save: () => Promise<unknown>, schema: string) => Promise<void>) {
      const { service, repository, schema } = await setup()
      await service.saveDraft({ context, actor: "ana", config: x, expectedDraftVersion: null })
      const publisher = createDesignPublication({
        repository: createPostgresDesignRepository(gated(pgClient(database), hooks), { schema }),
        policy: allow, clock, events: collect(), manifest: referenceManifest,
      })
      let saving: Promise<Awaited<ReturnType<typeof service.saveDraft>>> | undefined
      const publishing = publisher.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 })
      await during(() => (saving = service.saveDraft({ context, actor: "bruno", config: y, expectedDraftVersion: 1 })), schema)
      const [published, saved] = await Promise.all([publishing, saving])
      const { rows } = await database.query(`SELECT count(*)::int AS events FROM "${schema}".design_outbox`)
      return { published, saved, head: await repository.head(context), draft: await repository.draft(context), events: rows[0]?.events }
    }

    const signal = () => {
      let open!: () => void
      const opened = new Promise<void>(resolve => { open = resolve })
      return { open, opened }
    }

    it("publication first: the write waits on the draft row lock and gets a conflict", async () => {
      const locked = signal()
      const release = signal()
      const result = await race({ afterLock: async () => { locked.open(); await release.opened } }, async (save, schema) => {
        await locked.opened
        void save()
        // Release the publication only once this test's write is blocked on its draft row; other
        // files run in parallel on the same server, so match the statement on this schema only.
        for (let attempt = 0; ; attempt++) {
          const { rows } = await database.query(`SELECT count(*)::int AS waiting FROM pg_stat_activity
            WHERE wait_event_type = 'Lock' AND position($1 in query) > 0`, [`UPDATE "${schema}".design_draft`])
          if (rows[0]?.waiting > 0) break
          if (attempt > 200) throw new Error("the draft write never waited on the lock")
          await new Promise(resolve => setTimeout(resolve, 10))
        }
        release.open()
      })
      expect(result.published).toMatchObject({ ok: true, value: { revision: { number: 1, config: x } } })
      expect(result.saved).toMatchObject({ ok: false, error: { code: "draft.conflict", reason: { draftVersion: 2 } } })
      expect(result.head).toMatchObject({ number: 1, config: x })
      expect(result.draft).toMatchObject({ draftVersion: 2, state: "closed", base: 1, config: x })
      expect(result.events).toBe(1)
    })

    it("write first: the publication read the old version and gets a conflict at commit", async () => {
      const ready = signal()
      const result = await race({ beforeTransaction: () => ready.opened }, async save => {
        await save()
        ready.open()
      })
      expect(result.saved).toMatchObject({ ok: true, value: { draftVersion: 2, config: y } })
      expect(result.published).toMatchObject({ ok: false, error: { code: "publication.conflict", reason: { head: null, draftVersion: 2 } } })
      expect(result.head).toBeNull()
      expect(result.draft).toMatchObject({ draftVersion: 2, state: "open", base: null, config: y })
      expect(result.events).toBe(0)
    })
  })

  it("keeps organizations and surfaces apart while they race", async () => {
    const { repository } = await setup()
    const contexts = [at("acme"), at("acme", "admin"), at("globex"), at("globex", "admin")]
    const races = contexts.flatMap((where, place) => Array.from({ length: N / 2 }, (_, index) =>
      repository.saveDraft(where, draftData(configFor(where, place)), { draftVersion: null }).then(result => ({ place, index, result }))))
    const results = await Promise.all(races)
    for (const place of contexts.keys()) expect(winners(results.filter(item => item.place === place).map(item => item.result))).toBe(1)
    await Promise.all(contexts.map((where, place) => repository.commitPublication(where, commit(where, 1, null, 1, place))))
    for (const [place, where] of contexts.entries()) {
      expect(await repository.head(where)).toMatchObject({ context: where, number: 1, config: { context: where, identity: { radius: place } } })
      expect(await repository.draft(where)).toMatchObject({ context: where, draftVersion: 2, state: "closed" })
    }
  })

  it("refuses to update, delete or truncate revisions in the database", async () => {
    const { repository, schema } = await setup()
    await repository.saveDraft(context, draftData(configFor(context)), { draftVersion: null })
    await repository.commitPublication(context, commit(context, 1, null, 1))
    await expect(database.query(`UPDATE "${schema}".design_revision SET actor = 'mallory'`)).rejects.toThrow(/immutable/)
    await expect(database.query(`DELETE FROM "${schema}".design_revision`)).rejects.toThrow(/immutable/)
    await expect(database.query(`TRUNCATE "${schema}".design_revision CASCADE`)).rejects.toThrow(/immutable/)
    expect(await repository.head(context)).toMatchObject({ number: 1, actor: "racer-6" })
  })

  it("rolls back the revision, the draft close and the event together", async () => {
    const base = pgClient(database)
    const failing: SqlClient = {
      ...base,
      transaction: run => base.transaction(sql => run({
        ...sql,
        query: (text, values) => (text.includes("INSERT INTO") && text.includes("design_outbox") ? Promise.reject(new Error("outbox down")) : sql.query(text, values)),
      })),
    }
    const { schema } = await setup()
    const repository = createPostgresDesignRepository(failing, { schema })
    await repository.saveDraft(context, draftData(configFor(context)), { draftVersion: null })
    await expect(repository.commitPublication(context, commit(context, 1, null, 1))).rejects.toThrow("outbox down")
    expect(await repository.head(context)).toBeNull()
    expect(await repository.draft(context)).toMatchObject({ draftVersion: 1, state: "open" })
    expect(await repository.pendingEvents({ limit: 10 })).toEqual([])
  })
})

describe("C15: outbox order", () => {
  it("orders pending events by allocation inside the publishing transaction, not by commit time across contexts", async () => {
    const { schema, service } = await setup()
    const first = at("first-org")
    const second = at("second-org")
    for (const where of [first, second]) await service.saveDraft({ context: where, actor: "ana", config: configFor(where), expectedDraftVersion: null })

    let written!: () => void
    const outboxWritten = new Promise<void>(resolve => { written = resolve })
    let release!: () => void
    const released = new Promise<void>(resolve => { release = resolve })
    const base = pgClient(database)
    const slow: SqlClient = {
      ...base,
      transaction: run => base.transaction(sql => run({
        ...sql,
        query: async (text, values) => {
          const result = await sql.query(text, values)
          if (text.includes("INSERT INTO") && text.includes("design_outbox")) { written(); await released }
          return result
        },
      })),
    }
    const down: DesignEventSink = { deliver: async () => { throw new Error("bus down") } }
    const slowService = createDesignPublication({ repository: createPostgresDesignRepository(slow, { schema }), policy: allow, clock, events: down, manifest: referenceManifest })
    const fastService = createDesignPublication({ repository: createPostgresDesignRepository(base, { schema }), policy: allow, clock, events: down, manifest: referenceManifest })
    const relay = createPostgresDesignRepository(base, { schema })

    const slowPublish = slowService.publish({ context: first, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 })
    await outboxWritten
    expect(await fastService.publish({ context: second, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 }))
      .toMatchObject({ ok: true, value: { delivery: "pending" } })
    // The first transaction allocated its sequence earlier but has not committed: only the second is visible.
    expect((await relay.pendingEvents({ limit: 10 })).map(event => event.organization)).toEqual(["second-org"])
    release()
    expect(await slowPublish).toMatchObject({ ok: true })
    expect((await relay.pendingEvents({ limit: 10 })).map(event => event.organization)).toEqual(["first-org", "second-org"])
  })

  it("keeps the revision order of one organization and surface", async () => {
    const down: DesignEventSink = { deliver: async () => { throw new Error("bus down") } }
    const { service, repository } = await setup(pgClient(database), down)
    let version: number | null = null
    for (const [index, motion] of [100, 200, 300].entries()) {
      const saved = await service.saveDraft({ context, actor: "ana", config: { ...profiles, identity: { ...profiles.identity, motion } }, expectedDraftVersion: version })
      if (!saved.ok) throw new Error(JSON.stringify(saved.error))
      await service.publish({ context, actor: "ana", capabilities, expectedHead: index === 0 ? null : index, expectedDraftVersion: saved.value.draftVersion })
      version = saved.value.draftVersion + 1
    }
    expect((await repository.pendingEvents({ limit: 10 })).map(event => event.revision)).toEqual([1, 2, 3])
  })
})

describe("C15: delivery after a lost connection", () => {
  it("relays the pending event once from another connection after the publishing one is gone", async () => {
    const lostPool = pool(2)
    const hanging: DesignEventSink = { deliver: () => new Promise(() => {}) }
    const { schema } = await setup()
    const lost = createDesignPublication({ repository: createPostgresDesignRepository(pgClient(lostPool), { schema }), policy: allow, clock, events: hanging, manifest: referenceManifest })
    await lost.saveDraft({ context, actor: "ana", config: profiles, expectedDraftVersion: null })
    void lost.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 })
    const repository = createPostgresDesignRepository(pgClient(database), { schema })
    for (let attempt = 0; !(await repository.head(context)); attempt++) {
      if (attempt > 100) throw new Error("the publication did not commit")
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    await lostPool.end()

    const events = collect()
    const relay = createDesignPublication({ repository, policy: allow, clock, events, manifest: referenceManifest })
    expect(await relay.relayEvents({ limit: 10 })).toEqual({ delivered: 1, pending: 0 })
    expect(await relay.relayEvents({ limit: 10 })).toEqual({ delivered: 0, pending: 0 })
    expect(events.delivered.map(event => [event.organization, event.surface, event.revision])).toEqual([["acme", "public", 1]])
  })

  it("lets two concurrent relays deliver every event at least once and mark each once", async () => {
    const down: DesignEventSink = { deliver: async () => { throw new Error("bus down") } }
    const { schema, service } = await setup(pgClient(database), down)
    const contexts = Array.from({ length: 5 }, (_, index) => at(`org-${index}`))
    for (const where of contexts) {
      await service.saveDraft({ context: where, actor: "ana", config: configFor(where), expectedDraftVersion: null })
      await service.publish({ context: where, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: 1 })
    }
    let marked = 0
    const counting = (source: SqlClient): SqlClient => ({
      ...source,
      query: async (text, values) => {
        const result = await source.query(text.includes("SET delivered_at") ? `${text} RETURNING revision` : text, values)
        if (text.includes("SET delivered_at")) marked += result.rows.length
        return result
      },
    })
    const relays = [pool(2), pool(2)]
    const sinks = relays.map(() => collect())
    await Promise.all(relays.map((source, index) => createDesignPublication({
      repository: createPostgresDesignRepository(counting(pgClient(source)), { schema }),
      policy: allow, clock, events: sinks[index]!, manifest: referenceManifest,
    }).relayEvents({ limit: 10 })))
    await Promise.all(relays.map(source => source.end()))

    const delivered = new Set(sinks.flatMap(sink => sink.delivered.map(event => event.organization)))
    expect([...delivered].sort()).toEqual(contexts.map(where => where.organization))
    expect(marked).toBe(contexts.length)
    const { rows } = await database.query(`SELECT count(*)::int AS pending FROM "${schema}".design_outbox WHERE delivered_at IS NULL`)
    expect(rows[0]).toEqual({ pending: 0 })
  })
})
