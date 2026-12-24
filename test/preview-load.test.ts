import { describe, expect, it, vi } from "vitest"
import type { DesignConfig, DesignContext } from "../src/core/index.ts"
import { referenceManifest, resolveDesign } from "../src/core/index.ts"
import type { PreviewAuthorization, PreviewRoute, VerifiedPreviewSession } from "../src/preview/server.ts"
import { createPreviewServer, loadPreview, validatePreviewConfig } from "../src/preview/server.ts"
import { fakeClock } from "./editor-helpers.ts"
import { capabilities, context, input, profiles, withActive } from "./fixtures.ts"
import { authorized, get, loadDeps, post, previewServer, previewSession, route, type ServerOptions } from "./preview-helpers.ts"

const product = withActive(profiles, "product")
const candidate = { ...profiles, preferences: { editorial: { controls: { readingWidth: 60 } } } }

/** Authorization of a POST when there is a body, or a GET. */
async function authorize(routeOverrides: Partial<PreviewRoute> = {}, body?: Record<string, unknown>, options: ServerOptions = {}): Promise<PreviewAuthorization> {
  const method = body ? "POST" : "GET"
  const server = previewServer({ ...options, routes: [route({ ...routeOverrides, method })] })
  return authorized(await server.authorize(body ? post({}, body) : get()))
}

