// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPreviewHost, type PreviewHostOptions } from "../src/preview/client.ts"
import { validateEditorPreviewBinding } from "../src/internal/preview-binding.ts"
import type { EditorPreviewBinding } from "../src/preview/index.ts"
import { profiles, withActive } from "./fixtures.ts"
import { binding, correlation, previewHost, updateOf } from "./preview-client-helpers.ts"
import { EDITOR, LOAD, PREVIEW, TOKEN } from "./preview-helpers.ts"

const bind = (overrides: Record<string, unknown>) => ({ ...binding, ...overrides }) as unknown as EditorPreviewBinding

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe("editor preview binding (C15, C17)", () => {
  it("returns a frozen copy of a valid binding, including GET-only paths and published-only hosts", () => {
    const result = validateEditorPreviewBinding(binding)
    expect(result).toEqual({ ok: true, value: binding })
    expect(result.ok && Object.isFrozen(result.value.routeTargets["GET /preview"])).toBe(true)
    const published = { kind: "published" } as const
    expect(validateEditorPreviewBinding(bind({ previewPaths: ["/live"], routeTargets: { "GET /live": published }, initial: { path: "/live", target: published } }))).toMatchObject({ ok: true })
  })

  it.each<[string, Record<string, unknown>]>([
    ["an HTTP preview", { previewOrigin: "http://preview.example.com" }],
    ["a wildcard editor", { editorOrigin: "*" }],
    ["credentials in an origin", { previewOrigin: "https://user:pass@preview.example.com" }],
    ["an origin with a path", { editorOrigin: `${EDITOR}/editor` }],
    ["one origin for both", { editorOrigin: PREVIEW }],
    ["no path", { previewPaths: [] }],
    ["a repeated path", { previewPaths: ["/preview", "/preview", "/published", "/read-only"] }],
    ["a path without a route", { previewPaths: [...binding.previewPaths, "/orphan"] }],
    ["a route outside the paths", { routeTargets: { ...binding.routeTargets, "GET /other": { kind: "draft" } } }],
    ["an unknown method", { routeTargets: { ...binding.routeTargets, "PUT /preview": { kind: "draft" } } }],
    ["an unknown target", { routeTargets: { ...binding.routeTargets, "GET /preview": { kind: "head" } } }],
    ["an initial path without GET", { routeTargets: Object.fromEntries(Object.entries(binding.routeTargets).filter(([key]) => key !== "GET /preview")) }],
    ["an initial path outside the paths", { initial: { path: "/other", target: { kind: "draft" } } }],
    ["another initial target than its GET", { initial: { path: "/preview", target: { kind: "published" } } }],
    ["a locale in the initial route", { initial: { ...binding.initial, locale: "es" } }],
    ["a short CSRF token", { csrf: { field: "csrf", token: "short" } }],
    ["an unknown field", { session: "cookie" }],
    ...["locale", "Nonce", "THEME", "motion", "config", "_csrf", "1a", "a b", "a".repeat(33)].map((field): [string, Record<string, unknown>] => [`the CSRF field ${field}`, { csrf: { field, token: TOKEN } }]),
    ...[".evil.example", "@evil.example", "//evil.example", "/\\evil.example", "/a?b", "/a#b", "/a//b"].map((path): [string, Record<string, unknown>] =>
      [`the path ${path}`, { previewPaths: [path], routeTargets: { [`GET ${path}`]: { kind: "draft" } }, initial: { path, target: { kind: "draft" } } }]),
  ])("refuses %s before anything is mounted", (_name, overrides) => {
    expect(validateEditorPreviewBinding(bind(overrides))).toMatchObject({ ok: false, error: { code: "editor.config-invalid" } })
    expect(() => previewHost({ binding: bind(overrides) })).toThrow(TypeError)
  })

  it("refuses values that are not a binding", () => {
    for (const value of [null, undefined, "binding", [], {}]) expect(validateEditorPreviewBinding(value)).toMatchObject({ ok: false })
  })

  it("refuses unusable frames, getters and timeouts", () => {
    const options: PreviewHostOptions = { document, window, getWorkingConfig: () => null, getWorkingLocale: () => "en", getWorkingTheme: () => "dark", getWorkingMotion: () => "full" }
    const frame = { name: "preview", postMessage: () => {}, contentWindow: window }
    // A name such as _top would submit the working configuration outside the iframe.
    for (const name of ["", "_top", "_blank", "_self"]) expect(() => createPreviewHost({ ...frame, name }, binding, options)).toThrow(TypeError)
    for (const timeoutMs of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => createPreviewHost(frame, binding, { ...options, timeoutMs })).toThrow(TypeError)
    expect(() => createPreviewHost(frame, binding, { ...options, getWorkingConfig: undefined as never })).toThrow(TypeError)
  })
})

