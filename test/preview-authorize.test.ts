import { describe, expect, it } from "vitest"
import type { PreviewErrorCode } from "../src/preview/index.ts"
import type { PreviewServerRequest, PreviewSessionResolution, VerifiedPreviewSession } from "../src/preview/server.ts"
import { authorizePreviewRequest, createPreviewServer, planPreviewReads, validatePreviewLocale } from "../src/preview/server.ts"
import { profiles } from "./fixtures.ts"
import {
  authorized,
  EDITOR,
  get,
  LOAD,
  NONCE,
  OTHER_EDITOR,
  post,
  PREVIEW,
  previewServer,
  previewSession,
  route,
  type ServerOptions,
  TOKEN,
} from "./preview-helpers.ts"

const valid = (session: Partial<VerifiedPreviewSession>): PreviewSessionResolution => ({ status: "valid", session: { ...previewSession, ...session } })

async function refused(request: PreviewServerRequest, code: PreviewErrorCode, options: ServerOptions = {}, calls: readonly string[] = []) {
  const server = previewServer(options)
  const result = await server.authorize(request)
  expect(result, JSON.stringify(request.rawUrl)).toMatchObject({ ok: false, error: { code } })
  expect(server.calls).toEqual(calls)
  // The equivalent helper takes the same path.
  const helper = previewServer(options)
  expect(await authorizePreviewRequest(helper.deps, request)).toEqual(result)
  if (result.ok) throw new Error("expected a refusal")
  return result
}

describe("createPreviewServer configuration (C15)", () => {
  const create = (overrides: ServerOptions) => () => createPreviewServer(previewServer(overrides).deps)

  it("accepts sibling hosts under the domain the host declares", () => {
    expect(create({})).not.toThrow()
    expect(create({ previewOrigin: "https://preview.example.co.uk", allowedEditorOrigins: ["https://admin.example.co.uk"], registrableDomain: "example.co.uk" })).not.toThrow()
    expect(create({ previewOrigin: "https://preview.example.test", allowedEditorOrigins: ["https://admin.example.test"], registrableDomain: "example.test" })).not.toThrow()
    const local = { previewOrigin: "https://preview.morpheus.localhost:4443", allowedEditorOrigins: ["https://editor.morpheus.localhost:5173"], registrableDomain: "morpheus.localhost" }
    expect(create({ ...local, development: true })).not.toThrow()
    expect(create(local)).toThrow(TypeError)
    expect(create({ ...local, development: false })).toThrow(TypeError)
  })

  it.each<[string, ServerOptions]>([
    ["another registrable domain", { previewOrigin: "https://foo.co.uk", allowedEditorOrigins: ["https://bar.co.uk"], registrableDomain: "foo.co.uk" }],
    ["siblings of a public suffix", { previewOrigin: "https://a.github.io", allowedEditorOrigins: ["https://b.github.io"], registrableDomain: "a.github.io" }],
    ["a suffix without a label boundary", { previewOrigin: "https://preview.example.co.uk", allowedEditorOrigins: ["https://evil-example.co.uk"], registrableDomain: "example.co.uk" }],
    ["a single label", { previewOrigin: "https://preview.localhost", allowedEditorOrigins: ["https://editor.localhost"], registrableDomain: "localhost", development: true }],
    ["an IP literal", { previewOrigin: "https://127.0.0.1:4443", allowedEditorOrigins: ["https://127.0.0.1:5173"], registrableDomain: "127.0.0.1", development: true }],
    ["the tail of an IP literal", { previewOrigin: "https://10.0.0.1", allowedEditorOrigins: ["https://10.1.0.1"], registrableDomain: "0.1", development: true }],
    ["an IPv6 literal", { previewOrigin: "https://[::1]:4443", allowedEditorOrigins: ["https://[::1]:5173"], registrableDomain: "[::1]", development: true }],
    ["HTTP", { previewOrigin: "http://preview.example.com" }],
    ["a wildcard", { previewOrigin: "*" }],
    ["an origin with a path", { previewOrigin: "https://preview.example.com/" }],
    ["credentials", { previewOrigin: "https://user@preview.example.com" }],
    ["the preview as an editor", { allowedEditorOrigins: [EDITOR, PREVIEW] }],
    ["one host on two ports", { allowedEditorOrigins: ["https://preview.example.com:5173"] }],
    ["a repeated editor", { allowedEditorOrigins: [EDITOR, EDITOR] }],
    ["no editor", { allowedEditorOrigins: [] }],
    ["no route", { routes: [] }],
    ["a repeated method and path", { routes: [route(), route({ target: { kind: "published" } })] }],
    ["a published route with a base", { routes: [route({ target: { kind: "published" }, needsPublishedBase: true })] }],
    ["an unknown target", { routes: [route({ target: { kind: "head" } as never })] }],
    ["an unknown method", { routes: [route({ method: "PUT" as never })] }],
    ["a context outside the core", { routes: [route({ context: { organization: "", surface: "public" } })] }],
    ["an unknown surface", { routes: [route({ context: { organization: "acme", surface: "site" as never } })] }],
    ["no preview policy", { policy: undefined as never }],
    ["no publication policy", { publicationPolicy: {} as never }],
    ["no session check", { verifySession: undefined as never }],
    ["no CSRF check", { csrf: {} as never }],
    ["no clock", { clock: {} as never }],
    ["a long authorization", { authorizationTtlMs: 30_001 }],
    ["no authorization time", { authorizationTtlMs: 0 }],
    ["prefixes that are not segments", { localePathPrefixes: ["/en"] }],
  ])("rejects %s with a TypeError", (_name, overrides) => {
    expect(create(overrides)).toThrow(TypeError)
  })

  it.each(["//preview.example.com:4443/preview", "//preview.example.com/preview", ".evil.example", "@evil.example", "//evil.example", "/\\evil.example", "", "preview", "/a//b", "/a?b", "/a#b", "/a@b", "/a\tb"])("rejects the route path %j", path => {
    expect(create({ routes: [route({ path })] })).toThrow(TypeError)
  })

  it("accepts a host with only published routes, only GET, and GET and POST of one path", () => {
    expect(create({ routes: [route({ target: { kind: "published" } })] })).not.toThrow()
    expect(create({ routes: [route(), route({ method: "POST", target: { kind: "published" } })] })).not.toThrow()
  })

  it("copies the configuration, so later changes of the host objects have no effect", async () => {
    const routes = [route()]
    const { deps } = previewServer({ routes })
    const server = createPreviewServer(deps)
    routes[0] = route({ path: "/other" })
    expect(await server.authorize(get())).toMatchObject({ ok: true })
  })
})

