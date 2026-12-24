// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PreviewUpdate } from "../src/preview/index.ts"
import { previewMessageSchema } from "../src/preview/index.ts"
import type { ResolvedPreviewUpdate } from "../src/preview/client.ts"
import { connectPreview, PreviewBootstrapError } from "../src/preview/client.ts"
import { renderPreviewBootstrap } from "../src/preview/server.ts"
import { toCssVariables } from "../src/css/index.ts"
import { profiles } from "./fixtures.ts"
import { resolved, updateOf } from "./preview-client-helpers.ts"
import { EDITOR, LOAD, PREVIEW } from "./preview-helpers.ts"

const SLOT = Symbol.for("morpheus.preview.bootstrap")
const slots = globalThis as unknown as Record<symbol, unknown>
const DARK = "(prefers-color-scheme: dark)"
const REDUCED = "(prefers-reduced-motion: reduce)"
const update = updateOf()
const allowedVariables = Object.keys(update.variables.light.full) as `--morpheus-${string}`[]
const allowedRangeControls = ["--morpheus-control-reading-width"] as const

/** Runs the server bootstrap as the page would. */
function bootstrap(status: Parameters<typeof renderPreviewBootstrap>[0]["status"] = "ready", resultNonce = LOAD) {
  const html = renderPreviewBootstrap({ resultNonce, status, cspNonce: "csp-nonce" })
  const code = /^<script nonce="csp-nonce">(.*)<\/script>$/.exec(html)?.[1]
  if (code === undefined) throw new Error(html)
  new Function(code)()
}

let media: Record<string, { matches: boolean; listeners: Set<() => void> }>
let sent: { message: unknown; origin: string }[]
let parent: Window
const connections: { dispose(): void }[] = []
beforeEach(() => {
  media = { [DARK]: { matches: false, listeners: new Set() }, [REDUCED]: { matches: false, listeners: new Set() } }
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() { return media[query]!.matches },
    addEventListener: (_: string, listener: () => void) => { media[query]!.listeners.add(listener) },
    removeEventListener: (_: string, listener: () => void) => { media[query]!.listeners.delete(listener) },
  }))
  sent = []
  parent = { postMessage: (message: unknown, origin: string) => { sent.push({ message, origin }) } } as unknown as Window
  vi.stubGlobal("parent", parent)
})
afterEach(() => {
  for (const connection of connections.splice(0)) connection.dispose()
  delete slots[SLOT]
  vi.unstubAllGlobals()
})

const change = (query: string, matches: boolean) => {
  media[query]!.matches = matches
  for (const listener of [...media[query]!.listeners]) listener()
}

function connect() {
  const applied: ResolvedPreviewUpdate[] = []
  const connection = connectPreview({ editorOrigin: EDITOR, allowedVariables, allowedRangeControls, apply: value => { applied.push(value) } })
  connections.push(connection)
  const deliver = (value: unknown, from: { origin?: string; source?: unknown } = {}) => window.dispatchEvent(new MessageEvent("message", {
    data: { type: "morpheus:update", protocol: 1, update: value }, origin: from.origin ?? EDITOR, source: (from.source ?? parent) as Window,
  }))
  return { applied, connection, deliver }
}

describe("renderPreviewBootstrap (C15)", () => {
  it("only registers a frozen slot", () => {
    bootstrap()
    expect(slots[SLOT]).toEqual({ resultNonce: LOAD, status: "ready" })
    expect(Object.isFrozen(slots[SLOT])).toBe(true)
    bootstrap({ error: { code: "preview.config-invalid" } })
    expect(slots[SLOT]).toEqual({ resultNonce: LOAD, status: { error: { code: "preview.config-invalid" } } })
  })

  it.each<[string, Record<string, unknown>]>([
    ["a short nonce", { resultNonce: "short" }],
    ["a nonce that ends the script", { resultNonce: "</script><script>alert(1)//" }],
    ["an unknown status", { status: "error" }],
    ["an unknown code", { status: { error: { code: "</script>" } } }],
    ["a host-only code", { status: { error: { code: "preview.timeout" } } }],
    ["the client-only code", { status: { error: { code: "preview.bootstrap-invalid" } } }],
    ["a comparison code", { status: { error: { code: "draft.not-found" } } }],
    ["a CSP nonce with a quote", { cspNonce: 'a" onload="x' }],
    ["a CSP nonce with a tag", { cspNonce: "a<b" }],
    ["an empty CSP nonce", { cspNonce: "" }],
  ])("throws for %s", (_name, overrides) => {
    expect(() => renderPreviewBootstrap({ resultNonce: LOAD, status: "ready", cspNonce: "abc", ...overrides } as never)).toThrow(TypeError)
  })
})

