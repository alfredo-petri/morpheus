import { deepFreeze, isRecord } from "../core/own.ts"
import { assertCssVariableSets, isValidCssVariable } from "../internal/css-values.ts"
import { validateEditorPreviewBinding } from "../internal/preview-binding.ts"
import { BOOTSTRAP_SLOT, isHttpsOrigin, isNonce, LOAD_PARAMETER, previewUrl } from "../internal/preview-paths.ts"
import { editorMessageSchema, isPageErrorCode, pageMessageSchema, updateSchema } from "./messages.ts"
import { PREVIEW_PROTOCOL } from "./types.ts"
import type {
  EditorPreviewBinding,
  PreviewClientErrorCode,
  PreviewError,
  PreviewErrorCode,
  PreviewMessage,
  PreviewNavigateTarget,
  PreviewRangeControls,
  PreviewTarget,
  PreviewUpdate,
  PreviewVariables,
} from "./types.ts"

/** Every submission resolves; none rejects. */
export type PreviewSubmitResult = { readonly ok: true } | { readonly ok: false; readonly error: PreviewError }

export interface PreviewHostCallbacks {
  /** A document answered its load or submission. */
  readonly onReady?: () => void
  /** Error page, runtime error, initial timeout or a document brought back by the browser history. */
  readonly onError?: (error: PreviewError) => void
  readonly onFocusEditor?: () => void
}

export interface PreviewHost {
  /** Iframe URL of the armed load. Throws before `beginExternalLoad`. */
  url(): string
  /** Sends a visual change, or keeps the last one until the current draft document can take it. */
  update(update: PreviewUpdate): void
  /** Submits the working values to another allowed path. */
  navigate(target: PreviewNavigateTarget, options?: { readonly locale?: string }): Promise<PreviewSubmitResult>
  /** Submits the working values to the current path. Never saves. */
  submitStructural(options?: { readonly locale?: string }): Promise<PreviewSubmitResult>
  /** Arms a new random correlation. Call it before every `src` change or reload. */
  beginExternalLoad(correlationId: string): void
  dispose(): void
}

export interface PreviewFrameOptions {
  readonly binding: EditorPreviewBinding
  /** Localized, accessible title of the iframe. */
  readonly title: string
  readonly widths?: readonly number[]
  readonly initialWidth: number
  readonly onWidthChange?: (width: number) => void
  readonly callbacks?: PreviewHostCallbacks
}

export interface PreviewHostFrame {
  /** `name` of the iframe, the target of the submission form. */
  readonly name: string
  postMessage(message: unknown, targetOrigin: string): void
  readonly contentWindow: Window | null
}

export interface PreviewHostOptions {
  readonly document: Document
  readonly window: Window
  /** Read at each submission, in the editor document only. */
  readonly getWorkingConfig: () => unknown
  readonly getWorkingLocale: () => string
  readonly getWorkingTheme: () => "light" | "dark" | "system"
  readonly getWorkingMotion: () => "full" | "reduced"
  /** Wait for an answer, 30000 ms by default. */
  readonly timeoutMs?: number
  readonly callbacks?: PreviewHostCallbacks
}

export interface PreviewClientConnection {
  readonly reportError: (error: PreviewError) => void
  readonly focusEditor: () => void
  readonly dispose: () => void
}

/** Visual change after the page chose its theme and motion. */
export interface ResolvedPreviewUpdate {
  readonly theme: "light" | "dark"
  readonly motion: "full" | "reduced"
  readonly variables: PreviewVariables
  readonly rangeControls: PreviewRangeControls
}

/** The page has no valid bootstrap, so it cannot answer the editor. */
export class PreviewBootstrapError extends Error {
  override readonly name = "PreviewBootstrapError"
  readonly code: PreviewClientErrorCode = "preview.bootstrap-invalid"
  readonly reason?: Readonly<Record<string, unknown>>
  constructor(reason?: Readonly<Record<string, unknown>>) {
    super("The preview page has no valid bootstrap")
    if (reason) this.reason = reason
  }
}