describe("step 0: raw URL (C15)", () => {
  it.each<[string, unknown, string?]>([
    ["missing", undefined],
    ["not a string", 7],
    ["empty", ""],
    ["without a slash", `preview?morpheus_load=${LOAD}`],
    ["with an origin", `https://preview.example.com/preview?morpheus_load=${LOAD}`],
    ["with another host", `//evil.example/preview?morpheus_load=${LOAD}`],
    ["with a space", `/preview ?morpheus_load=${LOAD}`],
    ["with a control", `/preview\n?morpheus_load=${LOAD}`],
    ["with a fragment", `/preview?morpheus_load=${LOAD}#x`],
    ["with bad percent-encoding", `/%zz?morpheus_load=${LOAD}`],
    ["of another path", `/other?morpheus_load=${LOAD}`],
    ["without the correlation", "/preview"],
    ["with an empty query", "/preview?"],
    ["with an empty correlation", "/preview?morpheus_load="],
    ["with a short correlation", `/preview?morpheus_load=${LOAD.slice(1)}`],
    ["with a long correlation", `/preview?morpheus_load=${"a".repeat(44)}`],
    ["with an encoded correlation", `/preview?morpheus_load=%41${LOAD.slice(1)}`],
    ["with an encoded name", `/preview?morpheus%5Fload=${LOAD}`],
    ["with a repeated correlation", `/preview?morpheus_load=${LOAD}&morpheus_load=${LOAD}`],
    ["with another parameter", `/preview?morpheus_load=${LOAD}&theme=dark`],
    ["with a locale", "/preview?locale=es"],
    ["with an encoded locale", "/preview?%6cocale=es"],
  ])("refuses a GET %s before anything else", async (_name, rawUrl) => {
    const result = await refused(get({ rawUrl: rawUrl as string }), "preview.config-invalid")
    if (rawUrl !== undefined && String(rawUrl).endsWith(`morpheus_load=${LOAD}`)) return
    expect(result.resultNonce).toBeNull()
  })

  it.each(["/es/preview", "/pt-br/preview", "/PT-BR/preview", "/%65s/preview", "/site/es"])("refuses the declared locale segment in %s for GET and POST", async rawPath => {
    const path = decodeURIComponent(rawPath)
    const routes = [route({ path }), route({ path, method: "POST" })]
    const result = await refused(get({ path, rawUrl: `${rawPath}?morpheus_load=${LOAD}` }), "preview.config-invalid", { routes })
    // The correlation itself was valid, so the error page can answer the editor.
    expect(result.resultNonce).toBe(LOAD)
    expect((await refused(post({ path, rawUrl: rawPath }), "preview.config-invalid", { routes })).resultNonce).toBe(NONCE)
  })

  it.each(["/ui/preview", "/id/pages"])("keeps %s, whose two letters are not a declared locale", async path => {
    const server = previewServer({ routes: [route({ path })] })
    expect(await server.authorize(get({ path, rawUrl: `${path}?morpheus_load=${LOAD}` }))).toMatchObject({ ok: true })
  })

  it.each([`/preview?morpheus_load=${LOAD}`, "/preview?", "/preview?locale=es"])("refuses the POST query in %s", async rawUrl => {
    await refused(post({ rawUrl }), "preview.config-invalid")
  })
})

