import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { DesignConfig, DesignContext, HostCapabilities } from "@alfredo-petri/morpheus/core"
import { referenceManifest } from "@alfredo-petri/morpheus/core"
import { toCssText, toCssVariables } from "@alfredo-petri/morpheus/css"
import type { PreviewServerRequest, VerifiedPreviewSession } from "@alfredo-petri/morpheus/preview/server"
import { createPreviewServer, loadPreview, renderPreviewBootstrap } from "@alfredo-petri/morpheus/preview/server"
import type { PublicationPolicy } from "@alfredo-petri/morpheus/publication"
import { createDesignPublication, createInMemoryDesignRepository } from "@alfredo-petri/morpheus/publication"

const editorOrigin = "https://editor.example.com:5173"
const previewOrigin = "https://preview.example.com:4443"
const context: DesignContext = { organization: "example-org", surface: "public" }
const capabilities: HostCapabilities = {
  sections: [{ id: "intro", type: "hero" }],
  renderers: { hero: ["typographic", "showcase"] },
  fonts: { editorial: { heading: ["Fraunces", "serif"], body: ["Inter", "sans-serif"] } },
}
const config: DesignConfig = {
  schemaVersion: 1,
  context,
  identity: { brand: { l: 0.55, c: 0.15, h: 220 }, contrast: "standard", fonts: "editorial", space: 4, radius: 6, motion: 200 },
  activePattern: "editorial",
  patterns: { editorial: "1.0.0", product: "1.0.0" },
  preferences: {},
}

// Sessions of your host. Each preview session belongs to the administrative session that opened it
// and keeps the organization and surface that person was editing.
const adminSessions = new Set(["admin-1"])
const previewSessions = new Map([["preview-cookie", { admin: "admin-1", sessionId: "preview-1", actor: "editor-7", context }]])
const locales = new Map<string, string>()
const ownerKey = (owner: { organization: string; surface: string; actor: string; sessionId: string }) =>
  JSON.stringify([owner.organization, owner.surface, owner.actor, owner.sessionId])

// The CSRF token covers the organization, surface, actor and session together.
const csrfKey = randomBytes(32)
const csrfToken = (session: Pick<VerifiedPreviewSession, "context" | "actor" | "sessionId">) =>
  createHmac("sha256", csrfKey).update(ownerKey({ ...session.context, actor: session.actor, sessionId: session.sessionId })).digest("base64url")

const clock = { now: () => new Date() }
const policy: PublicationPolicy = {
  authorize: async ({ action, actor }) => ({ allowed: actor === "editor-7" && action !== "publish" }),
}
const repository = createInMemoryDesignRepository()
let reads = 0
const publication = createDesignPublication({
  repository: { ...repository, draft: owner => { reads++; return repository.draft(owner) } },
  policy, clock, manifest: referenceManifest, events: { deliver: async () => {} },
})
const otherContext: DesignContext = { organization: "other-org", surface: "public" }
const route = { path: "/preview", context, target: { kind: "draft" }, needsPublishedBase: false, compare: false } as const
const renderPolicy = { authorize: async ({ session }: { session: VerifiedPreviewSession }) => ({ allowed: session.actor === "editor-7" }) }

const previews = createPreviewServer({
  previewOrigin,
  allowedEditorOrigins: [editorOrigin],
  registrableDomain: "example.com",
  clock,
  localePathPrefixes: ["en", "es"],
  routes: [{ ...route, method: "GET" }, { ...route, method: "POST" }, { ...route, path: "/other", context: otherContext, method: "GET" }],
  verifySession: async ({ credential }) => {
    const found = previewSessions.get(String(credential))
    if (!found || !adminSessions.has(found.admin)) return { status: "expired" }
    const { actor, sessionId, context: stored } = found
    const locale = locales.get(ownerKey({ ...stored, actor, sessionId })) ?? "en"
    // The stored context, never the expected one: the server compares both and refuses a mismatch.
    return {
      status: "valid",
      session: { actor, sessionId, context: stored, editorOrigin, locale, availableLocales: ["en", "es"], previewTheme: "system", previewMotion: "full" },
    }
  },
  csrf: {
    verify: async ({ token, session }) => {
      const [sent, expected] = [Buffer.from(token), Buffer.from(csrfToken(session))]
      return sent.length === expected.length && timingSafeEqual(sent, expected)
    },
  },
  policy: renderPolicy,
  publicationPolicy: policy,
})