describe("load correlation (C15)", () => {
  it("builds the iframe URL with the armed correlation only", () => {
    const { host } = previewHost()
    expect(() => host.url()).toThrow(TypeError)
    host.beginExternalLoad(LOAD)
    expect(host.url()).toBe(`${PREVIEW}/preview?morpheus_load=${LOAD}`)
    for (const invalid of ["short", "a".repeat(44), `${LOAD}=`, "", undefined, LOAD]) {
      expect(() => host.beginExternalLoad(invalid as string)).toThrow(TypeError)
      expect(host.url()).toBe(`${PREVIEW}/preview?morpheus_load=${LOAD}`)
    }
  })

  it("accepts the first message once, only from the exact origin, window and correlation", () => {
    const { host, events, deliver, message } = previewHost()
    message("ready", LOAD)
    expect(events).toEqual([])
    host.beginExternalLoad(LOAD)
    const ready = { type: "morpheus:ready", protocol: 1, nonce: LOAD }
    deliver(ready, { origin: "https://evil.example" })
    deliver(ready, { origin: EDITOR })
    deliver(ready, { source: window })
    deliver({ ...ready, nonce: correlation("x") })
    deliver({ ...ready, protocol: 2 })
    deliver({ ...ready, extra: true })
    deliver({ ...ready, type: "morpheus:hello" })
    deliver({ type: "morpheus:update", protocol: 1, update: updateOf() })
    deliver(JSON.stringify(ready))
    deliver(null)
    expect(events).toEqual([])
    deliver(ready)
    deliver(ready)
    expect(events).toEqual(["ready"])
  })

  it("reports an error page as the first message, without ready", () => {
    const { host, events, errors, message } = previewHost()
    host.beginExternalLoad(LOAD)
    message("error", LOAD, { code: "preview.session-invalid" })
    expect([events, errors]).toEqual([["error"], [{ code: "preview.session-invalid" }]])
  })

  it("times out the initial load with a typed error, and binds a document that answers late", () => {
    const { host, events, errors, message } = previewHost({ timeoutMs: 500 })
    host.beginExternalLoad(LOAD)
    vi.advanceTimersByTime(499)
    expect(events).toEqual([])
    vi.advanceTimersByTime(1)
    expect([events, errors]).toEqual([["error"], [{ code: "preview.timeout", reason: { phase: "initial" } }]])
    message("ready", LOAD)
    expect(events).toEqual(["error", "ready"])
  })

  it("uses 30 seconds by default", () => {
    const { host, events } = previewHost()
    host.beginExternalLoad(LOAD)
    vi.advanceTimersByTime(29_999)
    expect(events).toEqual([])
    vi.advanceTimersByTime(1)
    expect(events).toEqual(["error"])
  })

  it("ignores a late message of the previous document before and after the first of the new one", () => {
    const [first, second] = [correlation("a"), correlation("b")]
    const { host, events, message } = previewHost()
    host.beginExternalLoad(first)
    host.beginExternalLoad(second)
    message("ready", first)
    message("error", first)
    expect(events).toEqual([])
    message("ready", second)
    message("error", first)
    expect(events).toEqual(["ready"])
  })

  it("keeps two tabs with the same cookie apart, even for messages with a valid origin and window", () => {
    const [left, right] = [previewHost(), previewHost()]
    left.host.beginExternalLoad(correlation("l"))
    right.host.beginExternalLoad(correlation("r"))
    left.message("ready", correlation("r"))
    expect(left.events).toEqual([])
    left.message("ready", correlation("l"))
    right.message("ready", correlation("r"))
    expect([left.events, right.events]).toEqual([["ready"], ["ready"]])
  })
})