describe("step 1: route, body and Origin membership (C15)", () => {
  it("needs exactly one trusted route for the method and path", async () => {
    await refused(get({ path: "/other", rawUrl: `/other?morpheus_load=${LOAD}` }), "preview.origin-rejected")
    await refused(post(), "preview.origin-rejected", { routes: [route()] })
  })

  it.each([{}, { locale: "es" }, null, "locale=es"])("refuses a GET with the body %j before the session", async body => {
    await refused(get({ body: body as never }), "preview.config-invalid")
  })

  it.each<[string, unknown]>([
    ["missing", undefined],
    ["a string", "nonce"],
    ["an array", [NONCE]],
    ["without a nonce", {}],
    ["with a short nonce", { nonce: "short" }],
    ["with a malformed nonce", { nonce: `${NONCE}=` }],
    ["with an unknown field", { nonce: NONCE, target: { kind: "published" } }],
    ["with reads", { nonce: NONCE, reads: ["published"] }],
    ["with compare", { nonce: NONCE, compare: true }],
    ["with an unknown theme", { nonce: NONCE, theme: "inherit" }],
    ["with an unknown motion", { nonce: NONCE, motion: "system" }],
    ["with a locale that is not text", { nonce: NONCE, locale: 1 }],
    ["with a configuration the host could not parse", { nonce: NONCE, config: "{broken" }],
    ["with a configuration array", { nonce: NONCE, config: [] }],
    ["with a null configuration", { nonce: NONCE, config: null }],
    ["with a function inside", { nonce: NONCE, config: { a: () => 1 } }],
    ["with undefined inside", { nonce: NONCE, config: { a: undefined } }],
    ["with a class instance", { nonce: NONCE, config: new Date() }],
    ["with a number JSON cannot carry", { nonce: NONCE, config: { a: Number.NaN } }],
  ])("refuses a POST body %s before the session", async (_name, body) => {
    await refused(post({ body: body as never }), "preview.config-invalid")
  })

  it("refuses a circular or very deep configuration without overflowing", async () => {
    const circular: Record<string, unknown> = {}
    circular.self = circular
    await refused(post({}, { config: circular }), "preview.config-invalid")
    let deep: unknown = 1
    for (let index = 0; index < 20_000; index++) deep = { deep }
    await refused(post({}, { config: deep }), "preview.config-invalid")
  })

  it("refuses a configuration on a published route and answers with the pending nonce", async () => {
    const routes = [route({ method: "POST", target: { kind: "published" } })]
    expect((await refused(post({}, { config: { ...profiles } }), "preview.config-invalid", { routes })).resultNonce).toBe(NONCE)
  })

  it.each<[string, PreviewServerRequest]>([
    ["a POST without Origin", (({ origin: _origin, ...request }) => request)(post())],
    ["a POST from the preview", post({ origin: PREVIEW })],
    ["a POST from elsewhere", post({ origin: "https://evil.example" })],
    ["a POST with a null Origin", post({ origin: "null" })],
    ["a GET from elsewhere", get({ origin: "https://evil.example" })],
    ["a GET with a null Origin", get({ origin: "null" })],
  ])("refuses %s before the session", async (_name, request) => {
    await refused(request, "preview.origin-rejected")
  })
})