describe("connectPreview handshake (C15)", () => {
  it("consumes the slot once and sends one ready to the editor", () => {
    bootstrap()
    connect()
    expect(sent).toEqual([{ message: { type: "morpheus:ready", protocol: 1, nonce: LOAD }, origin: EDITOR }])
    expect(SLOT in globalThis).toBe(false)
    expect(connect).toThrow(PreviewBootstrapError)
    expect(sent).toHaveLength(1)
  })

  it("sends only the error of an error page, never ready", () => {
    bootstrap({ error: { code: "preview.locale-unavailable" } })
    connect()
    expect(sent.map(item => item.message)).toEqual([{ type: "morpheus:error", protocol: 1, nonce: LOAD, code: "preview.locale-unavailable" }])
  })

  it.each<[string, unknown]>([
    ["missing", undefined],
    ["without a nonce", { status: "ready" }],
    ["with a malformed nonce", { resultNonce: "x", status: "ready" }],
    ["with an unknown status", { resultNonce: LOAD, status: "error" }],
    ["with a host-only code", { resultNonce: LOAD, status: { error: { code: "preview.disposed" } } }],
    ["with extra data", { resultNonce: LOAD, status: "ready", config: {} }],
  ])("throws the client-only error for a slot %s and sends nothing", (_name, value) => {
    if (value !== undefined) slots[SLOT] = value
    let failure: unknown
    try { connect() } catch (error) { failure = error }
    expect(failure).toBeInstanceOf(PreviewBootstrapError)
    expect(failure).toMatchObject({ name: "PreviewBootstrapError", code: "preview.bootstrap-invalid" })
    expect(sent).toEqual([])
    expect(SLOT in globalThis).toBe(false)
  })

  it("refuses unusable options without sending anything", () => {
    for (const overrides of [{ editorOrigin: "*" }, { editorOrigin: "http://editor.example.com" }, { editorOrigin: undefined }, { apply: null }, { allowedVariables: ["--other"] }, { allowedVariables: ["--morpheus-control-x"] }, { allowedRangeControls: ["--morpheus-radius"] }]) {
      bootstrap()
      const slot = slots[SLOT]
      expect(() => connectPreview({ editorOrigin: EDITOR, allowedVariables, allowedRangeControls, apply: () => {}, ...overrides } as never)).toThrow(TypeError)
      expect(slots[SLOT], JSON.stringify(overrides)).toBe(slot)
    }
    expect(sent).toEqual([])
    // The page can still connect with the bootstrap it was given.
    connect()
    expect(sent).toHaveLength(1)
  })

  it("sends only the code and reason of a reported error", () => {
    bootstrap()
    const { connection } = connect()
    connection.reportError({ code: "preview.config-invalid", reason: { field: "body" }, type: "morpheus:ready", nonce: "x".repeat(24), protocol: 1, config: profiles } as never)
    expect(sent.at(-1)?.message).toEqual({ type: "morpheus:error", protocol: 1, nonce: LOAD, code: "preview.config-invalid", reason: { field: "body" } })
    connection.reportError({ code: "preview.config-invalid", type: "morpheus:focus-editor" } as never)
    expect(sent.at(-1)?.message).toEqual({ type: "morpheus:error", protocol: 1, nonce: LOAD, code: "preview.config-invalid" })
    expect(() => connection.reportError(null as never)).toThrow(TypeError)
  })

  it("sends ready again only when the browser restores the page from its cache", () => {
    bootstrap()
    const { connection } = connect()
    window.dispatchEvent(new Event("pageshow"))
    const restored = new Event("pageshow")
    Object.defineProperty(restored, "persisted", { value: true })
    window.dispatchEvent(restored)
    expect(sent.map(item => item.message)).toEqual([
      { type: "morpheus:ready", protocol: 1, nonce: LOAD },
      { type: "morpheus:ready", protocol: 1, nonce: LOAD },
    ])
    connection.dispose()
    window.dispatchEvent(restored)
    expect(sent).toHaveLength(2)
  })

  it("reports errors and focus only when the page asks, and nothing after dispose", () => {
    bootstrap()
    const { connection, applied, deliver } = connect()
    connection.reportError({ code: "preview.config-invalid", reason: { field: "section", index: 2 } })
    connection.focusEditor()
    expect(sent.slice(1)).toEqual([
      { message: { type: "morpheus:error", protocol: 1, nonce: LOAD, code: "preview.config-invalid", reason: { field: "section", index: 2 } }, origin: EDITOR },
      { message: { type: "morpheus:focus-editor", protocol: 1, nonce: LOAD }, origin: EDITOR },
    ])
    for (const error of [{ code: "preview.timeout" }, { code: "nope" }, { code: "preview.config-invalid", reason: { message: "free text with a name" } }]) {
      expect(() => connection.reportError(error as never)).toThrow(TypeError)
    }
    connection.dispose()
    connection.focusEditor()
    connection.reportError({ code: "preview.config-invalid" })
    deliver(update)
    change(DARK, true)
    expect([sent.length, applied.length]).toEqual([3, 0])
    expect(Object.values(media).every(state => state.listeners.size === 0)).toBe(true)
  })
})