describe("structural submissions (C15, C17)", () => {
  it("posts the working values read at that moment from a temporary form of the editor", async () => {
    const preview = previewHost()
    preview.open()
    const pending = preview.host.submitStructural()
    expect(preview.submissions).toEqual([{
      action: `${PREVIEW}/preview`, method: "post", target: preview.iframe.getAttribute("name"), attached: true,
      fields: { csrf: TOKEN, locale: "en", nonce: expect.stringMatching(/^[A-Za-z0-9_-]{22,43}$/), theme: "system", motion: "full", config: JSON.stringify(profiles) },
    }])
    expect(document.querySelector("form")).toBeNull()
    preview.answer()
    expect(await pending).toEqual({ ok: true })
    preview.getters.getWorkingTheme.mockReturnValue("dark")
    preview.getters.getWorkingMotion.mockReturnValue("reduced")
    preview.getters.getWorkingConfig.mockReturnValue(withActive(profiles, "product"))
    void preview.host.navigate({ path: "/preview" }, { locale: "es" })
    expect(preview.submissions[1]?.fields).toMatchObject({ locale: "es", theme: "dark", motion: "reduced", config: expect.stringContaining('"activePattern":"product"') })
    expect(preview.submissions[1]?.fields.nonce).not.toBe(preview.submissions[0]?.fields.nonce)
    // Nothing structural crosses the windows as a message.
    expect(preview.sent).toEqual([])
  })

  it("sends the configuration only when the POST target is a draft, whatever the GET target", () => {
    const published = { kind: "published" } as const, draft = { kind: "draft" } as const
    const mixed = bind({
      previewPaths: ["/a", "/b"],
      routeTargets: { "GET /a": draft, "POST /a": published, "GET /b": published, "POST /b": draft },
      initial: { path: "/a", target: draft },
    })
    const preview = previewHost({ binding: mixed })
    preview.open()
    void preview.host.submitStructural()
    expect(Object.keys(preview.submissions[0]!.fields).sort()).toEqual(["csrf", "locale", "motion", "nonce", "theme"])
    expect(preview.getters.getWorkingConfig).not.toHaveBeenCalled()
    void preview.host.navigate({ path: "/b" })
    expect(preview.submissions[1]?.fields).toHaveProperty("config")
    void preview.host.submitStructural()
    expect(preview.submissions[2]?.action).toBe(`${PREVIEW}/b`)
  })

  it("leaves the configuration out while the session has none", () => {
    const preview = previewHost({ config: () => null })
    preview.open()
    void preview.host.submitStructural()
    expect(preview.submissions[0]?.fields).not.toHaveProperty("config")
  })

  it.each(["submit", "action", "method", "target", "remove", "append", "appendChild", "setAttribute", "elements", "children", "ownerDocument", "constructor", "parentNode"])(
    "submits with the CSRF field %j, which shadows a form property (round 19 item 9)", async field => {
      const preview = previewHost({ binding: bind({ csrf: { field, token: TOKEN } }) })
      preview.open()
      const pending = preview.host.submitStructural()
      expect(preview.submissions[0]).toMatchObject({ action: `${PREVIEW}/preview`, method: "post", target: preview.iframe.getAttribute("name"), fields: { [field]: TOKEN } })
      expect(document.querySelector("form")).toBeNull()
      preview.answer()
      expect(await pending).toEqual({ ok: true })
    })

  it("resolves an error page as a failure, without ready", async () => {
    const preview = previewHost()
    preview.open()
    const pending = preview.host.submitStructural()
    preview.answer("error", { code: "preview.locale-unavailable" })
    expect(await pending).toEqual({ ok: false, error: { code: "preview.locale-unavailable" } })
    expect(preview.events).toEqual(["ready", "error"])
  })

  it("resolves a pending submission when another one, a load, the timeout or dispose ends it", async () => {
    const preview = previewHost({ timeoutMs: 1000 })
    preview.open()
    const superseded = preview.host.submitStructural()
    const reloaded = preview.host.navigate({ path: "/published" })
    expect(await superseded).toEqual({ ok: false, error: { code: "preview.superseded" } })
    preview.host.beginExternalLoad(correlation("n"))
    expect(await reloaded).toEqual({ ok: false, error: { code: "preview.superseded" } })
    preview.message("ready", correlation("n"))
    const late = preview.host.submitStructural()
    vi.advanceTimersByTime(1000)
    expect(await late).toEqual({ ok: false, error: { code: "preview.timeout" } })
    const disposed = preview.host.submitStructural()
    preview.host.dispose()
    expect(await disposed).toEqual({ ok: false, error: { code: "preview.disposed" } })
    const count = preview.submissions.length
    expect(await preview.host.submitStructural()).toEqual({ ok: false, error: { code: "preview.disposed" } })
    expect(await preview.host.navigate({ path: "/preview" })).toEqual({ ok: false, error: { code: "preview.disposed" } })
    preview.host.update(updateOf())
    preview.answer()
    expect(preview.submissions).toHaveLength(count)
    expect([preview.events.filter(event => event === "error"), preview.sent]).toEqual([[], []])
  })

  it("abandons a timed-out submission, ignores its late answer and restores the working path for the next edit (round 3 item 5)", async () => {
    const preview = previewHost({ timeoutMs: 1000 })
    preview.open()
    const navigation = preview.host.navigate({ path: "/published" })
    expect(preview.submissions).toHaveLength(1)
    expect(preview.submissions[0]).toMatchObject({ action: `${PREVIEW}/published` })
    expect(preview.submissions[0]!.fields).not.toHaveProperty("config")
    vi.advanceTimersByTime(1000)
    expect(await navigation).toEqual({ ok: false, error: { code: "preview.timeout" } })
    // A late ready from the timed-out published document does not bind it or call callbacks.
    preview.answer()
    preview.message("error", preview.nonce(), { code: "preview.config-invalid" })
    expect(preview.events).toEqual(["ready"])
    // The next structural edit targets the previous working path and carries the configuration.
    const edit = preview.host.submitStructural()
    expect(preview.submissions).toHaveLength(2)
    expect(preview.submissions[1]!.action).toBe(`${PREVIEW}/preview`)
    expect(JSON.parse(preview.submissions[1]!.fields.config!)).toEqual(profiles)
    expect(preview.submissions[1]!.fields).toMatchObject({ locale: "en" })
    preview.answer()
    expect(await edit).toEqual({ ok: true })
  })

  it("refuses unknown paths, paths without POST and bad values without ending the pending one", async () => {
    const preview = previewHost()
    preview.open()
    const pending = preview.host.submitStructural()
    const refusal = (reason: string) => ({ ok: false, error: { code: "preview.config-invalid", reason: { reason } } })
    for (const path of ["/other", "//evil.example", "/preview?locale=es", "", undefined]) {
      expect(await preview.host.navigate({ path: path as string })).toEqual(refusal("invalid-path"))
    }
    expect(await preview.host.navigate({ path: "/read-only" })).toEqual(refusal("missing-post-route"))
    for (const values of [{ getWorkingTheme: () => "inherit" }, { getWorkingMotion: () => "system" }, { getWorkingLocale: () => undefined }, { getWorkingConfig: () => { throw new Error("private") } }]) {
      const [[name, getter]] = Object.entries(values) as [[keyof typeof preview.getters, () => never]]
      preview.getters[name].mockImplementationOnce(getter)
      expect(await preview.host.submitStructural()).toEqual(refusal("working-values"))
    }
    expect(preview.submissions).toHaveLength(1)
    preview.answer()
    expect(await pending).toEqual({ ok: true })
  })
})