describe("step 2: verified session (C15, round 19 item 5)", () => {
  it.each<[string, unknown]>([
    ["expired", { status: "expired" }],
    ["denied", { status: "denied" }],
    ["missing", undefined],
    ["malformed", { status: "valid" }],
    ["without an actor", valid({ actor: "" })],
    ["without a session ID", valid({ sessionId: undefined as never })],
    ["of an editor outside the list", valid({ editorOrigin: "https://evil.example" })],
    ["whose locale has no catalog", valid({ locale: "fr" })],
    ["with an unknown theme", valid({ previewTheme: "inherit" as never })],
    ["without motion", valid({ previewMotion: undefined as never })],
    ["of another organization", valid({ context: { organization: "globex", surface: "public" } })],
    ["of another surface", valid({ context: { organization: "acme", surface: "admin" } })],
  ])("refuses a session %s before CSRF, policy and reads", async (_name, session) => {
    for (const request of [get(), post()]) {
      const calls: string[] = []
      const server = previewServer({ verifySession: async () => { calls.push("session"); return session as PreviewSessionResolution } })
      const result = await server.authorize(request)
      expect(result).toEqual({ ok: false, error: { code: "preview.session-invalid" }, resultNonce: request.method === "GET" ? LOAD : NONCE, embedOrigin: EDITOR })
      expect(calls).toEqual(["session"])
      expect(server.calls).toEqual([])
    }
  })

  it("treats a failing session check as invalid without its message", async () => {
    const server = previewServer({ verifySession: async () => { throw new Error("secret-cookie-value") } })
    const result = await server.authorize(get())
    expect(result).toMatchObject({ ok: false, error: { code: "preview.session-invalid" } })
    expect(JSON.stringify(result)).not.toContain("secret-cookie-value")
  })

  it("passes the context of the matched route and the opaque credential, never client values", async () => {
    const seen: unknown[] = []
    const admin = { organization: "acme", surface: "admin" } as const
    const server = previewServer({
      routes: [route(), route({ path: "/admin", context: admin })],
      verifySession: async request => {
        seen.push([request.expectedContext, request.credential])
        // One cookie, two contexts: the host resolves a different session for each.
        return valid({ context: request.expectedContext, sessionId: `preview-${request.expectedContext.surface}` })
      },
    })
    const first = authorized(await server.authorize(get()))
    const second = authorized(await server.authorize(get({ path: "/admin", rawUrl: `/admin?morpheus_load=${LOAD}`, expectedContext: { organization: "globex", surface: "public" } } as never)))
    expect(seen).toEqual([[previewSession.context, "cookie"], [admin, "cookie"]])
    expect([first.session.sessionId, second.session.sessionId]).toEqual(["preview-public", "preview-admin"])
    expect(JSON.stringify([first, second])).not.toContain("cookie")
  })

  it("requires the exact Origin of the session after verifying it", async () => {
    const options = { allowedEditorOrigins: [EDITOR, OTHER_EDITOR] }
    for (const request of [post({ origin: OTHER_EDITOR, csrfToken: "wrong" }), get({ origin: OTHER_EDITOR })]) {
      const result = await refused(request, "preview.origin-rejected", options, ["session"])
      expect(result.embedOrigin).toBe(EDITOR)
    }
    for (const origin of [EDITOR, PREVIEW]) {
      expect(await previewServer(options).authorize(get({ origin }))).toMatchObject({ ok: true })
    }
  })

  it("offers a trusted origin to the error page only when it is unambiguous", async () => {
    const expired = { session: { status: "expired" } as const }
    const request = get({ origin: EDITOR })
    expect(await previewServer(expired).authorize(request)).toMatchObject({ embedOrigin: EDITOR, resultNonce: LOAD })
    expect(await previewServer({ ...expired, allowedEditorOrigins: [EDITOR, OTHER_EDITOR] }).authorize(request)).toMatchObject({ embedOrigin: null, resultNonce: LOAD })
  })
})

