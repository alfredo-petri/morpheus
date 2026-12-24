import { vi } from "vitest"
import type { DesignConfig, DesignResolution } from "../src/core/index.ts"
import { resolveDesign } from "../src/core/index.ts"
import { toCssVariables } from "../src/css/index.ts"
import type { EditorPreviewBinding, PreviewUpdate } from "../src/preview/index.ts"
import { createPreviewHost } from "../src/preview/client.ts"
import { input, profiles } from "./fixtures.ts"
import { EDITOR, LOAD, PREVIEW, TOKEN } from "./preview-helpers.ts"

export const binding: EditorPreviewBinding = {
  editorOrigin: EDITOR,
  previewOrigin: PREVIEW,
  previewPaths: ["/preview", "/published", "/read-only"],
  routeTargets: {
    "GET /preview": { kind: "draft" },
    "POST /preview": { kind: "draft" },
    "GET /published": { kind: "published" },
    "POST /published": { kind: "published" },
    "GET /read-only": { kind: "draft" },
  },
  csrf: { field: "csrf", token: TOKEN },
  initial: { path: "/preview", target: { kind: "draft" } },
}

export function resolved(config: DesignConfig = profiles): DesignResolution {
  const result = resolveDesign(input(config))
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

/** What the editor sends after a visual change: the four maps with the range controls apart. */
export function updateOf(config: DesignConfig = profiles, overrides: Partial<PreviewUpdate> = {}): PreviewUpdate {
  const sets = toCssVariables(resolved(config))
  const split = (map: Readonly<Record<string, string>>, controls: boolean) =>
    Object.fromEntries(Object.entries(map).filter(([name]) => name.startsWith("--morpheus-control-") === controls))
  const group = (theme: "light" | "dark") => ({ full: split(sets[theme].full, false), reduced: split(sets[theme].reduced, false) })
  return { theme: "system", motion: "full", variables: { light: group("light"), dark: group("dark") }, rangeControls: split(sets.light.full, true), ...overrides }
}

export interface Submission {
  readonly action: string | null
  readonly method: string | null
  readonly target: string | null
  readonly fields: Record<string, string>
  readonly attached: boolean
}

export interface HostOptions {
  readonly binding?: EditorPreviewBinding
  readonly timeoutMs?: number
  readonly config?: () => unknown
}

const iframes: HTMLIFrameElement[] = []

/** A `PreviewHost` in the editor document over an iframe whose window records what it receives. */
export function previewHost(options: HostOptions = {}) {
  const iframe = document.createElement("iframe")
  const name = `morpheus-preview-${Math.random().toString(36).slice(2)}`
  iframe.setAttribute("name", name)
  // Not attached, because happy-dom would try to load it: the document only has to list it.
  iframes.push(iframe)
  vi.spyOn(document, "querySelectorAll").mockImplementation(selector => (selector === "iframe" ? iframes : []) as never)
  const contentWindow = { closed: false } as unknown as Window
  Object.defineProperty(iframe, "contentWindow", { get: () => contentWindow })
  const sent: { message: { type: string; update?: PreviewUpdate }; origin: string }[] = []
  const submissions: Submission[] = []
  const events: string[] = []
  const errors: unknown[] = []
  vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (this: HTMLFormElement) {
    const inputs = [...this.querySelectorAll("input")]
    submissions.push({
      action: this.getAttribute("action"),
      method: this.getAttribute("method"),
      target: this.getAttribute("target"),
      fields: Object.fromEntries(inputs.map(field => [field.getAttribute("name"), field.getAttribute("value") ?? ""])),
      attached: document.documentElement.outerHTML.includes("<form"),
    })
  })
  const getters = {
    getWorkingConfig: vi.fn(options.config ?? (() => profiles)),
    getWorkingLocale: vi.fn(() => "en"),
    getWorkingTheme: vi.fn((): "light" | "dark" | "system" => "system"),
    getWorkingMotion: vi.fn((): "full" | "reduced" => "full"),
  }
  const host = createPreviewHost({
    name,
    postMessage: (message, origin) => { sent.push({ message: message as never, origin }) },
    get contentWindow() { return contentWindow },
  }, options.binding ?? binding, {
    document,
    window,
    ...getters,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    callbacks: {
      onReady: () => { events.push("ready") },
      onError: error => { events.push("error"); errors.push(error) },
      onFocusEditor: () => { events.push("focus") },
    },
  })
  const deliver = (data: unknown, from: { origin?: string; source?: unknown } = {}) => {
    window.dispatchEvent(new MessageEvent("message", { data, origin: from.origin ?? PREVIEW, source: (from.source ?? contentWindow) as Window }))
  }
  const message = (type: "ready" | "error" | "focus-editor", nonce: string, extra: Record<string, unknown> = {}) =>
    deliver({ type: `morpheus:${type}`, protocol: 1, nonce, ...(type === "error" ? { code: "preview.config-invalid" } : {}), ...extra })
  const nonce = () => submissions.at(-1)?.fields.nonce ?? ""
  return {
    host, iframe, sent, submissions, events, errors, getters, deliver, message, nonce,
    /** The document of the last submission answers. */
    answer: (type: "ready" | "error" = "ready", extra: Record<string, unknown> = {}) => message(type, nonce(), extra),
    /** First load, already bound. */
    open(correlation: string = LOAD) {
      host.beginExternalLoad(correlation)
      message("ready", correlation)
    },
    load: () => { iframe.dispatchEvent(new Event("load")) },
  }
}

export const correlation = (letter: string): string => letter.repeat(24)