const TIMEOUT_MS = 30_000
/** How long a document that loaded unasked may take to speak before it counts as a browser page. */
const SILENCE_MS = 2000
const CONTROL = "--morpheus-control-"

/** Performance marks of the update latency; only the last one of each is kept. */
function mark(performance: Performance | undefined, name: "morpheus:update-sent" | "morpheus:update-applied"): void {
  if (typeof performance?.mark !== "function") return
  performance.clearMarks(name)
  performance.mark(name)
}

/** Checks names and values that the closed schema leaves open. */
function hasValidValues(update: PreviewUpdate): boolean {
  try {
    assertCssVariableSets(update.variables)
  } catch {
    return false
  }
  const { light, dark } = update.variables
  return [light.full, light.reduced, dark.full, dark.reduced].every(map => Object.keys(map).every(name => !name.startsWith(CONTROL)))
    && Object.entries(update.rangeControls).every(([name, value]) => isValidCssVariable(name, value))
}

/**
 * One document of the iframe, from the load or submission that asked for it until another replaces
 * it. Everything the host knows about a document lives here, so nothing outlives it.
 */
interface FrameDocument {
  readonly nonce: string
  readonly target: PreviewTarget
  /** Update the submitted working design already includes; an accepted answer makes it redundant. */
  readonly rendered: PreviewUpdate | null
  /** Load events still expected from documents replaced before they fired theirs. */
  staleLoads: number
  /** Pending submission; undefined for a load and after the submission was resolved. */
  resolve: ((result: PreviewSubmitResult) => void) | undefined
  /** First message; null while the document has not spoken. */
  answer: "ready" | PreviewErrorCode | null
  expired: boolean
  /** A runtime-looking error that becomes an error page if the reload finishes with a load event. */
  pendingError: PreviewError | null
  /** Started by a submission, so a later unasked load is a history traversal rather than a reload. */
  readonly submitted: boolean
  /** A timed-out submission is abandoned: its late answer never binds the document. */
  abandoned: boolean
  /** Its load event arrived, so another one belongs to a document nobody asked for. */
  loaded: boolean
  timer: number
}

/**
 * Editor side of the preview. It sends visual changes as messages and everything structural as a
 * form POST from the editor document, and accepts messages only from the exact window, origin and
 * document it is waiting for.
 */