describe("steps 3 to 8: CSRF, locale and policies (C15, C16)", () => {
  it("binds the CSRF token to organization, surface, actor and session", async () => {
    const issued = JSON.stringify([previewSession.context.organization, previewSession.context.surface, previewSession.actor, previewSession.sessionId])
    const csrf = {
      verify: async ({ token, session }: { token: string; session: VerifiedPreviewSession }) => token === TOKEN
        && JSON.stringify([session.context.organization, session.context.surface, session.actor, session.sessionId]) === issued,
    }
    expect(await previewServer({ csrf }).authorize(post())).toMatchObject({ ok: true })
    const other = { organization: "acme", surface: "admin" } as const
    for (const [session, routes] of [
      [valid({ actor: "bia" }), [route({ method: "POST" })]],
      [valid({ sessionId: "preview-2" }), [route({ method: "POST" })]],
      [valid({ context: other }), [route({ method: "POST", context: other })]],
    ] as const) {
      expect(await previewServer({ csrf, session, routes }).authorize(post())).toMatchObject({ ok: false, error: { code: "preview.csrf-invalid" } })
    }
  })

  it.each([undefined, "", "short", `${TOKEN}=`, "a".repeat(44)])("refuses the CSRF token %j without asking the host", async csrfToken => {
    await refused(post({ csrfToken: csrfToken as string }), "preview.csrf-invalid", {}, ["session"])
  })

  it("accepts only an explicit true from the CSRF check and treats a failure as a refusal", async () => {
    for (const verify of [async () => 1 as never, async () => { throw new Error("down") }]) {
      expect(await previewServer({ csrf: { verify } }).authorize(post())).toMatchObject({ ok: false, error: { code: "preview.csrf-invalid" } })
    }
    const server = previewServer()
    await server.authorize(get())
    expect(server.calls).not.toContain("csrf")
  })

  it("validates the locale of a POST against the session catalogs before any policy", async () => {
    await refused(post({}, { locale: "fr" }), "preview.locale-unavailable", {}, ["session", "csrf"])
    expect(authorized(await previewServer().authorize(post({}, { locale: "es" })))).toMatchObject({ locale: "es", explicitLocale: true })
    expect(authorized(await previewServer().authorize(post()))).toMatchObject({ locale: "en", explicitLocale: false })
    expect(validatePreviewLocale({ session: previewSession, locale: "fr" })).toEqual({ ok: false, error: { code: "preview.locale-unavailable" } })
    expect(validatePreviewLocale({ session: previewSession })).toEqual({ ok: true, locale: "en" })
  })

  it("derives the reads from the trusted route only", () => {
    expect(planPreviewReads(route())).toEqual({ target: { kind: "draft" }, reads: ["draft"], compare: false })
    expect(planPreviewReads(route({ needsPublishedBase: true })).reads).toEqual(["draft", "published"])
    expect(planPreviewReads(route({ compare: true })).reads).toEqual(["draft", "published"])
    expect(planPreviewReads(route({ target: { kind: "published" } })).reads).toEqual(["published"])
    expect(planPreviewReads(route({ target: { kind: "published" }, compare: true })).reads).toEqual(["draft", "published"])
  })

  it.each<[string, ServerOptions, PreviewErrorCode, string[]]>([
    ["draft", {}, "preview.unauthorized", ["session", "preview.render", "draft.read"]],
    ["draft with a base", { routes: [route({ needsPublishedBase: true })] }, "preview.unauthorized", ["session", "preview.render", "draft.read", "published.read"]],
    ["published", { routes: [route({ target: { kind: "published" } })] }, "preview.unauthorized", ["session", "preview.render", "published.read"]],
    ["comparison", { routes: [route({ compare: true })] }, "preview.unauthorized", ["session", "preview.render", "compare", "draft.read", "published.read"]],
  ])("asks exactly the policies of a %s route, in order, denied by default", async (_name, options, code, calls) => {
    const server = previewServer(options)
    expect(await server.authorize(get())).toMatchObject({ ok: true })
    expect(server.calls).toEqual(calls)
    await refused(get(), code, { ...options, render: false }, ["session", "preview.render"])
    for (const action of calls.slice(2)) {
      const denied = action === "compare" ? "preview.compare-denied" : "preview.read-denied"
      await refused(get(), denied, { ...options, deny: [action as never] }, calls.slice(0, calls.indexOf(action) + 1))
    }
  })

  it.each([undefined, null, {}, { allowed: "yes" }, { allowed: 1 }])("treats the policy answer %j as a refusal", async answer => {
    const authorize = async () => answer as never
    expect(await previewServer({ policy: { authorize } }).authorize(get())).toMatchObject({ error: { code: "preview.unauthorized" } })
    expect(await previewServer({ publicationPolicy: { authorize } }).authorize(get())).toMatchObject({ error: { code: "preview.read-denied" } })
  })

  it("treats a failing policy as a refusal without its message", async () => {
    const authorize = async () => { throw new Error("database password") }
    const result = await previewServer({ policy: { authorize } }).authorize(get())
    expect(result).toMatchObject({ error: { code: "preview.unauthorized" } })
    expect(JSON.stringify(result)).not.toContain("password")
  })
})