describe("messages of the bound document (C15)", () => {
  it("treats later errors and focus as runtime events and ignores a repeated ready", async () => {
    const preview = previewHost()
    preview.open()
    preview.message("error", LOAD, { code: "preview.config-invalid", reason: { field: "body" } })
    preview.message("error", LOAD)
    preview.message("focus-editor", LOAD)
    preview.message("ready", LOAD)
    expect(preview.events).toEqual(["ready", "error", "error", "focus"])
    expect(preview.errors[0]).toEqual({ code: "preview.config-invalid", reason: { field: "body" } })
    const pending = preview.host.submitStructural()
    const nonce = preview.nonce()
    preview.message("ready", LOAD)
    preview.message("error", LOAD)
    preview.message("focus-editor", LOAD)
    preview.message("focus-editor", nonce)
    expect(preview.events).toHaveLength(4)
    preview.answer()
    expect(await pending).toEqual({ ok: true })
    preview.message("error", nonce)
    preview.message("focus-editor", nonce)
    preview.message("focus-editor", LOAD)
    expect(preview.events.slice(4)).toEqual(["ready", "error", "focus"])
  })

  it("notifies focus from a bound error page (round 5 item 3)", () => {
    const preview = previewHost()
    preview.host.beginExternalLoad(LOAD)
    preview.message("error", LOAD)
    preview.message("focus-editor", LOAD)
    expect(preview.events).toEqual(["error", "focus"])
  })

  it("refreshes the bound answer on a same-correlation reload and keeps runtime errors (round 4 A1)", () => {
    const [first, second] = [updateOf(), updateOf(withActive(profiles, "product"))]
    const updates = (preview: ReturnType<typeof previewHost>) => preview.sent.map(item => item.message.update)
    // Error page -> reload ready: the last update is delivered and onReady fires.
    const fromError = previewHost()
    fromError.host.update(first)
    fromError.host.beginExternalLoad(LOAD)
    fromError.message("error", LOAD)
    expect(fromError.events).toEqual(["error"])
    expect(updates(fromError)).toEqual([])
    fromError.message("ready", LOAD)
    expect(fromError.events).toEqual(["error", "ready"])
    expect(updates(fromError)).toEqual([first])
    // Ready -> error by reload: updates stop reaching the error page; the next ready resumes them.
    const toError = previewHost()
    toError.open()
    toError.host.update(first)
    expect(updates(toError)).toEqual([first])
    toError.load()
    toError.load()
    toError.message("error", LOAD)
    toError.host.update(second)
    expect(updates(toError)).toEqual([first])
    expect(toError.events).toEqual(["ready", "error"])
    toError.message("ready", LOAD)
    expect(toError.events).toEqual(["ready", "error", "ready"])
    expect(updates(toError)).toEqual([first, second])
    // A normal execution error keeps the channel open.
    const runtime = previewHost()
    runtime.open()
    runtime.load()
    runtime.host.update(first)
    runtime.message("error", LOAD, { code: "preview.config-invalid", reason: { field: "body" } })
    runtime.message("error", LOAD)
    runtime.host.update(second)
    expect(updates(runtime)).toEqual([first, second])
  })

  it("refuses page messages with host-only codes, free text or nested detail", () => {
    const preview = previewHost()
    preview.open()
    for (const extra of [
      { code: "preview.superseded" }, { code: "preview.timeout" }, { code: "preview.disposed" }, { code: "preview.bootstrap-invalid" }, { code: "draft.not-found" },
      { reason: { text: "free text here" } }, { reason: { nested: { config: 1 } } }, { reason: "text" },
    ]) preview.message("error", LOAD, extra)
    expect(preview.events).toEqual(["ready"])
  })

  it("keeps a callback that throws from breaking the submission", async () => {
    const preview = previewHost()
    preview.open()
    const pending = preview.host.submitStructural()
    const push = vi.spyOn(preview.events, "push").mockImplementation(() => { throw new Error("host callback") })
    expect(() => preview.answer()).not.toThrow()
    push.mockRestore()
    expect(await pending).toEqual({ ok: true })
  })
})

