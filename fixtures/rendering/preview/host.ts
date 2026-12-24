// Reference host of the preview, on plain Node HTTP: administration and preview are two origins with
// their own sessions and cookies. It exists to exercise the public API in real browsers.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { readFileSync } from "node:fs"
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http"
import { createRequire } from "node:module"
import { dirname, extname, join, normalize } from "node:path"
import { fileURLToPath } from "node:url"
import type { DesignConfig, DesignContext, DesignManifest } from "@alfredo-petri/morpheus/core"
import { referenceManifest } from "@alfredo-petri/morpheus/core"
import { toCssText, toCssVariables } from "@alfredo-petri/morpheus/css"
import type { EditorPreviewBinding } from "@alfredo-petri/morpheus/preview"
import type { PreviewRoute, PreviewServerRequest, VerifiedPreviewSession } from "@alfredo-petri/morpheus/preview/server"
import { createPreviewServer, loadPreview, renderPreviewBootstrap } from "@alfredo-petri/morpheus/preview/server"
import { createDesignPublication, createInMemoryDesignRepository } from "@alfredo-petri/morpheus/publication"
import { createEditorSession, type EditorSession, type EditorState, type ResolvedEditorPreferences, type ToolCatalogEntry } from "@alfredo-petri/morpheus/editor"
import { capabilities, config as baseConfig } from "../src/lib/design.ts"

const dist = dirname(dirname(fileURLToPath(import.meta.resolve("@alfredo-petri/morpheus/preview/client"))))
const zod = dirname(createRequire(join(dist, "index.js")).resolve("zod"))
const MAX_BODY = 256 * 1024
const DENY = { published: "published.read", draft: "draft.read" } as const

export interface HostOptions {
  readonly editorOrigins?: readonly string[]
  readonly previewOrigin?: string
  readonly registrableDomain?: string
  readonly development?: boolean
  readonly sameSite?: "Lax" | "Strict"
  readonly csrfField?: string
  readonly previewTheme?: VerifiedPreviewSession["previewTheme"]
  readonly previewMotion?: VerifiedPreviewSession["previewMotion"]
  readonly invalidPublished?: boolean
  /** Start with no stored draft or head; the editor session receives an initial config only. */
  readonly empty?: boolean
}

export interface LoggedRequest {
  readonly site: "editor" | "preview"
  readonly method: string
  readonly url: string
  readonly origin: string | undefined
  readonly referer: string | undefined
  readonly cookie: string
  readonly status: () => number
}

interface EditorTab {
  readonly adminId: string
  readonly sessionId: string
  readonly tabId: string
  readonly csrf: string
  readonly createdAt: number
  readonly session: EditorSession
  seq: number
  lastState: unknown
  lastPreferences: unknown
  envelope?: SnapshotEnvelope
  readonly subscribers: Set<ServerResponse>
  closed: boolean
}

interface SnapshotEnvelope {
  readonly sequence: number
  readonly state: EditorState
  readonly preferences: ResolvedEditorPreferences
  readonly manifest?: DesignManifest
  readonly toolCatalog: { readonly entries: readonly ToolCatalogEntry[] }
}

export const context: DesignContext = { organization: "acme", surface: "public" }
export const published: DesignConfig = baseConfig
/** The stored draft differs from the head in the pattern and the brand color. */
export const draft: DesignConfig = { ...baseConfig, activePattern: "product", identity: { ...baseConfig.identity, brand: { l: 0.55, c: 0.15, h: 20 } } }