export function createPreviewHost(frame: PreviewHostFrame, binding: EditorPreviewBinding, options: PreviewHostOptions): PreviewHost {
  const checked = validateEditorPreviewBinding(binding)
  if (!checked.ok) throw new TypeError(`Invalid editor preview binding: ${String(checked.error.reason.field)}`, { cause: checked.error })
  const { previewOrigin, previewPaths, routeTargets, csrf, initial } = checked.value
  const { document, window, getWorkingConfig, getWorkingLocale, getWorkingTheme, getWorkingMotion, timeoutMs = TIMEOUT_MS, callbacks = {} } = options
  // Names that start with an underscore are browsing context keywords such as _top.
  if (typeof frame?.name !== "string" || frame.name === "" || frame.name.startsWith("_") || typeof frame.postMessage !== "function" || !frame.contentWindow) throw new TypeError("Invalid preview frame")
  if (![getWorkingConfig, getWorkingLocale, getWorkingTheme, getWorkingMotion].every(getter => typeof getter === "function")) throw new TypeError("Invalid working getters")
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new TypeError("Invalid timeoutMs")

  let path = initial.path
  let armed: string | null = null
  /** The document asked for last; null once the browser history replaced it. */
  let current: FrameDocument | null = null
  let latest: PreviewUpdate | null = null
  /** Correlations of earlier documents and whether each one already answered. */
  const obsolete = new Map<string, boolean>()
  let disposed = false
  /** Runs while a document nobody asked for has loaded without speaking. */
  let silence: number | undefined
  let element: HTMLIFrameElement | null = null

  const refusal = (code: PreviewErrorCode, reason?: Record<string, unknown>) =>
    deepFreeze({ ok: false as const, error: { code, ...(reason ? { reason } : {}) } })

  /** Runs a host callback; its failure must not stop the protocol. */
  function notify(run: () => void): void {
    try {
      run()
    } catch (error) {
      window.setTimeout(() => { throw error }, 0)
    }
  }
  const report = (error: PreviewError) => { notify(() => callbacks.onError?.(error)) }

  function deliver(): void {
    if (!latest || current?.answer !== "ready" || current.target.kind !== "draft") return
    mark(window.performance, "morpheus:update-sent")
    const message: PreviewMessage = { type: "morpheus:update", protocol: PREVIEW_PROTOCOL, update: latest }
    frame.postMessage(message, previewOrigin)
  }

  function clearSilence(): void {
    window.clearTimeout(silence)
    silence = undefined
  }

  /** Leaves the current document behind: nothing it still sends counts. */
  function retire(): void {
    clearSilence()
    if (!current) return
    const { nonce, answer, resolve, timer, abandoned } = current
    window.clearTimeout(timer)
    if (!abandoned) obsolete.set(nonce, answer !== null || obsolete.get(nonce) === true)
    current = null
    resolve?.(refusal(disposed ? "preview.disposed" : "preview.superseded"))
  }

  /** Starts the life of the next document. Call it right before the load or the submission. */
  function begin(nonce: string, target: PreviewTarget, resolve?: (result: PreviewSubmitResult) => void, restorePath?: string): void {
    // A document replaced before firing its load event may still fire one stale load event.
    const staleLoads = current !== null && !current.loaded ? 1 : 0
    retire()
    const next: FrameDocument = {
      nonce, target, staleLoads, resolve, rendered: resolve && target.kind === "draft" ? latest : null, answer: null, expired: false, pendingError: null, submitted: resolve !== undefined, abandoned: false, loaded: false,
      timer: window.setTimeout(() => {
        next.expired = true
        const { resolve: settle } = next
        next.resolve = undefined
        if (resolve) {
          // The submission failed; abandon its document and restore the previous path so the next
          // structural edit posts to the document still announced by the caller.
          next.abandoned = true
          if (restorePath !== undefined) path = restorePath
          settle?.(refusal("preview.timeout"))
        } else report({ code: "preview.timeout", reason: { phase: "initial" } })
      }, timeoutMs),
    }
    current = next
  }

  /** The browser history put another document in the iframe, so it no longer shows the working design. */
  function outOfHistory(): void {
    // A document that never answered was already reported and can still answer late.
    if (current?.answer) retire()
    clearSilence()
    report({ code: "preview.superseded", reason: { phase: "history" } })
  }

  function accept(document: FrameDocument, error: PreviewError | null): void {
    window.clearTimeout(document.timer)
    document.answer = error ? error.code : "ready"
    if (!error && document.rendered !== null && latest === document.rendered) latest = null
    deliver()
    const { resolve } = document
    document.resolve = undefined
    resolve?.(error ? refusal(error.code, error.reason) : deepFreeze({ ok: true }))
    if (error) report(error)
    else notify(() => callbacks.onReady?.())
  }

  /** The current document spoke as it does when it connects: the iframe loaded its URL again. */
  function again(document: FrameDocument): void {
    if (silence === undefined) document.loaded = false
    clearSilence()
    deliver()
  }

  function onMessage(event: MessageEvent): void {
    if (event.origin !== previewOrigin || !event.source || event.source !== frame.contentWindow) return
    const parsed = pageMessageSchema.safeParse(event.data)
    if (!parsed.success) return
    const message = parsed.data
    const { nonce } = message
    const error = message.type === "morpheus:error" ? deepFreeze<PreviewError>({ code: message.code, ...(message.reason ? { reason: message.reason } : {}) }) : null
    if (current?.nonce === nonce) {
      if (current.abandoned) return
      if (!current.answer) {
        if (message.type !== "morpheus:focus-editor") accept(current, error)
      } else if (message.type === "morpheus:focus-editor") {
        if (current.answer === "ready") notify(() => callbacks.onFocusEditor?.())
      }
      else if (!error) {
        // A successful reload after an error page restores the channel and announces readiness.
        const recovered = current.answer !== "ready"
        current.pendingError = null
        if (recovered) current.answer = "ready"
        again(current)
        if (recovered) notify(() => callbacks.onReady?.())
      } else if (silence !== undefined && current.answer === "ready") {
        // The iframe reloaded and the new document is an error page: stop delivering updates.
        current.answer = error.code
        current.pendingError = null
        clearSilence()
        report(error)
      } else {
        // An error page repeats its own code when it connects again; any other error happened later.
        // A reasonless error after the document load may be the error page of a reload whose load event
        // arrives after its message; the next load confirms it and stops updates without a false history.
        if (current.answer === "ready" && !error.reason && current.loaded && !current.submitted) current.pendingError = error
        else current.pendingError = null
        if (error.code === current.answer && !error.reason) again(current)
        report(error)
      }
      return
    }
    if (message.type === "morpheus:focus-editor" || !obsolete.has(nonce)) return
    // A document says ready once. A second one with a correlation already answered is the same URL
    // rendered again by the browser history; a first one is just late.
    const returned = message.type === "morpheus:ready" && obsolete.get(nonce)
    if (returned && (!current || current.answer || current.expired)) outOfHistory()
    else obsolete.set(nonce, true)
  }

  /** The history can also bring a browser error page for an old POST, which never says anything. */
  function onLoad(): void {
    if (!current) return
    if (current.staleLoads > 0) {
      current.staleLoads--
      return
    }
    if (current.pendingError !== null && current.answer === "ready" && current.loaded) {
      current.answer = current.pendingError.code
      current.pendingError = null
      clearSilence()
      return
    }
    if (!current.loaded) current.loaded = true
    else if (current.answer) {
      clearSilence()
      silence = window.setTimeout(outOfHistory, Math.min(SILENCE_MS, timeoutMs))
    }
  }

  function watchFrame(): void {
    const { contentWindow } = frame
    const found = contentWindow ? [...document.querySelectorAll("iframe")].find(candidate => candidate.contentWindow === contentWindow) ?? null : null
    if (found === element) return
    element?.removeEventListener("load", onLoad)
    element = found
    element?.addEventListener("load", onLoad)
  }

  function working(target: PreviewTarget, locale: string | undefined): Record<string, string> | undefined {
    try {
      const values = { locale: locale ?? getWorkingLocale(), theme: getWorkingTheme(), motion: getWorkingMotion() }
      if (typeof values.locale !== "string" || !updateSchema.pick({ theme: true, motion: true }).safeParse({ theme: values.theme, motion: values.motion }).success) return undefined
      const config = target.kind === "draft" ? getWorkingConfig() : null
      return { ...values, ...(config === null || config === undefined ? {} : { config: JSON.stringify(config) }) }
    } catch {
      return undefined
    }
  }

  function send(action: string, fields: Readonly<Record<string, string>>): void {
    const container = document.createElement("div")
    container.hidden = true
    const form = document.createElement("form")
    form.setAttribute("method", "post")
    form.setAttribute("action", action)
    form.setAttribute("target", frame.name)
    form.setAttribute("accept-charset", "utf-8")
    const inputs = document.createElement("div")
    form.append(inputs)
    container.append(form)
    // From here on a field named like a form member (submit, action, remove) hides that member, so
    // the form object is not touched again.
    for (const [name, value] of Object.entries(fields)) {
      const input = document.createElement("input")
      input.setAttribute("type", "hidden")
      input.setAttribute("name", name)
      input.setAttribute("value", value)
      inputs.append(input)
    }
    document.body.append(container)
    try {
      const { submit } = Object.getPrototypeOf(document.createElement("form")) as HTMLFormElement
      submit.call(form)
    } finally {
      container.remove()
    }
  }

  function newNonce(): string {
    const bytes = window.crypto.getRandomValues(new Uint8Array(24))
    return window.btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_")
  }

  function submit(destination: unknown, locale: string | undefined): Promise<PreviewSubmitResult> {
    if (disposed) return Promise.resolve(refusal("preview.disposed"))
    const invalid = (reason: string) => Promise.resolve(refusal("preview.config-invalid", { reason }))
    if (typeof destination !== "string" || !previewPaths.includes(destination)) return invalid("invalid-path")
    const target = routeTargets[`POST ${destination}`]
    const url = previewUrl(destination, previewOrigin)
    if (!target || !url) return invalid("missing-post-route")
    const values = working(target, locale)
    if (!values) return invalid("working-values")
    return new Promise(resolve => {
      const nonce = newNonce()
      const previousPath = path
      path = destination
      watchFrame()
      begin(nonce, target, resolve, previousPath)
      send(url.href, { [csrf.field]: csrf.token, nonce, ...values })
    })
  }

  window.addEventListener("message", onMessage)

  return {
    url() {
      const url = previewUrl(initial.path, previewOrigin)
      if (armed === null || !url) throw new TypeError("Call beginExternalLoad before reading the preview URL")
      url.search = `?${LOAD_PARAMETER}=${armed}`
      return url.href
    },
    update(update) {
      const parsed = updateSchema.safeParse(update)
      if (!parsed.success || !hasValidValues(parsed.data)) throw new TypeError("Invalid preview update")
      if (disposed) return
      latest = deepFreeze(parsed.data)
      deliver()
    },
    navigate: (target, submission) => submit(target?.path, submission?.locale),
    submitStructural: submission => submit(path, submission?.locale),
    beginExternalLoad(correlationId) {
      // A repeated correlation would let a message of the earlier document pass for the new one.
      if (!isNonce(correlationId) || correlationId === armed || obsolete.has(correlationId)) throw new TypeError("Invalid correlation")
      if (disposed) return
      armed = correlationId
      path = initial.path
      watchFrame()
      begin(correlationId, initial.target)
    },
    dispose() {
      if (disposed) return
      disposed = true
      window.removeEventListener("message", onMessage)
      element?.removeEventListener("load", onLoad)
      retire()
      latest = null
    },
  }
}