describe("last PreviewUpdate (round 19 item 2)", () => {
  const [first, second] = [updateOf(), updateOf(withActive(profiles, "product"))]
  const updates = (preview: ReturnType<typeof previewHost>) => preview.sent.map(item => item.message.update)

  it("waits for the first ready and always names the preview origin", () => {
    const preview = previewHost()
    preview.host.update(first)
    preview.host.beginExternalLoad(LOAD)
    preview.host.update(second)
    expect(preview.sent).toEqual([])
    preview.message("ready", LOAD)
    expect(preview.sent).toEqual([{ message: { type: "morpheus:update", protocol: 1, update: second }, origin: PREVIEW }])
    preview.host.update(first)
    expect(updates(preview)).toEqual([second, first])
    expect(preview.sent.every(item => item.origin === PREVIEW)).toBe(true)
  })

  it("comes back after an editor reload of a dirty session and after the iframe reloads itself", () => {
    const preview = previewHost()
    preview.open()
    preview.host.update(first)
    preview.host.beginExternalLoad(correlation("n"))
    preview.message("ready", correlation("n"))
    preview.message("ready", correlation("n"))
    expect(updates(preview)).toEqual([first, first, first])
    expect(preview.events).toEqual(["ready", "ready"])
  })

  it("stays in its own tab", () => {
    const [left, right] = [previewHost(), previewHost()]
    left.open(correlation("l"))
    right.open(correlation("r"))
    left.host.update(first)
    right.message("ready", correlation("r"))
    expect([left.sent.length, right.sent.length]).toEqual([1, 0])
  })

  it("is dropped by an accepted submission, which already rendered it", async () => {
    const preview = previewHost()
    preview.open()
    preview.host.update(first)
    void preview.host.submitStructural()
    preview.answer()
    preview.message("ready", preview.nonce())
    preview.host.beginExternalLoad(correlation("n"))
    preview.message("ready", correlation("n"))
    expect(updates(preview)).toEqual([first])
  })

  it("is sent once after the ready when it was made during the submission", () => {
    const preview = previewHost()
    preview.open()
    preview.host.update(first)
    void preview.host.submitStructural()
    preview.host.update(second)
    expect(updates(preview)).toEqual([first])
    preview.answer()
    expect(updates(preview)).toEqual([first, second])
  })

  it("survives a refused submission without reaching the error page", () => {
    const preview = previewHost()
    preview.open()
    preview.host.update(first)
    void preview.host.submitStructural()
    preview.answer("error")
    preview.host.update(second)
    expect(updates(preview)).toEqual([first])
    preview.host.beginExternalLoad(correlation("n"))
    preview.message("ready", correlation("n"))
    expect(updates(preview)).toEqual([first, second])
  })

  it("never sends draft variables to a published document", () => {
    const preview = previewHost()
    preview.open()
    void preview.host.navigate({ path: "/published" })
    preview.host.update(first)
    preview.answer()
    preview.host.update(second)
    preview.message("ready", preview.nonce())
    expect(preview.sent).toEqual([])
    // Back on the draft, the POST renders the working configuration itself.
    void preview.host.navigate({ path: "/preview" })
    preview.answer()
    expect(preview.sent).toEqual([])
    preview.host.update(second)
    expect(updates(preview)).toEqual([second])
  })

  it("keeps a frozen copy and refuses anything a page would refuse", () => {
    const preview = previewHost()
    const update = structuredClone(first) as { theme: string }
    preview.host.update(update as never)
    update.theme = "dark"
    preview.open()
    expect(updates(preview)[0]?.theme).toBe("system")
    expect(Object.isFrozen(updates(preview)[0]?.variables.light.full)).toBe(true)
    for (const invalid of [{ ...first, pattern: "product" }, { ...first, locale: "es" }, { ...first, theme: "inherit" }, { ...first, rangeControls: { "--morpheus-radius": "1px" } }, null]) {
      expect(() => preview.host.update(invalid as never)).toThrow(TypeError)
    }
    expect(preview.sent).toHaveLength(1)
  })
})