describe("loadPreview reads and answers (C15, C16)", () => {
  it("reads exactly the plan once, after asking the policy again", async () => {
    const draft = loadDeps({ draft: product })
    const result = await loadPreview(await authorize(), draft.deps)
    expect(draft.calls).toEqual(["preview.render", "draft"])
    const resolution = resolveDesign(input(product))
    expect(result).toEqual({
      ok: true,
      value: {
        target: { kind: "draft" }, reads: ["draft"], compare: false, comparison: null, locale: "en", theme: "system", motion: "full",
        config: product, resolution: resolution.ok && resolution.value,
      },
    })
    const published = loadDeps({ draft: product })
    expect(await loadPreview(await authorize({ target: { kind: "published" } }), published.deps)).toMatchObject({ ok: true, value: { config: profiles } })
    expect(published.calls).toEqual(["preview.render", "published"])
    const compared = loadDeps({ draft: product })
    expect(await loadPreview(await authorize({ compare: true }), compared.deps)).toMatchObject({ ok: true, value: { comparison: { ok: true } } })
    expect(compared.calls).toEqual(["preview.render", "compare", "draft", "published"])
  })

  it("renders the candidate of a POST without comparing it as if it were stored", async () => {
    const { deps } = loadDeps({ draft: product })
    const result = await loadPreview(await authorize({ compare: true }, { config: candidate, theme: "dark", motion: "reduced" }), deps)
    expect(result).toMatchObject({ ok: true, value: { config: candidate, theme: "dark", motion: "reduced" } })
    expect(result.ok && result.value.comparison).toEqual({
      ok: true,
      changes: [expect.objectContaining({ path: ["activePattern"], before: "editorial", after: "product" })],
    })
  })

  // Contract matrix: configuration in the body, published base, comparison, stored draft, published head.
  const OK = "OK", DF = "preview.draft-not-found", PF = "preview.published-not-found", CD = "draft.not-found", CR = "revision.not-found"
  it.each([
    [false, false, false, [OK, DF, OK, DF]],
    [false, false, true, [OK, DF, CR, DF]],
    [false, true, false, [OK, DF, PF, DF]],
    [false, true, true, [OK, DF, CR, DF]],
    [true, false, false, [OK, OK, OK, OK]],
    [true, false, true, [OK, CD, CR, CD]],
    [true, true, false, [OK, OK, PF, PF]],
    [true, true, true, [OK, CD, CR, CD]],
  ] as const)("follows the absence matrix for body.config %s, base %s, compare %s", async (body, needsPublishedBase, compare, cells) => {
    for (const [index, [draft, published]] of ([[profiles, profiles], [null, profiles], [profiles, null], [null, null]] as const).entries()) {
      const harness = loadDeps({ draft, published })
      const auth = await authorize({ needsPublishedBase, compare }, body ? { config: candidate, locale: "es" } : undefined)
      const result = await loadPreview(auth, harness.deps)
      const cell = cells[index]!
      if (cell === DF || cell === PF) {
        expect(result, `cell ${index}`).toEqual({ ok: false, error: { code: cell } })
        expect(harness.saved).toEqual([])
      } else {
        const expected = compare ? cell === OK ? { ok: true, changes: [] } : { ok: false, error: { code: cell } } : null
        expect(result.ok && result.value.comparison, `cell ${index}`).toEqual(expected)
        expect(result.ok && result.value.config).toEqual(body ? candidate : profiles)
        expect(harness.saved).toHaveLength(body ? 1 : 0)
      }
      expect(harness.calls.filter(call => call === "draft" || call === "published")).toEqual(auth.reads)
    }
  })

  it("answers a published route from the published head only", async () => {
    const target = { kind: "published" } as const
    const load = async (compare: boolean, draft: DesignConfig | null, published: DesignConfig | null) =>
      loadPreview(await authorize({ target, compare }), loadDeps({ draft, published }).deps)
    for (const compare of [false, true]) {
      expect(await load(compare, profiles, null)).toEqual({ ok: false, error: { code: PF } })
      expect(await load(compare, null, null)).toEqual({ ok: false, error: { code: PF } })
    }
    expect(await load(false, null, profiles)).toMatchObject({ ok: true, value: { comparison: null } })
    expect(await load(true, null, profiles)).toMatchObject({ ok: true, value: { config: profiles, comparison: { ok: false, error: { code: CD } } } })
    expect(await load(true, product, profiles)).toMatchObject({ ok: true, value: { config: profiles, comparison: { ok: true } } })
  })

  it("does not persist a locale-only POST on a draft route without a draft", async () => {
    const harness = loadDeps({ draft: null })
    expect(await loadPreview(await authorize({}, { locale: "es" }), harness.deps)).toEqual({ ok: false, error: { code: DF } })
    expect(harness.saved).toEqual([])
  })

  it("validates the design only after authorizing, before persisting or comparing", async () => {
    for (const config of [{}, { ...profiles, activePattern: "missing" }, { ...profiles, context: { organization: "globex", surface: "public" } }]) {
      const harness = loadDeps()
      const result = await loadPreview(await authorize({ compare: true }, { config, locale: "es" }), harness.deps)
      expect(result).toMatchObject({ ok: false, error: { code: "preview.config-invalid" } })
      expect(harness.saved).toEqual([])
    }
    const stored = loadDeps({ draft: { ...profiles, patterns: { ...profiles.patterns, editorial: "0.9.0" } } })
    expect(await loadPreview(await authorize(), stored.deps)).toMatchObject({ ok: false, error: { code: "preview.config-invalid" } })
  })

  it("keeps a __proto__ key as data instead of a prototype", async () => {
    const config = JSON.parse(JSON.stringify(profiles).replace("{", '{"__proto__":{"activePattern":"product"},'))
    expect(await loadPreview(await authorize({}, { config }), loadDeps().deps)).toMatchObject({ ok: false, error: { code: "preview.config-invalid" } })
  })

  it("validatePreviewConfig returns the resolution or a typed error", () => {
    expect(validatePreviewConfig({ context, capabilities, manifest: referenceManifest, config: profiles })).toMatchObject({ ok: true, value: { context } })
    expect(validatePreviewConfig({ context, capabilities, manifest: referenceManifest, config: null })).toMatchObject({ ok: false, error: { code: "preview.config-invalid" } })
  })
})

describe("policy and port failures inside loadPreview (C15, C16)", () => {
  it("refuses with zero reads when a policy changed after authorize", async () => {
    const render = loadDeps({ render: false })
    expect(await loadPreview(await authorize({ compare: true }, { locale: "es" }), render.deps)).toEqual({ ok: false, error: { code: "preview.unauthorized" } })
    expect(render.calls).toEqual(["preview.render"])
    const compare = loadDeps({ deny: ["compare"] })
    expect(await loadPreview(await authorize({ compare: true }, { locale: "es" }), compare.deps)).toEqual({ ok: false, error: { code: "preview.compare-denied" } })
    expect(compare.calls).toEqual(["preview.render", "compare"])
    const failing = loadDeps()
    const down = { ...failing.deps, policy: { authorize: async () => { throw new Error("down") } } }
    expect(await loadPreview(await authorize(), down)).toEqual({ ok: false, error: { code: "preview.unauthorized" } })
    expect(failing.calls).toEqual([])
  })

  it.each([
    ["publication.unauthorized", "preview.read-denied"],
    ["publication.context-mismatch", "preview.snapshot-invalid"],
    ["publication.invalid", "preview.snapshot-invalid"],
  ] as const)("maps %s of the port to %s before persisting", async (code, expected) => {
    for (const [name, reads] of [["draft", ["draft"]], ["published", ["draft", "published"]]] as const) {
      const reached: string[] = []
      const harness = loadDeps({ publication: { [name]: async () => { reached.push(name); return { ok: false, error: { code, reason: {} } } } } })
      const result = await loadPreview(await authorize({ needsPublishedBase: true }, { config: candidate, locale: "es" }), harness.deps)
      expect(result).toMatchObject({ ok: false, error: { code: expected } })
      expect([...harness.calls.filter(call => reads.includes(call as never)), ...reached]).toEqual(reads)
      expect(harness.saved).toEqual([])
    }
  })

  it("answers a port exception with a typed error that has no original message", async () => {
    const harness = loadDeps({ publication: { draft: async () => { throw new Error("connection to db-secret failed") } } })
    const result = await loadPreview(await authorize({}, { locale: "es" }), harness.deps)
    expect(result).toEqual({ ok: false, error: { code: "preview.snapshot-invalid", reason: { read: "draft", issue: "unavailable" } } })
    expect(harness.saved).toEqual([])
  })
})

