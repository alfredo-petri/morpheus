import type { DesignConfig, DesignContext, DesignManifest } from "../src/core/index.ts"
import { referenceManifest } from "../src/core/index.ts"
import type { Clock, DesignPublication, PublicationAction } from "../src/publication/index.ts"
import type {
  PreviewAuthorization,
  PreviewAuthResult,
  PreviewLocaleStore,
  PreviewRoute,
  PreviewServerDeps,
  PreviewServerRequest,
  PreviewSessionResolution,
  VerifiedPreviewSession,
} from "../src/preview/server.ts"
import { createPreviewServer } from "../src/preview/server.ts"
import { fakeClock, stubPublication } from "./editor-helpers.ts"
import { capabilities, context, profiles } from "./fixtures.ts"

export const PREVIEW = "https://preview.example.com:4443"
export const EDITOR = "https://editor.example.com:5173"
export const OTHER_EDITOR = "https://studio.example.com:5173"
/** 22 characters: the shortest correlation and CSRF token of the grammar. */
export const LOAD = "AAAAAAAAAAAAAAAAAAAA-_"
export const NONCE = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
export const TOKEN = "cccccccccccccccccccccccc"
export const ERROR_LOAD = `/preview?morpheus_load=${LOAD}`

export const previewSession: VerifiedPreviewSession = {
  sessionId: "preview-1",
  actor: "ana",
  context,
  editorOrigin: EDITOR,
  locale: "en",
  availableLocales: ["en", "pt-BR", "es"],
  previewTheme: "system",
  previewMotion: "full",
}

export function route(overrides: Partial<PreviewRoute> = {}): PreviewRoute {
  return { path: "/preview", method: "GET", context, target: { kind: "draft" }, needsPublishedBase: false, compare: false, ...overrides }
}

export interface ServerHarness {
  readonly calls: string[]
  readonly deps: PreviewServerDeps
  authorize(request: PreviewServerRequest): Promise<PreviewAuthResult>
}

export interface ServerOptions extends Partial<PreviewServerDeps> {
  readonly session?: PreviewSessionResolution
  readonly render?: boolean
  readonly csrfValid?: boolean
  readonly deny?: readonly PublicationAction[]
}

/** Preview server whose ports record every call, in order. */
export function previewServer(options: ServerOptions = {}): ServerHarness {
  const { session, render = true, csrfValid = true, deny = [], ...overrides } = options
  const calls: string[] = []
  const deps: PreviewServerDeps = {
    previewOrigin: PREVIEW,
    allowedEditorOrigins: [EDITOR],
    registrableDomain: "example.com",
    clock: fakeClock(),
    localePathPrefixes: ["en", "pt-br", "es"],
    routes: [route(), route({ method: "POST" })],
    verifySession: async () => {
      calls.push("session")
      return session ?? { status: "valid", session: previewSession }
    },
    csrf: { verify: async ({ token }) => { calls.push("csrf"); return csrfValid && token === TOKEN } },
    policy: { authorize: async ({ action }) => { calls.push(action); return { allowed: render } } },
    publicationPolicy: { authorize: async ({ action }) => { calls.push(action); return { allowed: !deny.includes(action) } } },
    ...overrides,
  }
  return { calls, deps, authorize: request => createPreviewServer(deps).authorize(request) }
}

export function get(overrides: Partial<PreviewServerRequest> = {}): PreviewServerRequest {
  return { method: "GET", path: "/preview", rawUrl: ERROR_LOAD, credential: "cookie", ...overrides }
}

export function post(overrides: Partial<PreviewServerRequest> = {}, body: Record<string, unknown> = {}): PreviewServerRequest {
  return {
    method: "POST",
    path: "/preview",
    rawUrl: "/preview",
    origin: EDITOR,
    credential: "cookie",
    csrfToken: TOKEN,
    body: { nonce: NONCE, ...body },
    ...overrides,
  }
}

export function authorized(result: PreviewAuthResult): PreviewAuthorization {
  if (!result.ok) throw new Error(`expected an authorization, got ${result.error.code}`)
  return result
}

export interface LoadOptions {
  readonly draft?: DesignConfig | null
  readonly published?: DesignConfig | null
  readonly render?: boolean
  readonly deny?: readonly PublicationAction[]
  readonly clock?: Clock
  readonly manifest?: DesignManifest
  readonly publication?: Partial<DesignPublication>
  readonly localeStore?: PreviewLocaleStore
}

/** Dependencies of `loadPreview` over fake snapshots, recording reads, policies and saves. */
export function loadDeps(options: LoadOptions = {}) {
  const calls: string[] = []
  const saved: { key: Record<string, string>; locale: string }[] = []
  const { draft = profiles, published = profiles, render = true, deny = [] } = options
  const publication = stubPublication({
    draft: async () => {
      calls.push("draft")
      return { ok: true, value: draft && { context, config: draft, base: null, draftVersion: 1, state: "open", origin: "edit", restoredFrom: null } }
    },
    published: async () => {
      calls.push("published")
      return {
        ok: true,
        value: published && { context, config: published, number: 1, previous: null, publishedAt: "2026-12-21T12:00:00.000Z", actor: "ana", restoredFrom: null },
      }
    },
    ...options.publication,
  })
  return {
    calls,
    saved,
    deps: {
      publication,
      policy: { authorize: async ({ action }: { action: string }) => { calls.push(action); return { allowed: render } } },
      publicationPolicy: {
        authorize: async ({ action }: { action: PublicationAction; context: DesignContext; actor: string }) => {
          calls.push(action)
          return { allowed: !deny.includes(action) }
        },
      },
      capabilities,
      manifest: options.manifest ?? referenceManifest,
      localeStore: options.localeStore ?? {
        saveLocale: async (input: { key: { organization: string; surface: string; actor: string; sessionId: string }; locale: string }) => {
          calls.push("saveLocale")
          saved.push(input)
        },
      },
      clock: options.clock ?? fakeClock(),
    },
  }
}