describe("browser history (round 19 item 8)", () => {
  const history = { code: "preview.superseded", reason: { phase: "history" } }

  it("reports a document that returns with an old correlation and stops sending it updates", () => {
    const preview = previewHost()
    preview.open()
    void preview.host.submitStructural()
    preview.answer()
    preview.message("ready", LOAD)
    expect([preview.events, preview.errors]).toEqual([["ready", "ready", "error"], [history]])
    preview.host.update(updateOf())
    expect(preview.sent).toEqual([])
    // The editor synchronises again with a submission to the current path.
    void preview.host.submitStructural()
    expect(preview.submissions[1]?.action).toBe(`${PREVIEW}/preview`)
    preview.answer()
    expect(preview.events.at(-1)).toBe("ready")
  })

  it("reports a document that loads and never answers, as a browser error page for an old POST", () => {
    const preview = previewHost()
    preview.open()
    preview.load()
    void preview.host.submitStructural()
    preview.answer()
    preview.load()
    vi.advanceTimersByTime(60_000)
    expect(preview.errors).toEqual([])
    preview.load()
    vi.advanceTimersByTime(5000)
    expect(preview.errors).toEqual([history])
    vi.advanceTimersByTime(60_000)
    expect(preview.errors).toHaveLength(1)
  })

  it("does not mistake a page that answers after its load event, or a reload of the iframe, for history", () => {
    const preview = previewHost()
    preview.open()
    for (let index = 0; index < 2; index++) {
      void preview.host.submitStructural()
      preview.load()
      preview.answer()
    }
    preview.load()
    preview.message("ready", preview.nonce())
    vi.advanceTimersByTime(60_000)
    expect(preview.errors).toEqual([])
  })

  it("does not report history while a submission is pending", () => {
    const preview = previewHost()
    preview.open()
    void preview.host.submitStructural()
    preview.message("ready", LOAD)
    expect(preview.errors).toEqual([])
  })
})