describe("opaque, single-use authorization (C15)", () => {
  it("refuses fabricated, spread, cloned and consumed authorizations without reading", async () => {
    const auth = await authorize()
    const { deps, calls } = loadDeps()
    for (const fake of [{ ...auth }, structuredClone(auth), Object.create(auth), JSON.parse(JSON.stringify(auth)), null, undefined, "auth"]) {
      expect(await loadPreview(fake as PreviewAuthorization, deps)).toEqual({ ok: false, error: { code: "preview.invalid-authorization" } })
    }
    const branded = Object.defineProperties({}, Object.getOwnPropertyDescriptors(auth)) as PreviewAuthorization
    expect(await loadPreview(branded, deps)).toMatchObject({ error: { code: "preview.invalid-authorization" } })
    expect(calls).toEqual([])
    expect(await loadPreview(auth, deps)).toMatchObject({ ok: true })
    const reads = calls.length
    expect(await loadPreview(auth, deps)).toMatchObject({ error: { code: "preview.invalid-authorization" } })
    expect(calls).toHaveLength(reads)
  })

  it("runs once for concurrent uses and stays consumed after a failure", async () => {
    const auth = await authorize()
    const { deps, calls } = loadDeps()
    const results = await Promise.all([loadPreview(auth, deps), loadPreview(auth, deps)])
    expect(results.map(result => result.ok)).toEqual([true, false])
    expect(calls.filter(call => call === "draft")).toHaveLength(1)
    const failed = await authorize({}, { config: {} })
    expect(await loadPreview(failed, deps)).toMatchObject({ error: { code: "preview.config-invalid" } })
    expect(await loadPreview(failed, deps)).toMatchObject({ error: { code: "preview.invalid-authorization" } })
  })

  it("expires by the clock, by default after 30 seconds", async () => {
    for (const [ttl, limit] of [[undefined, 30_000], [500, 500]] as const) {
      const clock = fakeClock()
      const options = { clock, ...(ttl === undefined ? {} : { authorizationTtlMs: ttl }) }
      const fresh = await authorize({}, undefined, options)
      const late = await authorize({}, undefined, options)
      clock.advance(limit - 1)
      expect(await loadPreview(fresh, loadDeps({ clock }).deps)).toMatchObject({ ok: true })
      clock.advance(1)
      const { deps, calls } = loadDeps({ clock })
      expect(await loadPreview(late, deps)).toEqual({ ok: false, error: { code: "preview.invalid-authorization" } })
      expect(calls).toEqual([])
    }
  })

  it("refuses an authorization issued by another instance of the module", async () => {
    vi.resetModules()
    const other = await import("../src/preview/server.ts")
    expect(other.loadPreview).not.toBe(loadPreview)
    const { deps, calls } = loadDeps()
    const auth = await authorize()
    expect(await other.loadPreview(auth, deps)).toEqual({ ok: false, error: { code: "preview.invalid-authorization" } })
    expect(calls).toEqual([])
    expect(await loadPreview(auth, deps)).toMatchObject({ ok: true })
  })

  it("hides its brand", async () => {
    const auth = await authorize()
    expect(Object.keys(auth).sort()).toEqual([
      "body", "compare", "embedOrigin", "explicitLocale", "locale", "method", "motion", "ok", "reads", "resultNonce", "session", "target", "theme",
    ])
    const [brand] = Object.getOwnPropertySymbols(auth)
    expect(brand && Symbol.keyFor(brand)).toBeUndefined()
    expect(Object.getOwnPropertyDescriptor(auth, brand!)).toMatchObject({ enumerable: false, writable: false, configurable: false })
  })
})