describe("morpheus:update in the page (C15, C17, T15)", () => {
  it("round-trips toCssVariables with the reading width apart", () => {
    bootstrap()
    const { applied, deliver } = connect()
    deliver(update)
    const sets = toCssVariables(resolved(profiles))
    expect(applied).toEqual([{ theme: "light", motion: "full", variables: update.variables.light.full, rangeControls: { "--morpheus-control-reading-width": "72ch" } }])
    expect({ ...applied[0]!.variables, ...applied[0]!.rangeControls }).toEqual(sets.light.full)
    expect(Object.isFrozen(applied[0]) && Object.isFrozen(applied[0]!.variables)).toBe(true)
  })

  it("applies again when the media change, keeping system and the reduced floor after later updates", () => {
    bootstrap()
    const { applied, deliver } = connect()
    change(DARK, true)
    expect(applied).toEqual([])
    deliver(update)
    expect(applied.at(-1)).toMatchObject({ theme: "dark", motion: "full" })
    change(DARK, false)
    expect(applied.at(-1)).toMatchObject({ theme: "light", variables: update.variables.light.full })
    change(REDUCED, true)
    expect(applied.at(-1)).toMatchObject({ motion: "reduced", variables: { "--morpheus-duration": "0ms" } })
    deliver({ ...update, theme: "dark" })
    expect(applied.at(-1)).toMatchObject({ theme: "dark", motion: "reduced", variables: { "--morpheus-duration": "0ms" } })
    change(REDUCED, false)
    expect(applied.at(-1)).toMatchObject({ motion: "full", variables: { "--morpheus-duration": "200ms" } })
    deliver({ ...update, motion: "reduced" })
    expect(applied.at(-1)).toMatchObject({ motion: "reduced", variables: { "--morpheus-duration": "0ms" } })
  })

  it("reduces motion when the media cannot be observed", () => {
    vi.stubGlobal("matchMedia", undefined)
    bootstrap()
    const { applied, deliver } = connect()
    deliver(update)
    expect(applied).toMatchObject([{ theme: "light", motion: "reduced" }])
  })

  it("ignores another origin and another window", () => {
    bootstrap()
    const { applied, deliver } = connect()
    deliver(update, { origin: PREVIEW })
    deliver(update, { origin: "https://evil.example" })
    deliver(update, { source: window })
    expect(applied).toEqual([])
  })

  const variables = (edit: (map: Record<string, string>) => void, theme: "light" | "dark" = "dark", motion: "full" | "reduced" = "reduced") => {
    const next = structuredClone(update) as unknown as { variables: Record<string, Record<string, Record<string, string>>> }
    edit(next.variables[theme]![motion]!)
    return next
  }
  it.each<[string, unknown]>([
    ["a pattern", { ...update, pattern: "product" }],
    ["choice controls", { ...update, controls: { density: "compact" } }],
    ["a configuration", { ...update, config: profiles }],
    ["a locale", { ...update, locale: "es" }],
    ["an inherited theme", { ...update, theme: "inherit" }],
    ["a missing map", { ...update, variables: { light: update.variables.light } }],
    ["a control among the variables", variables(map => { map["--morpheus-control-reading-width"] = "72ch" })],
    ["a variable outside the list", variables(map => { map["--morpheus-extra"] = "1px" })],
    ["a missing variable", variables(map => { delete map["--morpheus-radius"] })],
    ["a color that is not hexadecimal", variables(map => { map["--morpheus-color-text"] = "red" }, "light", "full")],
    ["CSS in a color", variables(map => { map["--morpheus-color-text"] = "#000000;}" })],
    ["a function in a font", variables(map => { map["--morpheus-font-body"] = "url(//evil.example)" })],
    ["a quoted generic font", variables(map => { map["--morpheus-font-body"] = '"serif"' })],
    ["a negative length", variables(map => { map["--morpheus-radius"] = "-1px" })],
    ["another unit", variables(map => { map["--morpheus-radius"] = "1rem" })],
    ["a full duration in a reduced map", variables(map => { map["--morpheus-duration"] = "200ms" })],
    ["a range control outside the list", { ...update, rangeControls: { "--morpheus-control-other": "1px" } }],
    ["a range control without a unit", { ...update, rangeControls: { "--morpheus-control-reading-width": "72" } }],
    ["a range control that is not finite", { ...update, rangeControls: { "--morpheus-control-reading-width": "Infinitych" } }],
    ["an injected range control", { ...update, rangeControls: { "--morpheus-control-reading-width": "1px;color:red" } }],
  ])("refuses %s without applying anything", (_name, value) => {
    bootstrap()
    const { applied, deliver } = connect()
    deliver(value)
    expect(applied).toEqual([])
    expect(sent).toHaveLength(1)
  })

  it("accepts what toCssVariables emits for quoted capitals and negative ranges", () => {
    bootstrap()
    const applied: ResolvedPreviewUpdate[] = []
    connectPreview({ editorOrigin: EDITOR, allowedVariables, allowedRangeControls: ["--morpheus-control-offset"], apply: value => { applied.push(value) } })
    const next = structuredClone(update) as { variables: Record<string, Record<string, Record<string, string>>>; rangeControls: unknown }
    for (const group of Object.values(next.variables)) for (const map of Object.values(group)) map["--morpheus-font-body"] = '"Sans-Serif", "SYSTEM-UI", serif'
    next.rangeControls = { "--morpheus-control-offset": "-2px" }
    window.dispatchEvent(new MessageEvent("message", { data: { type: "morpheus:update", protocol: 1, update: next }, origin: EDITOR, source: parent }))
    expect(applied).toHaveLength(1)
  })

  it("refuses a well-formed range control outside the list the host allowed, and takes the allowed one", () => {
    bootstrap()
    const applied: ResolvedPreviewUpdate[] = []
    connectPreview({ editorOrigin: EDITOR, allowedVariables, allowedRangeControls: ["--morpheus-control-other"], apply: value => { applied.push(value) } })
    window.dispatchEvent(new MessageEvent("message", { data: { type: "morpheus:update", protocol: 1, update }, origin: EDITOR, source: parent }))
    expect(applied).toEqual([])
    const other = structuredClone(update) as { rangeControls: Record<string, string> }
    other.rangeControls = { "--morpheus-control-other": "2px" }
    window.dispatchEvent(new MessageEvent("message", { data: { type: "morpheus:update", protocol: 1, update: other }, origin: EDITOR, source: parent }))
    expect(applied).toHaveLength(1)
    expect(applied[0]?.rangeControls).toEqual({ "--morpheus-control-other": "2px" })
  })

  it("closes the four messages: unknown types, extra fields and other protocols are refused", () => {
    const messages = [
      { type: "morpheus:ready", protocol: 1, nonce: LOAD },
      { type: "morpheus:error", protocol: 1, nonce: LOAD, code: "preview.config-invalid" },
      { type: "morpheus:focus-editor", protocol: 1, nonce: LOAD },
      { type: "morpheus:update", protocol: 1, update: update as PreviewUpdate },
    ]
    for (const message of messages) {
      expect(previewMessageSchema.safeParse(message).success, message.type).toBe(true)
      for (const invalid of [{ ...message, extra: 1 }, { ...message, protocol: 2 }, { ...message, type: "morpheus:navigate" }]) {
        expect(previewMessageSchema.safeParse(invalid).success).toBe(false)
      }
    }
    expect(previewMessageSchema.safeParse({ type: "morpheus:ready", protocol: 1 }).success).toBe(false)
  })
})