interface Bootstrap {
  readonly resultNonce: string
  readonly error: PreviewErrorCode | null
}

/** Takes the bootstrap out of its public slot; it works once. */
function takeBootstrap(): Bootstrap {
  const slot = Symbol.for(BOOTSTRAP_SLOT)
  const scope = globalThis as unknown as Record<symbol, unknown>
  const value = scope[slot]
  delete scope[slot]
  if (value === undefined) throw new PreviewBootstrapError({ issue: "missing" })
  if (isRecord(value) && Object.keys(value).length === 2 && isNonce(value.resultNonce)) {
    const { resultNonce, status } = value
    if (status === "ready") return { resultNonce, error: null }
    if (isRecord(status) && Object.keys(status).length === 1 && isRecord(status.error) && isPageErrorCode(status.error.code)) return { resultNonce, error: status.error.code }
  }
  throw new PreviewBootstrapError({ issue: "invalid" })
}

/**
 * Page side of the preview. It answers the editor once with the status of the bootstrap and applies
 * the visual changes that pass the allowed lists and the common value validator.
 */
export function connectPreview(options: {
  readonly editorOrigin: string
  readonly allowedVariables: readonly `--morpheus-${string}`[]
  readonly allowedRangeControls: readonly `--morpheus-control-${string}`[]
  readonly apply: (resolved: ResolvedPreviewUpdate) => void
}): PreviewClientConnection {
  const { editorOrigin, allowedVariables, allowedRangeControls, apply } = options
  if (!isHttpsOrigin(editorOrigin)) throw new TypeError("Invalid editorOrigin")
  if (typeof apply !== "function") throw new TypeError("Invalid apply")
  if (!Array.isArray(allowedVariables) || !allowedVariables.every(name => typeof name === "string" && name.startsWith("--morpheus-") && !name.startsWith(CONTROL))) throw new TypeError("Invalid allowedVariables")
  if (!Array.isArray(allowedRangeControls) || !allowedRangeControls.every(name => typeof name === "string" && name.startsWith(CONTROL))) throw new TypeError("Invalid allowedRangeControls")
  const variables = new Set<string>(allowedVariables)
  const rangeControls = new Set<string>(allowedRangeControls)
  const { resultNonce, error } = takeBootstrap()
  const editor = window.parent
  const media = typeof window.matchMedia === "function"
    ? { dark: window.matchMedia("(prefers-color-scheme: dark)"), reduced: window.matchMedia("(prefers-reduced-motion: reduce)") }
    : null
  let latest: PreviewUpdate | null = null
  let disposed = false

  const send = (message: PreviewMessage) => { editor.postMessage(message, editorOrigin) }
  const common = { protocol: PREVIEW_PROTOCOL, nonce: resultNonce } as const

  function applyLatest(): void {
    if (!latest) return
    const theme = latest.theme === "system" ? media?.dark.matches ? "dark" : "light" : latest.theme
    // Without media to observe, the reduced map is the one that can never be wrong.
    const motion = latest.motion === "reduced" || !media || media.reduced.matches ? "reduced" : "full"
    apply(Object.freeze({ theme, motion, variables: latest.variables[theme][motion], rangeControls: latest.rangeControls }))
    mark(window.performance, "morpheus:update-applied")
  }

  function onMessage(event: MessageEvent): void {
    if (event.origin !== editorOrigin || event.source !== editor) return
    const parsed = editorMessageSchema.safeParse(event.data)
    if (!parsed.success) return
    const { update } = parsed.data
    const maps = [update.variables.light.full, update.variables.light.reduced, update.variables.dark.full, update.variables.dark.reduced]
    if (!hasValidValues(update) || !maps.every(map => Object.keys(map).every(name => variables.has(name)))) return
    if (!Object.keys(update.rangeControls).every(name => rangeControls.has(name))) return
    latest = deepFreeze(update)
    applyLatest()
  }

  /** The page speaks once when it connects and again when the browser restores it from its cache. */
  function announce(): void {
    send(error ? { type: "morpheus:error", ...common, code: error } : { type: "morpheus:ready", ...common })
  }
  function onShow(event: PageTransitionEvent): void {
    if (event.persisted && !disposed) announce()
  }

  window.addEventListener("message", onMessage)
  window.addEventListener("pageshow", onShow)
  media?.dark.addEventListener("change", applyLatest)
  media?.reduced.addEventListener("change", applyLatest)
  announce()

  return Object.freeze({
    reportError(reported: PreviewError) {
      const parsed = pageMessageSchema.safeParse({
        type: "morpheus:error", ...common, code: reported?.code, ...(reported?.reason === undefined ? {} : { reason: reported.reason }),
      })
      if (!parsed.success) throw new TypeError("Invalid preview error")
      if (!disposed) send(parsed.data)
    },
    focusEditor() {
      if (!disposed) send({ type: "morpheus:focus-editor", ...common })
    },
    dispose() {
      disposed = true
      window.removeEventListener("message", onMessage)
      window.removeEventListener("pageshow", onShow)
      media?.dark.removeEventListener("change", applyLatest)
      media?.reduced.removeEventListener("change", applyLatest)
    },
  })
}