/** One preview request of your server, whatever its framework. */
async function respond(request: PreviewServerRequest) {
  const cspNonce = randomBytes(16).toString("base64url")
  const auth = await previews.authorize(request)
  const loaded = auth.ok
    ? await loadPreview(auth, {
      publication, policy: renderPolicy, publicationPolicy: policy, capabilities, manifest: referenceManifest, clock,
      localeStore: { saveLocale: async ({ key, locale }) => { locales.set(ownerKey(key), locale) } },
    })
    : auth
  const { resultNonce, embedOrigin } = auth
  const status = loaded.ok ? "ready" : { error: { code: loaded.error.code } }
  // Without a validated correlation or a single known editor there is nobody to answer.
  const bootstrap = resultNonce !== null && embedOrigin !== null ? renderPreviewBootstrap({ resultNonce, status, cspNonce }) : ""
  const script = `<script type="module" nonce="${cspNonce}" src="/preview-client.js"></script>`
  const { theme, motion, locale } = loaded.ok ? loaded.value : { theme: "system", motion: "reduced", locale: "en" }
  const css = loaded.ok
    ? toCssText(toCssVariables(loaded.value.resolution), {
      surface: '[data-site="example"]',
      dark: theme === "system" ? { media: { prefersColorScheme: "dark" } } : ":where(.dark) &",
      reducedMotion: { selector: '[data-morpheus-motion="reduced"]' },
    })
    : ""
  return {
    status: loaded.ok ? 200 : 403,
    result: loaded.ok ? `${loaded.value.target.kind} ${locale}` : loaded.error.code,
    headers: {
      "Content-Security-Policy": `default-src 'self'; script-src 'nonce-${cspNonce}' 'self'; style-src 'nonce-${cspNonce}' 'self'; frame-ancestors ${embedOrigin ?? editorOrigin}`,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    },
    body: `<!doctype html><html lang="${locale}" data-morpheus-theme="${theme}"${theme === "dark" ? ' class="dark"' : ""} data-morpheus-motion="${motion}">`
      + `<head><style nonce="${cspNonce}">${css}</style>${bootstrap}${script}</head><body data-site="example"></body></html>`,
  }
}

const session = { context, actor: "editor-7", sessionId: "preview-1" }
for (const owner of [context, otherContext]) {
  const saved = await publication.saveDraft({ context: owner, actor: session.actor, config: { ...config, context: owner }, expectedDraftVersion: null })
  if (!saved.ok) throw new Error(saved.error.code)
}

// The iframe loads the draft; the editor then submits the working design in another language.
const load: PreviewServerRequest = {
  method: "GET", path: "/preview", rawUrl: `/preview?morpheus_load=${randomBytes(24).toString("base64url")}`, credential: "preview-cookie",
}
const first = await respond(load)
const second = await respond({
  method: "POST", path: "/preview", rawUrl: "/preview", origin: editorOrigin, credential: "preview-cookie", csrfToken: csrfToken(session),
  body: { config: { ...config, activePattern: "product" }, locale: "es", nonce: randomBytes(24).toString("base64url") },
})

// The same valid cookie on the route of another organization reads nothing.
reads = 0
const other = await respond({ ...load, path: "/other", rawUrl: load.rawUrl.replace("/preview", "/other") })
const otherReads = reads

// Signing out of the administration ends the preview too.
adminSessions.delete("admin-1")
const third = await respond(load)
console.log(`preview example: ${first.status} ${first.result.split(" ")[0]}, ${second.status} ${second.result.split(" ")[1]}, ${third.status} ${third.result}; other organization ${other.status} ${other.result} with ${otherReads} reads`)