export async function createHost(options: HostOptions = {}) {
  const {
    editorOrigins = ["https://editor.example.com:5173"], previewOrigin = "https://preview.example.com:4443", registrableDomain = "example.com",
    sameSite = "Lax", csrfField = "csrf",
  } = options
  const clock = { now: () => new Date() }
  const reads: string[] = []
  const log: LoggedRequest[] = []
  const rawRepository = createInMemoryDesignRepository()
  const invalidHeadConfig: DesignConfig = { ...baseConfig, patterns: { editorial: "0.9.0", product: "0.9.0" } }
  let headInvalid = false
  const repository = options.invalidPublished
    ? {
      ...rawRepository,
      head: async (forContext: DesignContext) => {
        const head = await rawRepository.head(forContext)
        return head && headInvalid ? { ...head, config: invalidHeadConfig } : head
      },
      commitPublication: async (forContext: DesignContext, input: Parameters<typeof rawRepository.commitPublication>[1]) => {
        const committed = await rawRepository.commitPublication(forContext, input)
        if (committed.ok) headInvalid = false
        return committed
      },
    }
    : rawRepository
  const publicationPolicy = { authorize: async () => ({ allowed: true }) }
  const publication = createDesignPublication({
    repository: {
      ...repository,
      draft: value => { reads.push(DENY.draft); return repository.draft(value) },
      head: value => { reads.push(DENY.published); return repository.head(value) },
    },
    policy: publicationPolicy, clock, manifest: referenceManifest, events: { deliver: async () => {} },
  })
  const actor = "editor-7"
  if (!options.empty) {
    const first = await publication.saveDraft({ context, actor, config: published, expectedDraftVersion: null })
    if (!first.ok) throw new Error(first.error.code)
    const head = await publication.publish({ context, actor, capabilities, expectedHead: null, expectedDraftVersion: first.value.draftVersion })
    if (!head.ok) throw new Error(head.error.code)
    const second = await publication.saveDraft({ context, actor, config: draft, expectedDraftVersion: first.value.draftVersion + 1 })
    if (!second.ok) throw new Error(second.error.code)
    if (options.invalidPublished) headInvalid = true
  }

  // Administrative sessions and the preview sessions they opened. Ending the first ends the second.
  const admins = new Map<string, { readonly actor: string; readonly editorOrigin: string }>()
  const previews = new Map<string, { readonly admin: string; readonly sessionId: string; readonly context: DesignContext }>()
  const tabs = new Map<string, EditorTab>()
  const confirmationConsumed = new Map<string, number>()
  const hmacSecret = `hex:${randomBytes(32).toString("hex")}`
  const confirmationStore = {
    consume: async (key: string, { expiresAt, now }: { readonly expiresAt: Date; readonly now: Date }): Promise<boolean> => {
      const stored = confirmationConsumed.get(key)
      if (stored !== undefined) return false
      if (now.getTime() >= expiresAt.getTime()) return false
      confirmationConsumed.set(key, expiresAt.getTime())
      return true
    },
  }
  const tickets = new Map<string, string>()
  const locales = new Map<string, string>()
  const secret = randomBytes(32)
  const random = () => randomBytes(24).toString("base64url")
  const ownerKey = (owner: { organization: string; surface: string; actor: string; sessionId: string }) =>
    JSON.stringify([owner.organization, owner.surface, owner.actor, owner.sessionId])
  const csrfToken = (owner: { actor: string; sessionId: string }) =>
    createHmac("sha256", secret).update(ownerKey({ ...context, ...owner })).digest("base64url")

  const adminToken = (id: string) => createHmac("sha256", secret).update(`admin ${id}`).digest("base64url")
  const same = (sent: string, expected: string) => sent.length === expected.length && timingSafeEqual(Buffer.from(sent), Buffer.from(expected))

  const draftRoute = { path: "/preview", context, target: { kind: "draft" }, needsPublishedBase: false, compare: false } as const
  const publishedRoute = { path: "/published", context, target: { kind: "published" }, needsPublishedBase: false, compare: false } as const
  const routes: PreviewRoute[] = [
    { ...draftRoute, method: "GET" }, { ...draftRoute, method: "POST" },
    { ...publishedRoute, method: "GET" }, { ...publishedRoute, method: "POST" },
    { ...draftRoute, path: "/other", context: { organization: "globex", surface: "public" }, method: "GET" },
    { ...draftRoute, path: "/compare", compare: true, method: "GET" }, { ...draftRoute, path: "/compare", compare: true, method: "POST" },
  ]
  const policy = { authorize: async () => ({ allowed: true }) }
  const server = createPreviewServer({
    previewOrigin, allowedEditorOrigins: editorOrigins, registrableDomain, clock, routes, policy, publicationPolicy,
    ...(options.development === undefined ? {} : { development: options.development }),
    localePathPrefixes: ["en", "pt-br", "es"],
    verifySession: async ({ credential }) => {
      const session = previews.get(String(credential))
      const admin = session && admins.get(session.admin)
      if (!session || !admin) return { status: "expired" }
      const owner = { actor: admin.actor, sessionId: session.sessionId }
      const editorTab = [...tabs.values()]
        .filter(tab => tab.adminId === session.admin && !tab.closed)
        .sort((left, right) => right.createdAt - left.createdAt)[0]
      const editorPreferences = editorTab?.session.preferences()
      const storeLocale = locales.get(ownerKey({ ...session.context, ...owner }))
      return {
        status: "valid",
        session: {
          // The context stored with the session: the server compares it with the one of the route.
          ...owner, context: session.context, editorOrigin: admin.editorOrigin,
          locale: storeLocale ?? editorPreferences?.locale ?? "en",
          availableLocales: editorPreferences?.availableLocales ?? ["en", "pt-BR", "es"],
          previewTheme: options.previewTheme ?? editorPreferences?.effective.previewTheme ?? "system",
          previewMotion: options.previewMotion ?? editorPreferences?.effective.previewMotion ?? "full",
        },
      }
    },
    csrf: {
      verify: async ({ token, session }) => {
        const [sent, expected] = [Buffer.from(token), Buffer.from(csrfToken(session))]
        return sent.length === expected.length && timingSafeEqual(sent, expected)
      },
    },
  })

  const cookies = (request: IncomingMessage) => Object.fromEntries((request.headers.cookie ?? "").split("; ").filter(Boolean).map(pair => {
    const at = pair.indexOf("=")
    return [pair.slice(0, at), pair.slice(at + 1)]
  }))
  const setCookie = (name: string, value: string) => `__Host-${name}=${value}; Secure; Path=/; HttpOnly; SameSite=${sameSite}`

  async function readForm(request: IncomingMessage): Promise<URLSearchParams | null> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of request as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size > MAX_BODY) return null
      chunks.push(chunk)
    }
    return new URLSearchParams(Buffer.concat(chunks).toString("utf8"))
  }

  function asset(path: string, response: ServerResponse): boolean {
    const astroBase = join(import.meta.dirname, "..", "dist", "_astro")
    const [base, file] = path.startsWith("/lib/morpheus/") ? [dist, path.slice(14)]
      : path.startsWith("/lib/zod/") ? [zod, path.slice(9)]
        : path.startsWith("/_astro/") ? [astroBase, path.slice(8)]
          : /^\/[a-z-]+\.js$/.test(path) ? [join(import.meta.dirname, "pages"), path.slice(1)] : [null, ""]
    if (base === null || !/^[A-Za-z0-9._/-]+$/.test(file) || file.includes("..")) return false
    const type = extname(file) === ".js" ? "text/javascript" : extname(file) === ".css" ? "text/css" : null
    if (type === null || normalize(file).startsWith("..")) return false
    response.writeHead(200, { "content-type": type, "cache-control": "max-age=3600" }).end(readFileSync(join(base, file)))
    return true
  }
  const importMap = JSON.stringify({
    imports: {
      zod: "/lib/zod/index.js",
      "@alfredo-petri/morpheus/core": "/lib/morpheus/core/index.js",
      "@alfredo-petri/morpheus/css": "/lib/morpheus/css/index.js",
      "@alfredo-petri/morpheus/preview/client": "/lib/morpheus/preview/client.js",
    },
  })

  /** Answers that carry no page of the preview, as a proxy in front of a server that is down. */
  let mute = 0

  async function previewPage(request: IncomingMessage, response: ServerResponse, url: URL) {
    if (mute > 0 && url.pathname !== "/favicon.ico") {
      mute--
      response.writeHead(502, { "content-type": "text/html", "cache-control": "no-store" }).end("<!doctype html><title>Bad gateway</title>")
      return
    }
    const method = request.method === "POST" ? "POST" : "GET"
    const form = method === "POST" ? await readForm(request) : undefined
    if (form === null) { response.writeHead(413).end(); return }
    let config: unknown
    const text = form?.get("config")
    if (typeof text === "string") {
      // Text that is not JSON stays text, and authorize refuses it as a configuration.
      try { config = JSON.parse(text) } catch { config = text }
    }
    const optional = (name: string) => form?.has(name) ? { [name]: form.get(name) } : {}
    const { origin } = request.headers
    const auth = await server.authorize({
      method,
      path: decodeURIComponent(url.pathname),
      rawUrl: request.url ?? "",
      ...(origin === undefined ? {} : { origin }),
      ...(form ? {
        csrfToken: form.get(csrfField) ?? "",
        body: { ...(config === undefined ? {} : { config }), ...optional("locale"), ...optional("theme"), ...optional("motion"), ...optional("nonce") },
      } : {}),
      credential: cookies(request)["__Host-preview"],
    } as PreviewServerRequest)
    const loaded = auth.ok ? await loadPreview(auth, {
      publication, policy, publicationPolicy, capabilities, manifest: referenceManifest, clock,
      localeStore: { saveLocale: async ({ key, locale }) => { locales.set(ownerKey(key), locale) } },
    }) : auth
    const { resultNonce, embedOrigin } = auth
    const cspNonce = random()
    const bootstrap = resultNonce !== null && embedOrigin !== null
      ? renderPreviewBootstrap({ resultNonce, status: loaded.ok ? "ready" : { error: { code: loaded.error.code } }, cspNonce })
      : ""
    const { theme, motion, locale } = loaded.ok ? loaded.value : { theme: "system", motion: "reduced", locale: "en" }
    const css = loaded.ok ? toCssText(toCssVariables(loaded.value.resolution), {
      surface: '[data-site="acme"]',
      dark: theme === "system" ? { media: { prefersColorScheme: "dark" } } : ":where(.dark) &",
      reducedMotion: { selector: '[data-morpheus-motion="reduced"]' },
    }) : ""
    const sections = loaded.ok
      ? loaded.value.resolution.sections.map(section => `<section data-section="${section.id}" data-variant="${section.variant}">${section.id}</section>`).join("")
      : `<p id="failure">${loaded.error.code}</p>`
    const comparison = loaded.ok && loaded.value.comparison?.ok ? `<output id="changes">${loaded.value.comparison.changes.map(change => change.path.join(".")).join(",")}</output>` : ""
    response.writeHead(loaded.ok ? 200 : loaded.error.code === "preview.session-invalid" ? 401 : 403, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; script-src 'nonce-${cspNonce}' 'self'; style-src 'nonce-${cspNonce}'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors ${embedOrigin ?? editorOrigins.join(" ")}`,
      "cache-control": "private, no-store",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
    }).end(`<!doctype html>
<html lang="${locale}" data-morpheus-theme="${theme}"${theme === "dark" ? ' class="dark"' : ""} data-morpheus-motion="${motion}">
<head><meta charset="utf-8"><title>Preview</title>
<style nonce="${cspNonce}">${css}
body { background: var(--morpheus-color-background, #fff); color: var(--morpheus-color-text, #000); }
#moving { transition: opacity var(--morpheus-duration, 0ms); max-width: var(--morpheus-control-reading-width, none); }</style>
${bootstrap}
<script nonce="${cspNonce}" type="importmap">${importMap}</script>
</head>
<body data-site="acme" data-editor-origin="${embedOrigin ?? editorOrigins[0]}"><main>${sections}${comparison}<div id="moving">moving</div><button id="inside" type="button">Inside</button></main>
<script nonce="${cspNonce}">{ const style = getComputedStyle(document.body); window.firstPaint = { background: style.backgroundColor, duration: getComputedStyle(document.getElementById("moving")).transitionDuration } }</script>
<script nonce="${cspNonce}" type="module" src="/preview-page.js"></script></body></html>`)
  }

  function captureTab(tab: EditorTab): SnapshotEnvelope {
    const state = tab.session.state()
    const preferences = tab.session.preferences()
    if (tab.envelope && state === tab.lastState && preferences === tab.lastPreferences) return tab.envelope
    tab.lastState = state
    tab.lastPreferences = preferences
    const envelope: SnapshotEnvelope = {
      sequence: ++tab.seq,
      state,
      preferences,
      manifest: referenceManifest,
      toolCatalog: { entries: tab.session.toolCatalog().entries },
    }
    tab.envelope = envelope
    const line = `data: ${JSON.stringify({ envelope })}\n\n`
    for (const subscriber of [...tab.subscribers]) {
      try { subscriber.write(line) } catch { tab.subscribers.delete(subscriber) }
    }
    return envelope
  }

  function closeTab(tab: EditorTab): void {
    if (tab.closed) return
    tab.closed = true
    tabs.delete(tab.tabId)
    for (const subscriber of [...tab.subscribers]) {
      try { subscriber.end() } catch { /* already closed */ }
    }
    tab.subscribers.clear()
  }

  function expiredResult(op: string, args: unknown): unknown {
    if (op === "execute") {
      const command = typeof (args as { command?: unknown } | null)?.command === "string" ? (args as { command: string }).command : ""
      return { ok: false, command, error: { code: "editor.session-expired", reason: { writeDelivered: false } } }
    }
    if (op === "updatePreferences" || op === "updateSystemReducedMotion" || op === "updateInheritedTheme") {
      return { ok: false, error: { code: "editor.session-expired", reason: { writeDelivered: false } } }
    }
    if (op === "requestLeave" || op === "dispose") {
      return { status: "expired", reason: { writeDelivered: false } }
    }
    return { ok: false, error: { code: "editor.session-expired", reason: { writeDelivered: false } } }
  }

  function transportHeaders(request: IncomingMessage): { tabId: string; sessionRef: string; csrf: string } {
    const single = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? "" : value ?? ""
    return {
      tabId: single(request.headers["x-morpheus-tab-id"]),
      sessionRef: single(request.headers["x-morpheus-session-ref"]),
      csrf: single(request.headers["x-morpheus-csrf"]),
    }
  }

  function authorizedTab(request: IncomingMessage, adminId: string): EditorTab | null {
    const admin = admins.get(adminId)
    if (!admin) return null
    const { tabId, sessionRef, csrf } = transportHeaders(request)
    const tab = tabs.get(tabId)
    if (!tab || tab.closed || tab.adminId !== adminId || tab.sessionId !== sessionRef || tab.csrf !== csrf) return null
    const origin = request.headers.origin
    if (origin !== undefined && origin !== admin.editorOrigin) return null
    return tab
  }

  async function readBodyJson(request: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of request as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size > MAX_BODY) return undefined
      chunks.push(chunk)
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown
    } catch {
      return undefined
    }
  }
  async function editorRpc(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const adminId = cookies(request)["__Host-admin"] ?? ""
    const parsed = await readBodyJson(request)
    if (!parsed || typeof parsed !== "object") { response.writeHead(400).end(); return }
    const { op, args } = parsed as { op?: unknown; args?: unknown }
    if (typeof op !== "string") { response.writeHead(400).end(); return }
    const tab = authorizedTab(request, adminId)
    if (!tab) {
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
        .end(JSON.stringify({ ok: false, result: expiredResult(op, args) }))
      return
    }
    const reply = (result: unknown, envelope?: SnapshotEnvelope) => {
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
        .end(JSON.stringify({ ok: true, result, ...(envelope ? { envelope } : {}) }))
    }
    const value = (args && typeof args === "object" ? args : {}) as Record<string, unknown>
    if (op === "snapshot") {
      reply(null, captureTab(tab))
      return
    }
    if (op === "execute") {
      const result = await tab.session.execute(String(value.command ?? ""), value.input, value.envelope as never)
      reply(result, captureTab(tab))
      return
    }
    if (op === "updatePreferences") {
      const result = await tab.session.updatePreferences((value.patch ?? {}) as never)
      reply(result, captureTab(tab))
      return
    }
    if (op === "updateSystemReducedMotion") {
      const result = await tab.session.updateSystemReducedMotion(Boolean(value.reduced))
      reply(result, captureTab(tab))
      return
    }
    if (op === "updateInheritedTheme") {
      const result = await tab.session.updateInheritedTheme(value.theme === "light" || value.theme === "dark" ? value.theme : null)
      reply(result, captureTab(tab))
      return
    }
    if (op === "requestLeave") {
      const result = await tab.session.requestLeave((value.request ?? { intent: "navigate" }) as never)
      reply(result, captureTab(tab))
      return
    }
    if (op === "dispose") {
      const confirmation = typeof value.confirmation === "string" ? value.confirmation : undefined
      const result = await tab.session.dispose(confirmation === undefined ? undefined : { confirmation })
      const envelope = captureTab(tab)
      if (result.status === "allowed" || result.status === "expired") closeTab(tab)
      reply(result, envelope)
      return
    }
    response.writeHead(400).end()
  }

  function editorEvents(request: IncomingMessage, response: ServerResponse): void {
    const adminId = cookies(request)["__Host-admin"] ?? ""
    const tab = authorizedTab(request, adminId)
    if (!tab) {
      response.writeHead(403, { "content-type": "application/json" }).end(JSON.stringify({ ok: false }))
      return
    }
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
    })
    const envelope = captureTab(tab)
    response.write(`data: ${JSON.stringify({ envelope })}\n\n`)
    tab.subscribers.add(response)
    request.on("close", () => { tab.subscribers.delete(response) })
  }

  async function editorMcp(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
    const adminId = cookies(request)["__Host-admin"] ?? ""
    const admin = admins.get(adminId)
    const parsed = await readBodyJson(request)
    if (!admin || !parsed || typeof parsed !== "object") { response.writeHead(400).end(); return }
    const origin = request.headers.origin
    if (origin !== undefined && origin !== admin.editorOrigin) { response.writeHead(403).end(); return }
    const { sessionRef, command, input, envelope } = parsed as Record<string, unknown>
    const tab = [...tabs.values()].find(candidate => candidate.adminId === adminId && candidate.sessionId === sessionRef && !candidate.closed)
    if (!tab) {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        ok: false, result: { ok: false, command: String(command ?? ""), error: { code: "editor.session-expired", reason: { writeDelivered: false } } },
      }))
      return
    }
    const result = await tab.session.execute(String(command ?? ""), input, envelope as never)
    captureTab(tab)
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, result }))
    void url
  }

  function editorPage(url: URL, response: ServerResponse, adminId: string) {
    const admin = admins.get(adminId)!
    const session = [...previews.values()].find(candidate => candidate.admin === adminId)!
    const binding: EditorPreviewBinding = {
      editorOrigin: admin.editorOrigin,
      previewOrigin,
      previewPaths: ["/preview", "/published", "/compare"],
      routeTargets: Object.fromEntries(routes.filter(route => route.path !== "/other").map(route => [`${route.method} ${route.path}`, route.target])),
      csrf: { field: csrfField, token: csrfToken({ actor: admin.actor, sessionId: session.sessionId }) },
      initial: { path: "/preview", target: { kind: "draft" } },
    }
    const nonce = random()
    const data = { binding, adminCsrf: adminToken(adminId), config: draft, capabilities, colorScheme: url.searchParams.get("scheme") ?? "light" }
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}' 'self'; style-src 'unsafe-inline'; frame-src ${previewOrigin}; form-action ${previewOrigin}; connect-src 'self'; base-uri 'none'`,
      "referrer-policy": url.searchParams.get("referrer") ?? "strict-origin-when-cross-origin",
      "cache-control": "private, no-store",
    }).end(`<!doctype html><html lang="en" style="color-scheme: ${data.colorScheme}"><head><meta charset="utf-8"><title>Editor</title>
<script nonce="${nonce}" type="importmap">${importMap}</script></head>
<body><button id="first" type="button">First control</button><div id="frame"></div>
<script nonce="${nonce}" type="application/json" id="data">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>
<script nonce="${nonce}" type="module" src="/editor-page.js"></script></body></html>`)
  }

  async function editorAppPage(url: URL, response: ServerResponse, adminId: string): Promise<void> {
    const admin = admins.get(adminId)
    if (!admin) { response.writeHead(302, { location: "/login" }).end(); return }
    const previewSession = [...previews.entries()].find(([, candidate]) => candidate.admin === adminId)
    if (!previewSession) { response.writeHead(409).end("preview session missing"); return }
    const [previewCookie, previewData] = previewSession
    const [tabId, sessionId, csrf] = [random(), random(), random()]
    const requestedLocale = url.searchParams.get("lang") ?? url.searchParams.get("locale")
    const requestedTheme = url.searchParams.get("theme")
    const requestedPreviewTheme = url.searchParams.get("previewTheme")
    const requestedPreviewMotion = url.searchParams.get("previewMotion")
    const preferences: NonNullable<Parameters<typeof createEditorSession>[0]["preferences"]> = {
      host: { locale: "en", previewWidths: [360, 768, 1280] },
      user: {
        ...(requestedLocale === "pt-BR" ? { locale: "pt-BR" } : {}),
        ...(requestedTheme === "light" || requestedTheme === "dark" || requestedTheme === "system" || requestedTheme === "inherit" ? { theme: requestedTheme } : {}),
        ...(requestedPreviewTheme === "editor" || requestedPreviewTheme === "light" || requestedPreviewTheme === "dark" || requestedPreviewTheme === "system" ? { previewTheme: requestedPreviewTheme } : {}),
        ...(requestedPreviewMotion === "editor" || requestedPreviewMotion === "full" || requestedPreviewMotion === "reduced" ? { previewMotion: requestedPreviewMotion } : {}),
      },
      lockedOptions: [],
    }
    const session = await createEditorSession({
      publication, policy: publicationPolicy, clock, context, actor: admin.actor, sessionId,
      capabilities, manifest: referenceManifest, preferences,
      ...(options.empty ? { initialConfig: draft } : {}),
      tools: { sensitive: { publish: true, restoreReplace: true, migrationLosses: true, presetReplace: true } },
      migrations: { patterns: [
        { pattern: "editorial", from: "0.9.0", to: "1.0.0", steps: [] },
        { pattern: "product", from: "0.9.0", to: "1.0.0", steps: [] },
        { pattern: "hybrid", from: "0.9.0", to: "1.0.0", steps: [] },
      ] },
      confirmation: { mode: "hmac", secret: hmacSecret, ttlMs: 120000, store: confirmationStore },
    })
    const tab: EditorTab = {
      adminId, sessionId, tabId, csrf, createdAt: Date.now() + tabs.size, session, seq: 0,
      lastState: undefined, lastPreferences: undefined, subscribers: new Set(), closed: false,
    }
    tabs.set(tabId, tab)
    session.subscribe(() => { if (!tab.closed) captureTab(tab) })
    const binding: EditorPreviewBinding = {
      editorOrigin: admin.editorOrigin,
      previewOrigin,
      previewPaths: ["/preview", "/published", "/compare"],
      routeTargets: Object.fromEntries(routes.filter(route => route.path !== "/other").map(route => [`${route.method} ${route.path}`, route.target])),
      csrf: { field: csrfField, token: csrfToken({ actor: admin.actor, sessionId: previewData.sessionId }) },
      initial: { path: url.searchParams.get("target") === "published" ? "/published" : "/preview", target: { kind: url.searchParams.get("target") === "published" ? "published" : "draft" } },
    }
    const proxy = {
      endpoint: "/editor/rpc",
      eventsEndpoint: "/editor/events",
      sessionRef: sessionId,
      tabId,
      csrf,
      localStorageKey: "morpheus-editor-preferences",
    }
    const data = { binding, proxy }
    const htmlPath = join(import.meta.dirname, "..", "dist", "editor-app", "index.html")
    let html = readFileSync(htmlPath, "utf8")
    html = html.replace('<div id="editor-root">', `<script type="application/json" id="editor-app-data">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script><div id="editor-root">`)
    html = html.replace('<html lang="en">', `<html lang="${requestedLocale === "pt-BR" ? "pt-BR" : "en"}">`)
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-src ${previewOrigin}; form-action ${previewOrigin}; connect-src 'self'; base-uri 'none'`,
      "referrer-policy": url.searchParams.get("referrer") ?? "strict-origin-when-cross-origin",
      "cache-control": "private, no-store",
    }).end(html)
    void previewCookie
  }

  const listener = (site: "editor" | "preview", origin: string, handle: (request: IncomingMessage, response: ServerResponse, url: URL) => unknown): RequestListener =>
    (request, response) => {
      const url = new URL(request.url ?? "/", origin)
      if (asset(url.pathname, response)) return
      log.push({
        site, method: request.method ?? "", url: request.url ?? "", origin: request.headers.origin, referer: request.headers.referer,
        cookie: request.headers.cookie ?? "", status: () => response.statusCode,
      })
      Promise.resolve(handle(request, response, url)).catch(error => {
        if (!response.headersSent) response.writeHead(500)
        response.end()
        console.error(error)
      })
    }

  /** Minimal page of an origin that only needs to send a form. */
  const blank = (_request: IncomingMessage, response: ServerResponse) => {
    response.writeHead(200, { "content-type": "text/html", "content-security-policy": `default-src 'none'; form-action 'self' ${previewOrigin} ${editorOrigins.join(" ")}` }).end("<!doctype html><title>Blank</title>")
  }
  const handlers: Record<string, RequestListener> = {
    [previewOrigin]: listener("preview", previewOrigin, (request, response, url) => {
      if (url.pathname === "/blank") return blank(request, response)
      if (url.pathname !== "/session") return previewPage(request, response, url)
      // One-time ticket from the administration: the preview origin sets its own host-only cookie.
      const admin = tickets.get(url.searchParams.get("ticket") ?? "")
      tickets.delete(url.searchParams.get("ticket") ?? "")
      const opened = admin && admins.get(admin)
      if (!opened) { response.writeHead(403).end(); return }
      const cookie = random()
      previews.set(cookie, { admin, sessionId: random(), context })
      response.writeHead(302, { "set-cookie": setCookie("preview", cookie), location: `${opened.editorOrigin}/editor${url.searchParams.get("next") ?? ""}` }).end()
    }),
  }
  for (const editorOrigin of editorOrigins) {
    handlers[editorOrigin] = listener("editor", editorOrigin, (request, response, url) => {
      const adminId = cookies(request)["__Host-admin"] ?? ""
      if (url.pathname === "/login") {
        // SameSite does not stop another subdomain, so every administrative POST checks its Origin.
        if (request.method !== "POST" || request.headers.origin !== editorOrigin) { response.writeHead(403).end(); return }
        const [id, ticket] = [random(), random()]
        admins.set(id, { actor, editorOrigin })
        tickets.set(ticket, id)
        const next = url.search === "" ? "" : `&next=${encodeURIComponent(url.search)}`
        response.writeHead(302, { "set-cookie": setCookie("admin", id), location: `${previewOrigin}/session?ticket=${ticket}${next}` }).end()
      } else if (url.pathname === "/logout") {
        const token = request.headers["x-csrf-token"]
        if (request.method !== "POST" || request.headers.origin !== editorOrigin || !admins.has(adminId) || typeof token !== "string" || !same(token, adminToken(adminId))) {
          response.writeHead(403).end()
          return
        }
        admins.delete(adminId)
        for (const [cookie, session] of previews) if (session.admin === adminId) previews.delete(cookie)
        for (const tab of [...tabs.values()]) {
          if (tab.adminId !== adminId) continue
          closeTab(tab)
          tab.session.dispose({ forced: true, reason: "logout" })
        }
        response.writeHead(204).end()
      } else if (url.pathname === "/blank") return blank(request, response)
      else if (url.pathname === "/editor/rpc" && request.method === "POST") return editorRpc(request, response)
      else if (url.pathname === "/editor/events") return editorEvents(request, response)
      else if (url.pathname === "/editor/mcp" && request.method === "POST") return editorMcp(request, response, url)
      else if (url.pathname === "/editor-app") return editorAppPage(url, response, adminId)
      else if (url.pathname === "/editor" && admins.has(adminId)) editorPage(url, response, adminId)
      else response.writeHead(url.pathname === "/empty" ? 200 : 404, { "content-type": "text/html" }).end("<!doctype html><title>Editor</title>")
    })
  }

  return {
    /** The next `count` page requests of the preview get a 502 with no preview page. */
    muteNext: (count: number) => { mute = count },
    handlers, log, reads, publication, previewOrigin, editorOrigin: editorOrigins[0]!,
    /** Page requests the preview answered, without the sign-in. */
    previewRequests: () => log.filter(entry => entry.site === "preview" && !entry.url.startsWith("/session") && !entry.url.startsWith("/favicon")),
  }
}

export type Host = Awaited<ReturnType<typeof createHost>>