describe("locale persistence and sessions (C15, C17, round 19 item 5)", () => {
  /** Reference host: sessions of the preview linked to the administrative session that opened them. */
  function host() {
    const admin = new Set(["admin-1"])
    const surfaces = [previewSession.context, { organization: "acme", surface: "admin" }] as const
    // One cookie may open several contexts, each with its own session: the context is stored, never copied from the route.
    const open = (actor: string) => surfaces.map(stored => ({ admin: "admin-1", actor, sessionId: "preview-1", context: stored as DesignContext }))
    const previews = new Map([["cookie-1", open("ana")]])
    const locales = new Map<string, string>()
    const key = (value: { organization: string; surface: string; actor: string; sessionId: string }) =>
      JSON.stringify([value.organization, value.surface, value.actor, value.sessionId])
    const harness = previewServer({
      verifySession: async ({ credential, expectedContext }) => {
        const found = previews.get(String(credential))?.find(({ context: stored }) => stored.organization === expectedContext.organization && stored.surface === expectedContext.surface)
        if (!found || !admin.has(found.admin)) return { status: "expired" }
        const session: VerifiedPreviewSession = { ...previewSession, actor: found.actor, sessionId: found.sessionId, context: found.context }
        return { status: "valid", session: { ...session, locale: locales.get(key({ ...found.context, actor: found.actor, sessionId: found.sessionId })) ?? "en" } }
      },
      routes: [route(), route({ method: "POST" }), route({ path: "/admin", context: { organization: "acme", surface: "admin" } })],
    })
    const loads = loadDeps({ localeStore: { saveLocale: async ({ key: owner, locale }) => { locales.set(key(owner), locale) } } })
    const server = createPreviewServer(harness.deps)
    return { admin, previews, open, locales, loads, server, calls: harness.calls }
  }

  it("persists an explicit locale under the whole session key and uses it in the next GET", async () => {
    const { server, loads, locales, previews, open } = host()
    const credential = "cookie-1"
    expect(await loadPreview(authorized(await server.authorize(post({ credential }, { locale: "es", config: profiles }))), loads.deps)).toMatchObject({ value: { locale: "es" } })
    expect([...locales]).toEqual([[JSON.stringify(["acme", "public", "ana", "preview-1"]), "es"]])
    expect(authorized(await server.authorize(get({ credential }))).locale).toBe("es")
    // Same session ID in another surface or with another actor: a different key.
    expect(authorized(await server.authorize(get({ credential, path: "/admin", rawUrl: get().rawUrl.replace("/preview", "/admin") }))).locale).toBe("en")
    previews.set("cookie-2", open("bia"))
    expect(authorized(await server.authorize(get({ credential: "cookie-2" }))).locale).toBe("en")
  })

  it("never persists on GET or without an explicit locale, and lets a storage failure stop the render", async () => {
    const harness = loadDeps()
    await loadPreview(await authorize(), harness.deps)
    await loadPreview(await authorize({}, {}), harness.deps)
    expect(harness.saved).toEqual([])
    const failing = loadDeps({ localeStore: { saveLocale: async () => { throw new Error("storage down") } } })
    await expect(loadPreview(await authorize({}, { locale: "es" }), failing.deps)).rejects.toThrow("storage down")
  })

  it("refuses GET and POST with the old cookie, with zero reads, once the administrative session ends", async () => {
    const { admin, server, calls, loads } = host()
    expect(await server.authorize(get({ credential: "cookie-1" }))).toMatchObject({ ok: true })
    admin.delete("admin-1")
    calls.length = 0
    for (const request of [get({ credential: "cookie-1" }), post({ credential: "cookie-1" })]) {
      expect(await server.authorize(request)).toMatchObject({ ok: false, error: { code: "preview.session-invalid" } })
    }
    expect([...calls, ...loads.calls]).toEqual([])
  })

  it("keeps two contexts opened with the same cookie apart", async () => {
    const other: DesignContext = { organization: "globex", surface: "public" }
    const harness = previewServer({ routes: [route({ context: other })] })
    // The credential resolves only the session of acme: globex never falls back to it.
    expect(await harness.authorize(get())).toMatchObject({ ok: false, error: { code: "preview.session-invalid" } })
    expect(harness.calls).toEqual(["session"])
  })
})