describe("life of each document (preview round 1, item 1)", () => {
  // One letter-like step per browser event. `mute load` is a document that loads and never speaks.
  type Step = "get" | "post" | "load" | "ready" | "refused" | "runtime" | "first ready" | "timeout" | "wait" | "dispose"
  const T = "preview.timeout", H = "preview.superseded", E = "preview.config-invalid"
  it.each<[string, Step[], string[], boolean, boolean?]>([
    ["a load that answers before its load event", ["get", "ready", "load", "wait"], [], true],
    ["a load that answers after its load event", ["get", "load", "ready", "wait"], [], true],
    ["GET after a mute load", ["get", "load", "timeout", "get", "ready", "load", "wait"], [T], true],
    ["GET after a mute load, answering late", ["get", "load", "timeout", "get", "load", "ready", "wait"], [T], true],
    ["POST after a mute load", ["get", "load", "timeout", "post", "ready", "load", "wait"], [T], true],
    ["POST after a mute POST", ["get", "ready", "load", "post", "load", "timeout", "post", "ready", "load", "wait"], [], true],
    ["GET after a mute POST", ["get", "ready", "load", "post", "load", "timeout", "get", "ready", "load", "wait"], [], true],
    ["two mute loads and a good one", ["get", "load", "timeout", "get", "load", "timeout", "post", "ready", "load", "wait"], [T, T], true],
    ["a load replaced before its load event", ["get", "post", "load", "ready", "load", "wait"], [], true],
    ["a mute document that answers after the timeout", ["get", "load", "timeout", "ready", "wait"], [T], true],
    ["Back to a mute page", ["get", "ready", "load", "post", "ready", "load", "load", "wait", "wait"], [H], false],
    ["Back to a mute page after a mute load", ["get", "load", "timeout", "post", "ready", "load", "load", "wait", "wait"], [T, H], false],
    ["Back to a mute page after a runtime error", ["get", "ready", "load", "post", "ready", "load", "runtime", "load", "wait", "wait"], [E, H], false],
    ["Back to a mute page after several runtime errors", ["get", "ready", "load", "runtime", "runtime", "load", "wait", "wait"], [E, E, H], false],
    ["a runtime error before the load event", ["get", "ready", "runtime", "load", "wait"], [E], true],
    ["Back to a mute page after an error page", ["get", "ready", "load", "post", "refused", "load", "load", "wait"], [E, H], false],
    ["Back to the first GET", ["get", "ready", "load", "post", "ready", "load", "first ready", "load", "wait"], [H], false],
    ["Back to the first GET, whose load event comes first", ["get", "ready", "load", "post", "ready", "load", "load", "first ready", "wait"], [H], false],
    ["Back and a new submission", ["get", "ready", "load", "post", "ready", "load", "load", "wait", "post", "ready", "load", "wait"], [H], true],
    ["a new submission while a mute page is being timed", ["get", "ready", "load", "load", "post", "ready", "load", "wait"], [], true],
    ["a reload of the iframe itself", ["get", "ready", "load", "first ready", "load", "wait"], [], true],
    ["a reload of the iframe that answers after its load event", ["get", "ready", "load", "load", "first ready", "wait"], [], true],
    ["Back to a mute page after a reload of the iframe", ["get", "ready", "load", "first ready", "load", "load", "wait"], [H], false],
    ["a page that connects after its load event reports Back to the old document (round 4 A2)", ["get", "load", "ready", "post", "load", "ready", "load", "wait"], [H], false],
    ["a reload error page whose error precedes its load event stops updates without a false history warning (round 4 item 6)", ["get", "ready", "load", "refused", "load", "wait"], [E], false, true],
    ["chained submissions do not raise a false history warning (round 4 A2)", ["get", "ready", "post", "load", "post", "load", "ready", "load", "wait"], [], true],
    ["dispose while a mute page is being timed", ["get", "ready", "load", "load", "dispose", "wait"], [], false],
    ["dispose before the answer", ["get", "load", "dispose", "ready", "wait", "timeout"], [], false],
  ])("%s", (_name, steps, codes, connected, focusGiven) => {
    const preview = previewHost()
    let letter = 97
    let first = ""
    let current = ""
    for (const step of steps) {
      if (step === "get") {
        current = correlation(String.fromCharCode(letter++))
        first ||= current
        preview.host.beginExternalLoad(current)
      } else if (step === "post") {
        void preview.host.submitStructural()
        current = preview.nonce()
      } else if (step === "load") preview.load()
      else if (step === "ready") preview.message("ready", current)
      else if (step === "refused") preview.message("error", current)
      else if (step === "runtime") preview.message("error", current, { reason: { field: "section" } })
      else if (step === "first ready") preview.message("ready", first)
      else if (step === "dispose") preview.host.dispose()
      else vi.advanceTimersByTime(step === "wait" ? 5000 : 30_000)
    }
    expect(preview.errors.map(error => (error as { code: string }).code)).toEqual(codes)
    // The right document keeps its channel; any other one takes no update and moves no focus.
    preview.sent.length = 0
    preview.events.length = 0
    preview.host.update(updateOf())
    preview.message("focus-editor", current)
    expect([preview.sent.length, preview.events]).toEqual(connected ? [1, ["focus"]] : focusGiven ? [0, ["focus"]] : [0, []])
  })
})