describe("single precedence with simultaneous failures (C15)", () => {
  const denied: ServerOptions = { session: { status: "denied" } }
  const two = { allowedEditorOrigins: [EDITOR, OTHER_EDITOR] }
  const published = [route({ method: "POST", target: { kind: "published" } })]
  const compare = [route({ method: "POST", compare: true })]
  it.each<[string, PreviewServerRequest, PreviewErrorCode, ServerOptions, string[]]>([
    ["raw URL, route, session", get({ path: "/x", rawUrl: "/x" }), "preview.config-invalid", denied, []],
    ["route, Origin, session", get({ path: "/x", rawUrl: `/x?morpheus_load=${LOAD}`, origin: "https://evil.example" }), "preview.origin-rejected", denied, []],
    ["published configuration, Origin, session", post({ origin: "https://evil.example" }, { config: {} }), "preview.config-invalid", { ...denied, routes: published }, []],
    ["GET body, Origin, session", get({ body: {}, origin: "https://evil.example" }), "preview.config-invalid", denied, []],
    ["nonce, Origin, session", post({ origin: "https://evil.example" }, { nonce: "x" }), "preview.config-invalid", denied, []],
    ["theme, session, CSRF", post({ csrfToken: "x" }, { theme: "x" }), "preview.config-invalid", denied, []],
    ["Origin membership, session, CSRF", post({ origin: "https://evil.example", csrfToken: "x" }), "preview.origin-rejected", denied, []],
    ["another allowed Origin, session", post({ origin: OTHER_EDITOR }), "preview.session-invalid", { ...denied, ...two }, ["session"]],
    ["session, CSRF", post({ csrfToken: "x" }), "preview.session-invalid", denied, ["session"]],
    ["exact Origin, CSRF", post({ origin: OTHER_EDITOR, csrfToken: "x" }), "preview.origin-rejected", two, ["session"]],
    ["CSRF, locale, policy", post({ csrfToken: "x" }, { locale: "fr" }), "preview.csrf-invalid", { render: false }, ["session"]],
    ["locale, policy, read", post({}, { locale: "fr" }), "preview.locale-unavailable", { render: false, deny: ["draft.read"] }, ["session", "csrf"]],
    ["render, compare, read", post(), "preview.unauthorized", { routes: compare, render: false, deny: ["compare", "draft.read"] }, ["session", "csrf", "preview.render"]],
    ["compare, read", post(), "preview.compare-denied", { routes: compare, deny: ["compare", "draft.read"] }, ["session", "csrf", "preview.render", "compare"]],
  ])("%s", async (_name, request, code, options, calls) => {
    await refused(request, code, options, calls)
  })
})

describe("authorization result", () => {
  it("returns the plan, the effective theme and motion and an isolated copy of the body", async () => {
    const config = structuredClone(profiles) as unknown as Record<string, unknown>
    const request = post({}, { config, theme: "dark", motion: "reduced", locale: "es" })
    const auth = authorized(await previewServer().authorize(request))
    expect(auth).toMatchObject({
      method: "POST", target: { kind: "draft" }, reads: ["draft"], compare: false, embedOrigin: EDITOR,
      locale: "es", theme: "dark", motion: "reduced", resultNonce: NONCE, session: previewSession,
    })
    config.activePattern = "product"
    expect(auth.body?.config).toEqual(profiles)
    expect(Object.isFrozen(auth) && Object.isFrozen(auth.body) && Object.isFrozen((auth.body?.config as { identity: object }).identity)).toBe(true)
  })

  it("keeps the theme and motion of the session when the request has none, including system", async () => {
    expect(authorized(await previewServer().authorize(get()))).toMatchObject({ method: "GET", theme: "system", motion: "full", resultNonce: LOAD, body: undefined })
    expect(authorized(await previewServer({ session: valid({ previewTheme: "dark", previewMotion: "reduced" }) }).authorize(post()))).toMatchObject({ theme: "dark", motion: "reduced" })
    expect(authorized(await previewServer().authorize(post({}, { theme: "system" })))).toMatchObject({ theme: "system" })
  })
})