describe("preview round 1 adjustments", () => {
  it("drops the last update only for an accepted draft submission", () => {
    const preview = previewHost()
    preview.open()
    const update = updateOf()
    preview.host.update(update)
    void preview.host.navigate({ path: "/published" })
    preview.answer()
    // The published page did not render the working design: the next draft document still needs it.
    preview.host.beginExternalLoad(correlation("n"))
    preview.message("ready", correlation("n"))
    expect(preview.sent.map(item => item.message.update)).toEqual([update, update])
    void preview.host.submitStructural()
    preview.answer()
    preview.host.beginExternalLoad(correlation("m"))
    preview.message("ready", correlation("m"))
    expect(preview.sent).toHaveLength(2)
  })

  it("refuses an iframe that is not mounted", () => {
    const options: PreviewHostOptions = { document, window, getWorkingConfig: () => null, getWorkingLocale: () => "en", getWorkingTheme: () => "dark", getWorkingMotion: () => "full" }
    const frame = { name: "preview", postMessage: () => {}, contentWindow: null }
    expect(() => createPreviewHost(frame, binding, options)).toThrow(TypeError)
    expect(() => createPreviewHost({ ...frame, contentWindow: undefined as never }, binding, options)).toThrow(TypeError)
    expect(() => createPreviewHost({ ...frame, contentWindow: window }, binding, options)).not.toThrow()
  })

  it.each(["//preview.example.com:4443/preview", "//preview.example.com/preview", "//host/preview", "//host:4443/preview"])("refuses the path %s even when it leads back to the preview", path => {
    for (const previewOrigin of [PREVIEW, "https://preview.example.com", "https://host", "https://host:4443"]) {
      const value = bind({ previewOrigin, previewPaths: [path], routeTargets: { [`GET ${path}`]: { kind: "draft" } }, initial: { path, target: { kind: "draft" } } })
      expect(validateEditorPreviewBinding(value), previewOrigin).toMatchObject({ ok: false, error: { reason: { field: "previewPaths" } } })
    }
  })
})
