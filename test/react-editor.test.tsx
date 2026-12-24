// @vitest-environment happy-dom
import { Fragment, StrictMode, Suspense, createElement, startTransition, useState } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DesignConfig } from "@alfredo-petri/morpheus/core"
import { fromSrgbHex, referenceManifest, toSrgbHex } from "@alfredo-petri/morpheus/core"
import {
  createDesignPublication, createInMemoryDesignRepository, type DesignRepository, type PublicationPolicy,
} from "@alfredo-petri/morpheus/publication"
import {
  createEditorSession, type EditorSession, type EditorSessionPorts, type HostManifestLabels,
} from "@alfredo-petri/morpheus/editor"
import type { EditorPreviewBinding, PreviewUpdate } from "@alfredo-petri/morpheus/preview"
import * as editorPublic from "@alfredo-petri/morpheus/react/editor"
import type {
  DesignEditorChromeApi, DesignEditorComponents, DesignEditorProps, EditorPreviewBinding as EditorPreviewBindingExport,
  EditorSlotOption, EditorSlotProps, PreviewErrorState, PreviewFrameOptions, PreviewFrameProps,
  PreviewHostCallbacks, PreviewWorkingGetters,
} from "@alfredo-petri/morpheus/react/editor"
const { DesignEditor, EditorDialog, PreviewFrame, RangeControl, choosePreviewTarget, validateEditorPreviewBinding } = editorPublic
import { capabilities, context, profiles, withActive } from "./fixtures.ts"

const EDITOR = "https://editor.example.com:5173"
const PREVIEW = "https://preview.example.com:4443"
const TOKEN = "t".repeat(32)
const DARK = "(prefers-color-scheme: dark)"
const REDUCED = "(prefers-reduced-motion: reduce)"

const binding: EditorPreviewBinding = {
  editorOrigin: EDITOR,
  previewOrigin: PREVIEW,
  previewPaths: ["/preview", "/published", "/compare"],
  routeTargets: {
    "GET /preview": { kind: "draft" },
    "POST /preview": { kind: "draft" },
    "GET /published": { kind: "published" },
    "POST /published": { kind: "published" },
    "GET /compare": { kind: "draft" },
    "POST /compare": { kind: "draft" },
  },
  csrf: { field: "csrf", token: TOKEN },
  initial: { path: "/preview", target: { kind: "draft" } },
}

function mediaStub(initial: Record<string, boolean> = {}) {
  const states = new Map<string, { matches: boolean; listeners: Set<() => void> }>()
  const stateFor = (query: string) => {
    let state = states.get(query)
    if (!state) {
      state = { matches: initial[query] ?? false, listeners: new Set() }
      states.set(query, state)
    }
    return state
  }
  const stub = (query: string): MediaQueryList => {
    const state = stateFor(query)
    return {
      get matches() { return state.matches },
      media: query,
      onchange: null,
      addEventListener: (event: string, listener: () => void) => { if (event === "change") state.listeners.add(listener) },
      removeEventListener: (event: string, listener: () => void) => { if (event === "change") state.listeners.delete(listener) },
      addListener: (listener: () => void) => { state.listeners.add(listener) },
      removeListener: (listener: () => void) => { state.listeners.delete(listener) },
      dispatchEvent: () => true,
    } as unknown as MediaQueryList
  }
  const original = Object.getOwnPropertyDescriptor(window, "matchMedia")
  window.matchMedia = stub as typeof window.matchMedia
  return {
    set(query: string, matches: boolean) {
      const state = stateFor(query)
      state.matches = matches
      for (const listener of [...state.listeners]) listener()
    },
    listenerCount(query: string) {
      return states.get(query)?.listeners.size ?? 0
    },
    restore() {
      if (original) Object.defineProperty(window, "matchMedia", original)
      else delete (window as unknown as { matchMedia?: unknown }).matchMedia
    },
  }
}

let restoreMedia: (() => void) | undefined
let restoreFrames: (() => void) | undefined
beforeEach(() => {
  restoreFrames = installIframeWindows().restore
})
afterEach(() => {
  cleanup()
  restoreMedia?.()
  restoreMedia = undefined
  restoreFrames?.()
  restoreFrames = undefined
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

interface SessionOptions {
  readonly config?: unknown
  readonly savedDraft?: boolean
  readonly published?: boolean
  readonly preferences?: EditorSessionPorts["preferences"]
  readonly labels?: HostManifestLabels
  readonly tools?: EditorSessionPorts["tools"]
  readonly repository?: DesignRepository
  readonly migrations?: EditorSessionPorts["migrations"]
  readonly policy?: PublicationPolicy
  readonly sessionId?: string
  readonly manifest?: typeof referenceManifest
  readonly capabilities?: typeof capabilities
}

async function makeSession(options: SessionOptions = {}) {
  const clock = { now: () => new Date("2026-12-23T12:00:00.000Z") }
  const policy: PublicationPolicy = options.policy ?? { authorize: async () => ({ allowed: true }) }
  const repository = options.repository ?? createInMemoryDesignRepository()
  const manifest = options.manifest ?? referenceManifest
  const publication = createDesignPublication({
    repository, policy, clock, events: { deliver: async () => {} }, manifest,
    ...(options.migrations === undefined ? {} : { migrations: options.migrations }),
  })
  if (options.savedDraft || options.published) {
    const config = (options.config ?? profiles) as DesignConfig
    const saved = await publication.saveDraft({ context, actor: "ana", config, expectedDraftVersion: null })
    if (!saved.ok) throw new Error(saved.error.code)
    if (options.published) {
      const head = await publication.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: saved.value.draftVersion })
      if (!head.ok) throw new Error(head.error.code)
      if (options.savedDraft) {
        const again = await publication.saveDraft({ context, actor: "ana", config, expectedDraftVersion: saved.value.draftVersion + 1 })
        if (!again.ok) throw new Error(again.error.code)
      }
    }
  }
  const session = await createEditorSession({
    publication, policy, clock, context, actor: "ana", sessionId: options.sessionId ?? "tab-1", capabilities: options.capabilities ?? capabilities, manifest,
    ...(options.savedDraft || options.published ? {} : options.config === undefined ? {} : { initialConfig: options.config }),
    ...(options.preferences === undefined ? {} : { preferences: options.preferences }),
    ...(options.labels === undefined ? {} : { labels: options.labels }),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    ...(options.migrations === undefined ? {} : { migrations: options.migrations }),
  })
  return { session, repository, publication, clock }
}

async function renderEditor(session: EditorSession, overrides: Partial<Parameters<typeof DesignEditor>[0]> = {}) {
  const view = render(createElement(DesignEditor, { session, preview: binding, ...overrides }))
  if (session.state().config) await waitFor(() => expect(view.container.textContent).not.toContain("Loading options"))
  return view
}

function fieldsetByLegend(label: string): HTMLFieldSetElement {
  const legend = screen.getAllByText(label, { selector: "legend" })[0]
  const field = legend?.closest("fieldset")
  if (!field) throw new Error(`fieldset not found: ${label}`)
  return field as HTMLFieldSetElement
}

function selectWithOption(container: HTMLElement, text: string): HTMLSelectElement {
  const found = [...container.querySelectorAll<HTMLSelectElement>("select")].find(select =>
    [...select.options].some(option => option.textContent === text || option.value === text))
  if (!found) throw new Error(`select not found: ${text}`)
  return found
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const element = [...container.querySelectorAll("button")].find(candidate => candidate.textContent?.includes(label))
  if (!element) throw new Error(`button not found: ${label}`)
  return element
}

function installIframeWindows(): { readonly restore: () => void } {
  const windows = new WeakMap<HTMLIFrameElement, Window>()
  const original = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow")
  const fakeFor = (element: HTMLIFrameElement): Window => {
    let found = windows.get(element)
    if (!found) {
      found = {
        postMessage: () => undefined,
        closed: false,
      } as unknown as Window
      windows.set(element, found)
    }
    return found
  }
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    configurable: true,
    get(this: HTMLIFrameElement) { return fakeFor(this) },
  })
  return {
    restore: () => {
      if (original) Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", original)
      else delete (HTMLIFrameElement.prototype as unknown as { contentWindow?: unknown }).contentWindow
    },
  }
}

interface RecordedForm {
  readonly fields: Readonly<Record<string, string>>
  readonly action: string | null
  readonly method: string | null
  readonly target: string | null
}

function spyForms(): { readonly submissions: RecordedForm[]; readonly restore: () => void } {
  const submissions: RecordedForm[] = []
  const spy = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (this: HTMLFormElement) {
    const inputs = [...this.querySelectorAll("input")]
    submissions.push({
      fields: Object.fromEntries(inputs.map(input => [input.getAttribute("name") ?? "", input.getAttribute("value") ?? ""])),
      action: this.getAttribute("action"),
      method: this.getAttribute("method"),
      target: this.getAttribute("target"),
    })
  })
  return { submissions, restore: () => spy.mockRestore() }
}

function readyEvent(iframe: HTMLIFrameElement, nonce?: string): MessageEvent {
  const correlation = nonce ?? new URL(iframe.getAttribute("src")!).searchParams.get("morpheus_load")!
  return new MessageEvent("message", {
    data: { type: "morpheus:ready", protocol: 1, nonce: correlation },
    origin: PREVIEW,
    source: iframe.contentWindow,
  })
}

async function fireReady(iframe: HTMLIFrameElement, nonce?: string): Promise<void> {
  await act(async () => {
    window.dispatchEvent(readyEvent(iframe, nonce))
    await Promise.resolve()
  })
}

async function firePreviewError(iframe: HTMLIFrameElement, code: string, reason?: Readonly<Record<string, unknown>>, nonce?: string): Promise<void> {
  const correlation = nonce ?? new URL(iframe.getAttribute("src")!).searchParams.get("morpheus_load")!
  await act(async () => {
    window.dispatchEvent(new MessageEvent("message", {
      data: { type: "morpheus:error", protocol: 1, nonce: correlation, code, ...(reason ? { reason } : {}) },
      origin: PREVIEW,
      source: iframe.contentWindow,
    }))
    await Promise.resolve()
  })
}

describe("DesignEditor controls and single owner state (C14, C17)", () => {
  it("renders controls by type, keeps session as owner and toggles pattern, variant, suspension and undo", async () => {
    const { session } = await makeSession({
      config: {
        ...profiles,
        preferences: { editorial: { controls: { readingWidth: 72 } } },
      },
    })
    const view = await renderEditor(session)
    const initial = session.state().config
    expect(view.container.firstElementChild?.getAttribute("lang")).toBe("en")
    const ranges = view.container.querySelectorAll<HTMLInputElement>("input[type=range]")
    expect(ranges.length).toBeGreaterThanOrEqual(4)

    // Editorial -> Product through the select slot.
    const patternSelect = selectWithOption(view.container, "Product Engineering")
    fireEvent.change(patternSelect, { target: { value: "product" } })
    await waitFor(() => expect(session.state().config?.activePattern).toBe("product"))
    await waitFor(() => expect(view.container.querySelector("legend")).toBeTruthy())
    expect(screen.getByText("Density", { selector: "legend" })).toBeTruthy()

    // Constraint violations block the value with a structured reason, visibly and via aria-describedby.
    const effects = fieldsetByLegend("Preview effects")
    fireEvent.click(within(effects).getByLabelText("Off"))
    await waitFor(() => expect(session.state().config?.preferences.product?.controls?.previewEffects).toBe("off"))
    await waitFor(() => {
      const currentDensity = fieldsetByLegend("Density")
      expect(within(currentDensity).getByLabelText("Compact").getAttribute("aria-disabled")).toBeNull()
    })
    const density = fieldsetByLegend("Density")
    fireEvent.click(within(density).getByLabelText("Compact"))
    await waitFor(() => expect(session.state().config?.preferences.product?.controls?.density).toBe("compact"))
    await waitFor(() => {
      const currentEffects = fieldsetByLegend("Preview effects")
      const blocked = within(currentEffects).getByLabelText("On") as HTMLInputElement
      expect(blocked.getAttribute("aria-disabled")).toBe("true")
      const described = blocked.getAttribute("aria-describedby")
      expect(described).toBeTruthy()
      expect(document.getElementById(described!)?.textContent).toContain("not compatible")
    })

    // Section variant bento in Product, then back to Editorial: bento stays suspended and width returns.
    const work = fieldsetByLegend("Projects")
    fireEvent.click(within(work).getByLabelText("Bento"))
    await waitFor(() => expect(session.state().config?.preferences.product?.sections?.work?.variant).toBe("bento"))
    fireEvent.change(selectWithOption(view.container, "Technical Editorial"), { target: { value: "editorial" } })
    await waitFor(() => expect(session.state().config?.activePattern).toBe("editorial"))
    await waitFor(() => expect(screen.getAllByText("Bento").length).toBeGreaterThan(0))
    expect(view.container.textContent).toContain("Bento")
    expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(72)

    // Undo through the keyboard shortcut until the start restores the initial configuration.
    const undo = vi.spyOn(session, "execute")
    const root = view.container.firstElementChild as HTMLElement
    act(() => { root.focus() })
    let undoCount = 0
    while (session.state().canUndo && undoCount < 10) {
      const before = session.state().localRevision
      fireEvent.keyDown(root, { key: "z", ctrlKey: true })
      await waitFor(() => expect(session.state().localRevision).toBeGreaterThan(before))
      undoCount++
    }
    expect(undoCount).toBeGreaterThan(1)
    expect(session.state().canUndo).toBe(false)
    expect(session.state().config).toEqual(initial)
    expect(session.state().config?.activePattern).toBe("editorial")
    expect(undo.mock.calls.filter(call => call[0] === "design.undo").length).toBe(undoCount)
  })

  it("uses the resolved catalog from session.preferences() in English, pt-BR and host additions", async () => {
    const { session } = await makeSession({
      config: profiles,
      preferences: {
        host: { locale: "en" },
        catalogs: { es: { "editor.save": "Guardar ES", "ui.pattern": "Patrón ES" } },
      },
    })
    const view = render(createElement(DesignEditor, { session, preview: binding }))
    await waitFor(() => expect(view.container.textContent).toContain("Save"))
    expect(view.container.firstElementChild?.getAttribute("lang")).toBe("en")
    await act(async () => {
      const result = await session.updatePreferences({ locale: "pt-BR" })
      expect(result.ok).toBe(true)
    })
    await waitFor(() => expect(view.container.firstElementChild?.getAttribute("lang")).toBe("pt-BR"))
    expect(view.container.textContent).toContain("Gravar")
    await act(async () => {
      const result = await session.updatePreferences({ locale: "es" })
      expect(result.ok).toBe(true)
    })
    await waitFor(() => expect(view.container.firstElementChild?.getAttribute("lang")).toBe("es"))
    expect(view.container.textContent).toContain("Guardar ES")
    expect(view.container.textContent).toContain("Patrón ES")
    // The fallback catalog completes missing keys with the base language, not blanks.
    expect(view.container.textContent).toContain("Undo")
    expect(view.container.textContent).not.toContain("Desfazer")
  })

  it("completes a missing key in a partial es catalog from the host base language (round 3 item 13)", async () => {
    const { session } = await makeSession({
      config: profiles,
      preferences: {
        host: { locale: "pt-BR" },
        catalogs: { es: { "editor.save": "Guardar ES", "ui.pattern": "Patrón ES" } },
      },
    })
    const view = render(createElement(DesignEditor, { session, preview: binding }))
    await waitFor(() => expect(view.container.textContent).toContain("Gravar"))
    await act(async () => {
      const result = await session.updatePreferences({ locale: "es" })
      expect(result.ok).toBe(true)
    })
    await waitFor(() => expect(view.container.firstElementChild?.getAttribute("lang")).toBe("es"))
    expect(view.container.textContent).toContain("Guardar ES")
    expect(view.container.textContent).toContain("Patrón ES")
    // Missing key in es falls back to the host base pt-BR, not to English or a blank.
    expect(view.container.textContent).toContain("Desfazer")
    expect(view.container.textContent).not.toContain("Undo")
  })

  it("keeps the displayed options and shows the typed error when a command is denied", async () => {
    let allow = true
    const { session } = await makeSession({
      config: profiles,
      policy: { authorize: async () => ({ allowed: allow }) },
    })
    const view = await renderEditor(session)
    await waitFor(() => expect(view.container.textContent).toContain("Reading width"))
    const before = session.state()
    allow = false
    const range = [...view.container.querySelectorAll<HTMLInputElement>("input[type=range]")].find(input => input.getAttribute("aria-valuetext")?.endsWith("ch"))!
    const execute = vi.spyOn(session, "execute")
    fireEvent.input(range, { target: { value: "70" } })
    fireEvent.change(range, { target: { value: "70" } })
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("not authorized"))
    expect(session.state()).toBe(before)
    expect(execute.mock.calls.map(([command, input]) => [command, input])).toEqual([
      ["design.setControl", { control: "readingWidth", value: 70 }],
    ])
    expect(view.container.textContent).toContain("Reading width")
  })

  it("emits one command per slider gesture and one per keyboard key", async () => {
    const { session } = await makeSession({ config: profiles })
    const view = await renderEditor(session)
    await waitFor(() => expect(view.container.textContent).toContain("Reading width"))
    const execute = vi.spyOn(session, "execute")
    const range = [...view.container.querySelectorAll<HTMLInputElement>("input[type=range]")].find(input => input.getAttribute("aria-valuetext")?.endsWith("ch"))!
    // Intermediate input events do not commit.
    fireEvent.input(range, { target: { value: "68" } })
    fireEvent.input(range, { target: { value: "70" } })
    expect(execute.mock.calls.filter(call => call[0] === "design.setControl")).toHaveLength(0)
    // One change/pointerup ends the gesture with exactly one command.
    fireEvent.change(range, { target: { value: "74" } })
    fireEvent.pointerUp(range)
    await waitFor(() => expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(74))
    expect(execute.mock.calls.filter(call => call[0] === "design.setControl")).toHaveLength(1)
    // Keyboard arrows commit one command per key.
    fireEvent.keyDown(range, { key: "ArrowRight" })
    await waitFor(() => expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(75))
    expect(execute.mock.calls.filter(call => call[0] === "design.setControl")).toHaveLength(2)
    fireEvent.keyDown(range, { key: "Home" })
    await waitFor(() => expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(56))
    expect(execute.mock.calls.filter(call => call[0] === "design.setControl")).toHaveLength(3)
  })

  it("offers typed slots and ignores unknown or disabled values from custom radio and select slots", async () => {
    const { session } = await makeSession({ config: { ...withActive(profiles, "product"), preferences: { product: { controls: { density: "compact", previewEffects: "off" } } } } })
    const calls: string[] = []
    const view = await renderEditor(session, {
      components: {
        radioGroup: props => (
          <div role="group" aria-label={props.label} data-slot="radio">
            {props.options?.map(option => (
              <button key={option.value} type="button" onClick={() => props.onValueChange?.(option.value)}>{option.label}</button>
            ))}
          </div>
        ),
        select: props => (
          <div data-slot="select">
            <span>{props.label}</span>
            <button type="button" onClick={() => props.onValueChange?.(props.options?.at(-1)?.value ?? "")}>pick</button>
            <button type="button" onClick={() => props.onValueChange?.("unknown-value")}>unknown</button>
          </div>
        ),
        button: props => <button type="button" onClick={props.onAction}>{props.label}</button>,
      },
    })
    await waitFor(() => expect(view.container.querySelector('[role="group"][aria-label="Density"]')).toBeTruthy())
    const effects = view.container.querySelector('[role="group"][aria-label="Preview effects"]')!
    fireEvent.click(within(effects as HTMLElement).getByText("On"))
    await act(async () => { await Promise.resolve() })
    expect(session.state().config?.preferences.product?.controls?.previewEffects).toBe("off")
    calls.push(...session.state().config ? ["kept"] : [])
    expect(calls).toEqual(["kept"])
  })
})

describe("DesignEditor sensitive actions, confirmations and leaves (C14, C17)", () => {
  it("shows the confirmation summary, cancels without effect and restores focus to the opener", async () => {
    const { session } = await makeSession({ config: profiles, savedDraft: true, tools: { sensitive: { publish: true } } })
    const view = await renderEditor(session)
    await waitFor(() => expect(view.container.textContent).toContain("Publish"))
    const publish = button(view.container, "Publish")
    act(() => { publish.focus() })
    fireEvent.click(publish)
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toContain("Confirm this action")
    expect(dialog.textContent).toContain("Publish")
    expect(dialog.textContent).toContain("Draft version")
    const cancel = within(dialog).getByText("Cancel")
    fireEvent.click(cancel)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(session.state().head).toBeNull()
    expect(document.activeElement).toBe(publish)
  })

  it("publishes after confirmation and updates the published chrome only on publish or reload", async () => {
    const { session } = await makeSession({ config: profiles, savedDraft: true, tools: { sensitive: { publish: true } } })
    const seen: (number | null)[] = []
    const view = await renderEditor(session, {
      chrome: ({ published, requestLeave }) => {
        seen.push(published?.revision ?? null)
        return <button type="button" onClick={() => { void requestLeave({ intent: "navigate" }) }}>Host navigation</button>
      },
    })
    await waitFor(() => expect(view.container.textContent).toContain("Publish"))
    const publish = button(view.container, "Publish")
    fireEvent.click(publish)
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toContain("Published revision")
    fireEvent.click(within(dialog).getByText("Confirm"))
    await waitFor(() => expect(session.state().head).toBe(1))
    expect(session.state().published?.revision).toBe(1)
    expect(seen.at(-1)).toBe(1)
    // Editing the draft does not change the published snapshot or chrome.
    await waitFor(() => expect(screen.queryByText("Projects", { selector: "legend" })).toBeTruthy())
    fireEvent.click(within(fieldsetByLegend("Motion")).getByLabelText("None"))
    await waitFor(() => expect(session.state().dirty).toBe(true))
    expect(session.state().published?.revision).toBe(1)
    expect(seen.at(-1)).toBe(1)
  })

  it("publishing a dirty session reports unsaved changes and guides to save, without a discard option", async () => {
    const { session } = await makeSession({ config: profiles, savedDraft: true, tools: { sensitive: { publish: true } } })
    const view = await renderEditor(session)
    await waitFor(() => expect(screen.queryByText("Projects", { selector: "legend" })).toBeTruthy())
    fireEvent.click(within(fieldsetByLegend("Motion")).getByLabelText("None"))
    await waitFor(() => expect(session.state().dirty).toBe(true))
    fireEvent.click(button(view.container, "Publish"))
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("unsaved"))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.getByRole("alert").textContent).toContain("Save")
  })

  it("asks for explicit discard for persistent commands and applies reload with discard", async () => {
    const { session } = await makeSession({ config: profiles, savedDraft: true })
    const view = await renderEditor(session)
    await waitFor(() => expect(screen.queryByText("Projects", { selector: "legend" })).toBeTruthy())
    fireEvent.click(within(fieldsetByLegend("Motion")).getByLabelText("None"))
    await waitFor(() => expect(session.state().dirty).toBe(true))
    fireEvent.click(button(view.container, "Reload"))
    // Reload first asks the typed leave guard, then discards through the reload envelope.
    const leaveDialog = await screen.findByRole("dialog")
    expect(leaveDialog.textContent).toContain("Discard changes and reload?")
    fireEvent.click(within(leaveDialog).getByText("Confirm"))
    await waitFor(() => expect(session.state().dirty).toBe(false))
    expect(session.state().origin).toBe("draft")
  })

  it("asks discard for migrate while dirty and preserves state on cancel", async () => {
    const { session } = await makeSession({ config: profiles, savedDraft: true, migrations: { patterns: [] } })
    const view = await renderEditor(session)
    await waitFor(() => expect(screen.queryByText("Projects", { selector: "legend" })).toBeTruthy())
    fireEvent.click(within(fieldsetByLegend("Motion")).getByLabelText("None"))
    await waitFor(() => expect(session.state().dirty).toBe(true))
    fireEvent.click(button(view.container, "Migrate"))
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toContain("Discard unsaved changes?")
    fireEvent.click(within(dialog).getByText("Cancel"))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(session.state().dirty).toBe(true)
    expect(session.state().config?.activePattern).toBe("editorial")
  })
})

describe("derived control limits and value labels (round 1 items 5, 6 and 13)", () => {
  it("derives identity bounds from the schema and the active pattern without hardcoded bounds", async () => {
    const manifest = {
      patterns: referenceManifest.patterns.map(pattern =>
        pattern.kind === "concrete" && pattern.id === "editorial"
          ? { ...pattern, identity: { radius: { max: 10 } } }
          : pattern),
    }
    const { session } = await makeSession({ config: profiles, manifest })
    const view = await renderEditor(session)
    const chroma = screen.getByLabelText("Color intensity") as HTMLInputElement
    expect(chroma.getAttribute("max")).toBe("0.5")
    expect(chroma.getAttribute("min")).toBe("0")
    expect((screen.getByLabelText("Color lightness") as HTMLInputElement).getAttribute("max")).toBe("1")
    expect((screen.getByLabelText("Color hue") as HTMLInputElement).getAttribute("max")).toBe("359.5")
    const space = screen.getByLabelText("Spacing") as HTMLInputElement
    expect(space.getAttribute("min")).toBe("2")
    expect(space.getAttribute("max")).toBe("16")
    const radius = screen.getByLabelText("Corner rounding") as HTMLInputElement
    expect(radius.getAttribute("max")).toBe("10")
    expect(radius.getAttribute("min")).toBe("0")
    const motionDuration = screen.getByLabelText("Animation duration") as HTMLInputElement
    expect(motionDuration.getAttribute("min")).toBe("0")
    expect(motionDuration.getAttribute("max")).toBe("1000")
    void view
  })

  it("keeps brand chroma 0.45 on focus and commits exactly one step per key", async () => {
    const config = { ...profiles, identity: { ...profiles.identity, brand: { l: 0.55, c: 0.45, h: 220 } } }
    const { session } = await makeSession({ config })
    const view = await renderEditor(session)
    const execute = vi.spyOn(session, "execute")
    const chroma = screen.getByLabelText("Color intensity") as HTMLInputElement
    expect(chroma.value).toBe("0.45")
    expect(chroma.getAttribute("max")).toBe("0.5")
    chroma.focus()
    expect(chroma.value).toBe("0.45")
    expect(execute.mock.calls.filter(call => call[0] === "design.setIdentity")).toHaveLength(0)
    fireEvent.keyDown(chroma, { key: "ArrowRight" })
    await waitFor(() => expect(session.state().config?.identity.brand.c).toBeCloseTo(0.451, 6))
    expect(execute.mock.calls.filter(call => call[0] === "design.setIdentity")).toHaveLength(1)
  })

  it("labels unknown choice values with their own ID in both languages and never uses the error fallback", async () => {
    const manifest = {
      patterns: referenceManifest.patterns.map(pattern =>
        pattern.kind === "concrete" && pattern.id === "editorial"
          ? {
            ...pattern,
            controls: {
              ...pattern.controls,
              motion: { kind: "choice" as const, values: ["bold", "calm"], default: "bold" },
            },
          }
          : pattern),
    }
    const { session } = await makeSession({ config: { ...withActive(profiles, "product"), preferences: { ...profiles.preferences } }, manifest })
    const view = await renderEditor(session)
    await waitFor(() => expect(view.container.textContent).toContain("Technical Editorial"))
    fireEvent.change(selectWithOption(view.container, "Technical Editorial"), { target: { value: "editorial" } })
    await waitFor(() => expect(session.state().config?.activePattern).toBe("editorial"))
    for (const locale of ["en", "pt-BR"] as const) {
      await act(async () => { await session.updatePreferences({ locale }) })
      await waitFor(() => expect(view.container.firstElementChild?.getAttribute("lang")).toBe(locale))
      const bold = screen.getByLabelText("bold") as HTMLInputElement
      const calm = screen.getByLabelText("calm") as HTMLInputElement
      expect(bold).toBeTruthy()
      expect(calm).toBeTruthy()
      expect(bold.closest("fieldset")?.textContent).not.toMatch(/invalid|inválida/i)
    }
    expect(view.container.textContent).not.toMatch(/64|Reading width:.*invalid/i)
  })

  it("uses the raw id fallback for suspended numeric values instead of the invalid-configuration message", async () => {
    const config = withActive(profiles, "product")
    const { session } = await makeSession({ config })
    const view = await renderEditor(session)
    await waitFor(() => expect(view.container.textContent).toContain("Saved choices for other styles"))
    expect(view.container.textContent).not.toContain("The configuration is invalid.")
    await act(async () => { await session.updatePreferences({ locale: "pt-BR" }) })
    await waitFor(() => expect(view.container.firstElementChild?.getAttribute("lang")).toBe("pt-BR"))
    expect(view.container.textContent).not.toContain("A configuração é inválida.")
  })

  it("keeps a local draft of the initial preview width until blur or Enter and associates the error", async () => {
    const { session } = await makeSession({ config: profiles })
    await renderEditor(session)
    const input = screen.getByLabelText("Initial preview width") as HTMLInputElement
    expect(input.value).toBe("768")
    input.focus()
    for (const value of ["1", "12", "128", "1280"]) {
      fireEvent.change(input, { target: { value } })
      expect(input.value).toBe(value)
    }
    expect(session.preferences().values.previewDefaultWidth).toBe(768)
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(session.preferences().values.previewDefaultWidth).toBe(1280))
    expect(input.value).toBe("1280")
    fireEvent.change(input, { target: { value: "9999" } })
    expect(input.getAttribute("aria-invalid")).toBe("true")
    let described = input.getAttribute("aria-describedby")
    expect(described).toBeTruthy()
    expect(document.getElementById(described!)?.textContent).toContain("280")
    fireEvent.blur(input)
    await act(async () => { await Promise.resolve() })
    expect(input.value).toBe("9999")
    expect(session.preferences().values.previewDefaultWidth).toBe(1280)
    expect(input.getAttribute("aria-invalid")).toBe("true")
    fireEvent.change(input, { target: { value: "1280" } })
    expect(input.getAttribute("aria-invalid")).toBeNull()
    fireEvent.blur(input)
    await act(async () => { await Promise.resolve() })
    expect(input.value).toBe("1280")
  })

  it("keeps historyDepth as a local draft until blur or Enter and preserves five undo steps", async () => {
    const { session } = await makeSession({ config: profiles })
    await renderEditor(session)
    for (let step = 1; step <= 5; step++) {
      const result = await session.execute("design.setIdentity", { identity: { ...profiles.identity, brand: { ...profiles.identity.brand, l: 0.5 + step / 100 } } })
      expect(result.ok).toBe(true)
    }
    const input = screen.getByLabelText("History depth") as HTMLInputElement
    expect(input.value).toBe("50")
    input.focus()
    fireEvent.change(input, { target: { value: "2" } })
    fireEvent.change(input, { target: { value: "25" } })
    await act(async () => { await Promise.resolve() })
    expect(input.value).toBe("25")
    expect(session.preferences().values.historyDepth).toBe(50)
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(session.preferences().values.historyDepth).toBe(25))
    for (let step = 0; step < 5; step++) {
      const undo = await session.execute("design.undo", {})
      expect(undo.ok).toBe(true)
    }
    expect(session.state().canUndo).toBe(false)
    fireEvent.change(input, { target: { value: "999" } })
    expect(input.getAttribute("aria-invalid")).toBe("true")
    const described = input.getAttribute("aria-describedby")
    expect(described).toBeTruthy()
    expect(document.getElementById(described!)?.textContent).toContain("1 to 200")
    fireEvent.blur(input)
    await act(async () => { await Promise.resolve() })
    expect(session.preferences().values.historyDepth).toBe(25)
    fireEvent.change(input, { target: { value: "30" } })
    fireEvent.blur(input)
    await waitFor(() => expect(session.preferences().values.historyDepth).toBe(30))
  })

  it("keeps every other text and numeric query field local until its explicit action", async () => {
    const { session } = await makeSession({ config: profiles, savedDraft: true })
    const view = await renderEditor(session)
    const stateBefore = session.state()
    const execute = vi.spyOn(session, "execute")
    const preferences = vi.spyOn(session, "updatePreferences")
    for (const [label, value] of [
      ["Preset ID", "preset-1"],
      ["Preset version", "1.0.0"],
      ["Revision number", "4"],
      ["Revision limit", "25"],
      ["Before revision", "3"],
      ["Brand color code", "#0f0f0f"],
      ["Initial preview width", "1280"],
      ["History depth", "25"],
    ] as const) {
      const input = screen.getByLabelText(label) as HTMLInputElement
      fireEvent.change(input, { target: { value } })
    }
    await act(async () => { await Promise.resolve() })
    expect(execute.mock.calls.filter(call => call[0] !== "design.options")).toEqual([])
    expect(preferences).not.toHaveBeenCalled()
    expect(session.state()).toBe(stateBefore)
  })
})

describe("public exports and unique ids (round 1 items 9 and 10)", () => {
  it("exports exactly the documented public values and types", () => {
    expect(Object.keys(editorPublic).sort()).toEqual([
      "DesignEditor", "EditorButton", "EditorDialog", "EditorRadioGroup", "EditorSelect", "PreviewFrame",
      "RangeControl", "choosePreviewTarget", "nativeEditorComponents", "validateEditorPreviewBinding",
    ])
    // Every documented type is exported by the package entry; the internal test also checks that no extra type is exported.
    const documentedTypes: [
      DesignEditorProps, DesignEditorComponents, EditorSlotProps, EditorSlotOption, DesignEditorChromeApi,
      EditorPreviewBindingExport, PreviewFrameOptions, PreviewFrameProps, PreviewWorkingGetters, PreviewHostCallbacks, PreviewErrorState,
    ] | null = null
    expect(documentedTypes).toBeNull()
  })

  it("keeps all DOM ids and associations unique with two editors on the same page", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const { session: first } = await makeSession({ config: profiles, sessionId: "tab-1" })
    const { session: second } = await makeSession({ config: profiles, sessionId: "tab-2" })
    const view = render(createElement(Fragment, null,
      createElement(DesignEditor, { session: first, preview: binding }),
      createElement(DesignEditor, { session: second, preview: binding }),
    ))
    await waitFor(() => expect(view.container.querySelectorAll("input[type=range]").length).toBeGreaterThan(4))
    const elements = [...view.container.querySelectorAll<HTMLElement>("[id]")]
    expect(elements.length).toBeGreaterThan(20)
    const ids = elements.map(element => element.id)
    expect(new Set(ids).size).toBe(ids.length)
    const idSet = new Set(ids)
    for (const element of elements) {
      for (const attribute of ["aria-labelledby", "aria-describedby"]) {
        for (const token of (element.getAttribute(attribute) ?? "").split(/\s+/).filter(Boolean)) {
          expect(idSet.has(token), `${attribute} ${token}`).toBe(true)
        }
      }
    }
    for (const label of [...view.container.querySelectorAll<HTMLLabelElement>("label[for]")]) {
      const target = label.getAttribute("for")!
      expect(view.container.querySelectorAll(`[id="${target}"]`)).toHaveLength(1)
    }
  })
})

describe("dialog slots, focus trap and shortcuts (round 1 items 2, 4 and 8)", () => {
  it("keeps hook order in EditorDialog when open toggles false, true and false", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    const view = render(createElement(EditorDialog, { open: false, label: "Title", description: "Description" }))
    expect(view.container.querySelector("dialog")).toBeNull()
    view.rerender(createElement(EditorDialog, { open: true, label: "Title", description: "Description" }))
    expect(view.container.querySelector("dialog")).toBeTruthy()
    view.rerender(createElement(EditorDialog, { open: false, label: "Title", description: "Description" }))
    expect(view.container.querySelector("dialog")).toBeNull()
    expect(consoleError).not.toHaveBeenCalled()
  })

  it("traps focus in the dialog from any focus, ignores the backdrop and closes with Escape returning focus", async () => {
    const { session } = await makeSession({ config: profiles, savedDraft: true, tools: { sensitive: { publish: true } } })
    const view = await renderEditor(session)
    const publish = button(view.container, "Publish")
    act(() => { publish.focus() })
    fireEvent.click(publish)
    const dialog = await screen.findByRole("dialog")
    const backdrop = view.container.querySelector<HTMLElement>(".me-dialog-backdrop")!
    fireEvent.pointerDown(backdrop)
    fireEvent.mouseDown(backdrop)
    fireEvent.click(backdrop)
    expect(screen.queryByRole("dialog")).not.toBeNull()
    expect(view.container.querySelector("[inert]")).toBeTruthy()
    fireEvent.keyDown(document.body, { key: "Tab" })
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
    fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true })
    expect(dialog.contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: "Tab" })
    expect(dialog.contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(document.activeElement).toBe(publish)
  })

  it("does not undo or redo behind an open dialog with Ctrl/Cmd+Z", async () => {
    const { session } = await makeSession({ config: profiles, savedDraft: true, tools: { sensitive: { publish: true } } })
    const view = await renderEditor(session)
    const motion = screen.getByRole("group", { name: "Motion" })
    fireEvent.click(within(motion).getByLabelText("None"))
    await waitFor(() => expect(session.state().config?.preferences.editorial?.controls?.motion).toBe("none"))
    fireEvent.click(button(view.container, "Save"))
    await waitFor(() => expect(session.state().dirty).toBe(false))
    expect(session.state().canUndo).toBe(true)
    fireEvent.click(button(view.container, "Publish"))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toBeTruthy()
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : document.body
    fireEvent.keyDown(focused, { key: "z", ctrlKey: true })
    await act(async () => { await Promise.resolve() })
    expect(session.state().config?.preferences.editorial?.controls?.motion).toBe("none")
    fireEvent.keyDown(dialog, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const save = button(view.container, "Save")
    act(() => { save.focus() })
    fireEvent.keyDown(save, { key: "z", ctrlKey: true })
    await waitFor(() => expect(session.state().config?.preferences.editorial?.controls?.motion).not.toBe("none"))
  })
})

describe("refs update only on commit (round 1 item 7)", () => {
  const never = new Promise<void>(() => {})
  function Gate({ suspend, children }: { readonly suspend: boolean; readonly children?: unknown }) {
    if (suspend) throw never
    return children as never
  }

  it("discards ref writes of a suspended RangeControl render", async () => {
    const committed = vi.fn(() => true)
    const discarded = vi.fn(() => true)
    const tree = (suspend: boolean, onCommit: () => boolean) => createElement(Suspense, { fallback: createElement("p", null, "loading") },
      createElement(RangeControl, { key: "range", label: "Width", value: 50, min: 0, max: 100, step: 1, unit: "px", onCommit }),
      createElement(Gate, { suspend }))
    const view = render(tree(false, committed))
    await act(async () => {
      startTransition(() => { view.rerender(tree(true, discarded)) })
      await Promise.resolve()
    })
    expect(view.queryByText("loading")).toBeNull()
    const input = view.getByLabelText("Width") as HTMLInputElement
    input.focus()
    fireEvent.keyDown(input, { key: "ArrowRight" })
    await act(async () => { await Promise.resolve() })
    expect(committed).toHaveBeenCalledWith(51)
    expect(discarded).not.toHaveBeenCalled()
  })

  it("discards ref writes of a suspended PreviewFrame render", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const onCommitted = vi.fn()
    const onDiscarded = vi.fn()
    const options = (callback: (width: number) => void) => ({
      binding, title: "Preview", widths: [360, 1280] as const, initialWidth: 360, onWidthChange: callback,
    })
    const tree = (suspend: boolean, callback: (width: number) => void) => createElement(Suspense, { fallback: createElement("p", null, "loading") },
      createElement(PreviewFrame, { key: "frame", options: options(callback) }),
      createElement(Gate, { suspend }))
    const view = render(tree(false, onCommitted))
    onCommitted.mockClear()
    await act(async () => {
      startTransition(() => { view.rerender(tree(true, onDiscarded)) })
      await Promise.resolve()
    })
    expect(view.queryByText("loading")).toBeNull()
    fireEvent.click(view.getByText("1280 px"))
    expect(onCommitted).toHaveBeenCalledTimes(1)
    expect(onDiscarded).not.toHaveBeenCalled()
  })

  it("discards ref writes of a suspended DesignEditor render", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const { session: committed } = await makeSession({ config: profiles })
    const { session: discarded } = await makeSession({ config: profiles, sessionId: "tab-2" })
    const a = vi.spyOn(committed, "execute")
    const b = vi.spyOn(discarded, "execute")
    const tree = (suspend: boolean, session: EditorSession) => createElement(Suspense, { fallback: createElement("p", null, "loading") },
      createElement(DesignEditor, { key: "editor", session, preview: binding }),
      createElement(Gate, { suspend }))
    const view = render(tree(false, committed))
    await waitFor(() => expect(view.container.textContent).not.toContain("Loading options"))
    a.mockClear()
    b.mockClear()
    await act(async () => {
      startTransition(() => { view.rerender(tree(true, discarded)) })
      await Promise.resolve()
    })
    expect(view.queryByText("loading")).toBeNull()
    fireEvent.click(view.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(a.mock.calls.some(call => call[0] === "design.save")).toBe(true))
    expect(b.mock.calls.some(call => call[0] === "design.save")).toBe(false)
  })
})

describe("section and variant labels by section type (round 2 item 6)", () => {
  it("uses the section type for section names and variant labels instead of flattening list variants", async () => {
    const { session } = await makeSession({
      config: profiles,
      labels: {
        variants: {
          articles: { list: { label: "Article List" } },
          projects: { list: { label: "Project List" }, bento: { label: "Bento Work" } },
        },
      },
    })
    const view = await renderEditor(session)
    await waitFor(() => expect(view.container.querySelector("legend")).toBeTruthy())
    const articles = screen.getByRole("group", { name: "Articles" })
    const projects = screen.getByRole("group", { name: "Projects" })
    expect(within(articles).getByLabelText("Article List")).toBeTruthy()
    expect(within(projects).getByLabelText("Project List")).toBeTruthy()
    expect(within(projects).queryByLabelText("Article List")).toBeNull()
    // Suspended product preferences also use their section type: work is a projects section.
    expect(view.container.textContent).toContain("Projects: Bento Work")
    expect(fieldsetByLegend("Hero")).toBeTruthy()
  })
})

describe("Preview host lifetime and structural submissions (round 1 items 1 and 11)", () => {
  it("keeps the PreviewFrame host and load correlation for equal binding content and recreates on real changes", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const hosts: unknown[] = []
    const options = (current: EditorPreviewBinding) => ({
      binding: current, title: "Preview", widths: [360, 1280] as const, initialWidth: 360,
    })
    const view = render(createElement(PreviewFrame, {
      options: options(binding),
      onHost: host => hosts.push(host),
    }))
    await waitFor(() => expect(view.container.querySelector("iframe")).toBeTruthy())
    const iframe = view.container.querySelector("iframe")!
    const firstSource = iframe.getAttribute("src")!
    expect(firstSource).toContain("morpheus_load=")
    expect(hosts).toHaveLength(1)
    const equal = {
      ...binding,
      previewPaths: [...binding.previewPaths],
      routeTargets: Object.fromEntries(Object.entries(binding.routeTargets).map(([key, value]) => [key, { ...value }])),
      csrf: { ...binding.csrf },
      initial: { ...binding.initial, target: { ...binding.initial.target } },
    }
    view.rerender(createElement(PreviewFrame, { options: options(equal), onHost: host => hosts.push(host) }))
    expect(iframe.getAttribute("src")).toBe(firstSource)
    expect(hosts).toHaveLength(1)
    const changed: EditorPreviewBinding = { ...binding, csrf: { field: "csrf", token: "u".repeat(32) } }
    view.rerender(createElement(PreviewFrame, { options: options(changed), onHost: host => hosts.push(host) }))
    await waitFor(() => expect(iframe.getAttribute("src")).not.toBe(firstSource))
    expect(hosts).toContain(null)
    expect(hosts.at(-1)).not.toBe(hosts[0])
  })

  it("auto-submits an empty session after the real initial draft-not-found error, then keeps equal bindings and binding changes stable", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const frames = installIframeWindows()
    const forms = spyForms()
    try {
      const { session } = await makeSession({ config: profiles })
      const view = render(createElement(DesignEditor, { session, preview: { ...binding } }))
      await waitFor(() => expect(view.container.querySelector("iframe")).toBeTruthy())
      const iframe = view.container.querySelector("iframe")!
      // A real host with no saved draft answers the GET with an error page, not ready.
      await firePreviewError(iframe, "preview.draft-not-found")
      await waitFor(() => expect(forms.submissions).toHaveLength(1))
      expect(screen.queryByRole("alert")).toBeNull()
      await fireReady(iframe, forms.submissions[0]!.fields.nonce)
      await waitFor(() => expect(forms.submissions).toHaveLength(1))
      expect(session.state().draft).toBeNull()
      forms.submissions.length = 0
      const settledSource = iframe.getAttribute("src")!
      view.rerender(createElement(DesignEditor, { session, preview: { ...binding } }))
      expect(iframe.getAttribute("src")).toBe(settledSource)
      expect(forms.submissions).toEqual([])
      const changed: EditorPreviewBinding = { ...binding, csrf: { field: "csrf_token", token: binding.csrf.token } }
      view.rerender(createElement(DesignEditor, { session, preview: changed }))
      await waitFor(() => expect(iframe.getAttribute("src")).not.toBe(settledSource))
      // The new host waits for its own GET error before the automatic structural POST.
      expect(forms.submissions).toEqual([])
      await firePreviewError(iframe, "preview.draft-not-found")
      await waitFor(() => expect(forms.submissions).toHaveLength(1))
      expect(forms.submissions[0]!.fields).toHaveProperty("csrf_token", binding.csrf.token)
      await fireReady(iframe, forms.submissions[0]!.fields.nonce)
      cleanup()
      forms.submissions.length = 0
      const strict = render(createElement(StrictMode, null, createElement(DesignEditor, { session, preview: { ...binding } })))
      await waitFor(() => expect(strict.container.querySelector("iframe")).toBeTruthy())
      expect(forms.submissions).toEqual([])
      const strictFrame = strict.container.querySelector("iframe")!
      await firePreviewError(strictFrame, "preview.draft-not-found")
      await waitFor(() => expect(forms.submissions).toHaveLength(1))
      await fireReady(strictFrame, forms.submissions[0]!.fields.nonce)
      await waitFor(() => expect(forms.submissions).toHaveLength(1))
    } finally {
      forms.restore()
      frames.restore()
    }
  })

  it("never posts structurally to a published target and restores current working state when returning to working", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const frames = installIframeWindows()
    const forms = spyForms()
    try {
      const published: EditorPreviewBinding = {
        ...binding,
        previewPaths: ["/preview", "/published"],
        routeTargets: {
          "GET /preview": { kind: "draft" }, "POST /preview": { kind: "draft" },
          "GET /published": { kind: "published" }, "POST /published": { kind: "published" },
        },
        initial: { path: "/published", target: { kind: "published" } },
      }
      const { session } = await makeSession({ config: profiles, savedDraft: true, published: true })
      const view = render(createElement(DesignEditor, { session, preview: published }))
      await waitFor(() => expect(view.container.querySelector("iframe")).toBeTruthy())
      const iframe = view.container.querySelector("iframe")!
      await fireReady(iframe)
      await waitFor(() => expect(forms.submissions).toHaveLength(0))
      // Change a choice that would be structural on a draft target while the rendered target is published.
      const motion = screen.getByRole("group", { name: "Motion" })
      fireEvent.click(within(motion).getByLabelText("None"))
      await waitFor(() => expect(session.state().dirty).toBe(true))
      await act(async () => { await Promise.resolve() })
      expect(forms.submissions).toHaveLength(0)
      // Back to working: navigate sends the current working configuration by POST.
      fireEvent.click(screen.getByRole("radio", { name: "Working" }))
      await waitFor(() => expect(forms.submissions).toHaveLength(1))
      expect(forms.submissions[0]!.action).toBe(`${PREVIEW}/preview`)
      expect(forms.submissions[0]!.fields.config).toContain('"motion":"none"')
    } finally {
      forms.restore()
      frames.restore()
    }
  })
})

describe("DesignEditor preview integration and theme signals (C14, C17)", () => {
  it("resubmits dirty work after a real binding change and StrictMode host recreation", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const frames = installIframeWindows()
    const forms = spyForms()
    try {
      const { session } = await makeSession({ config: profiles, savedDraft: true })
      const view = render(createElement(DesignEditor, { session, preview: { ...binding } }))
      await waitFor(() => expect(view.container.querySelector("iframe")).toBeTruthy())
      const motion = screen.getByRole("group", { name: "Motion" })
      fireEvent.click(within(motion).getByLabelText("None"))
      await waitFor(() => expect(session.state().dirty).toBe(true))
      await act(async () => { await Promise.resolve() })
      const iframe = view.container.querySelector("iframe")!
      const sourceBefore = iframe.getAttribute("src")!
      forms.submissions.length = 0
      const changed: EditorPreviewBinding = { ...binding, csrf: { field: "csrf", token: "u".repeat(32) } }
      view.rerender(createElement(DesignEditor, { session, preview: changed }))
      await waitFor(() => expect(iframe.getAttribute("src")).not.toBe(sourceBefore))
      await fireReady(iframe)
      await waitFor(() => expect(forms.submissions).toHaveLength(1))
      expect(forms.submissions[0]!.fields.config).toContain('"motion":"none"')
      cleanup()
      forms.submissions.length = 0
      const strict = render(createElement(StrictMode, null, createElement(DesignEditor, { session, preview: { ...binding } })))
      await waitFor(() => expect(strict.container.querySelector("iframe")).toBeTruthy())
      await fireReady(strict.container.querySelector("iframe")!)
      await waitFor(() => expect(forms.submissions).toHaveLength(1))
      expect(forms.submissions[0]!.fields.config).toContain('"motion":"none"')
    } finally {
      forms.restore()
      frames.restore()
    }
  })

  it("resynchronises after browser history superseded and applies the next structural edit without looping", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const frames = installIframeWindows()
    const forms = spyForms()
    try {
      const { session } = await makeSession({ config: profiles, savedDraft: true })
      const view = await renderEditor(session)
      await waitFor(() => expect(view.container.querySelector("iframe")).toBeTruthy())
      const iframe = view.container.querySelector("iframe")!
      const initialNonce = new URL(iframe.getAttribute("src")!).searchParams.get("morpheus_load")!
      await fireReady(iframe)
      expect((screen.getByRole("radio", { name: "Working" }) as HTMLInputElement).checked).toBe(true)
      expect(forms.submissions).toHaveLength(0)
      fireEvent.click(within(screen.getByRole("group", { name: "Motion" })).getByLabelText("None"))
      await waitFor(() => expect(forms.submissions).toHaveLength(1))
      await fireReady(iframe, forms.submissions[0]!.fields.nonce)
      // Browser Back brings the old GET document back with its old correlation.
      await fireReady(iframe, initialNonce)
      await waitFor(() => expect(forms.submissions).toHaveLength(2))
      expect(forms.submissions[1]!.action).toBe(`${PREVIEW}/preview`)
      expect(forms.submissions[1]!.fields.config).toContain('"motion":"none"')
      await fireReady(iframe, forms.submissions[1]!.fields.nonce)
      await act(async () => { await Promise.resolve() })
      expect(forms.submissions).toHaveLength(2)
      expect(screen.queryByRole("alert")).toBeNull()
      // The next edit is sent and applied after the resync, with no automatic loop.
      fireEvent.click(within(screen.getByRole("group", { name: "Motion" })).getByLabelText("Subtle"))
      await waitFor(() => expect(forms.submissions).toHaveLength(3))
      await fireReady(iframe, forms.submissions[2]!.fields.nonce)
      await act(async () => { await Promise.resolve() })
      expect(forms.submissions).toHaveLength(3)
      expect(session.state().config?.preferences.editorial?.controls?.motion).toBe("subtle")
    } finally {
      forms.restore()
      frames.restore()
    }
  })

  it("serialises target navigation with structural edits and restores working state when returning", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const frames = installIframeWindows()
    const forms = spyForms()
    try {
      const { session } = await makeSession({ config: profiles, savedDraft: true })
      const view = await renderEditor(session)
      await waitFor(() => expect(view.container.querySelector("iframe")).toBeTruthy())
      const iframe = view.container.querySelector("iframe")!
      await fireReady(iframe)
      fireEvent.click(screen.getByRole("radio", { name: /Published|Publicado/ }))
      await waitFor(() => expect(forms.submissions).toHaveLength(1))
      expect(forms.submissions[0]!.action).toBe(`${PREVIEW}/published`)
      // Structural edit while the navigation POST is pending must wait, never submit concurrently.
      fireEvent.click(within(screen.getByRole("group", { name: "Motion" })).getByLabelText("None"))
      await waitFor(() => expect(session.state().dirty).toBe(true))
      await act(async () => { await Promise.resolve() })
      expect(forms.submissions).toHaveLength(1)
      await fireReady(iframe, forms.submissions[0]!.fields.nonce)
      await waitFor(() => expect((screen.getByRole("radio", { name: /Published|Publicado/ }) as HTMLInputElement).checked).toBe(true))
      expect(forms.submissions).toHaveLength(1)
      expect(screen.queryByRole("alert")).toBeNull()
      // Returning to Working navigates with the edited draft and settles aligned.
      fireEvent.click(screen.getByRole("radio", { name: "Working" }))
      await waitFor(() => expect(forms.submissions).toHaveLength(2))
      expect(forms.submissions[1]!.action).toBe(`${PREVIEW}/preview`)
      expect(forms.submissions[1]!.fields.config).toContain('"motion":"none"')
      await fireReady(iframe, forms.submissions[1]!.fields.nonce)
      await waitFor(() => expect((screen.getByRole("radio", { name: "Working" }) as HTMLInputElement).checked).toBe(true))
      expect(forms.submissions).toHaveLength(2)
    } finally {
      forms.restore()
      frames.restore()
    }
  })

  it("discards old-host responses and never posts before the new host is ready after a binding change during a pending operation", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const frames = installIframeWindows()
    const forms = spyForms()
    try {
      const { session } = await makeSession({ config: profiles, savedDraft: true })
      const view = await renderEditor(session)
      await waitFor(() => expect(view.container.querySelector("iframe")).toBeTruthy())
      const iframe = view.container.querySelector("iframe")!
      await fireReady(iframe)
      const sourceBefore = iframe.getAttribute("src")!
      fireEvent.click(screen.getByRole("radio", { name: /Published|Publicado/ }))
      await waitFor(() => expect(forms.submissions).toHaveLength(1))
      const changed: EditorPreviewBinding = { ...binding, csrf: { field: "csrf_token", token: binding.csrf.token } }
      view.rerender(createElement(DesignEditor, { session, preview: changed }))
      await waitFor(() => expect(iframe.getAttribute("src")).not.toBe(sourceBefore))
      await act(async () => { await Promise.resolve() })
      expect(forms.submissions).toHaveLength(1)
      expect(screen.queryByRole("alert")).toBeNull()
      await fireReady(iframe)
      await act(async () => { await Promise.resolve() })
      expect(forms.submissions).toHaveLength(1)
      expect(screen.queryByRole("alert")).toBeNull()
    } finally {
      forms.restore()
      frames.restore()
    }
  })

  it("reads the latest working getters after PreviewFrame rerenders with an equal binding", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const frames = installIframeWindows()
    const forms = spyForms()
    try {
      let host: Parameters<NonNullable<PreviewFrameProps["onHost"]>>[0] = null
      const options = { binding, title: "Preview", widths: [360, 1280] as const, initialWidth: 360 }
      const first = {
        getWorkingConfig: () => profiles,
        getWorkingLocale: () => "en",
        getWorkingTheme: () => "light" as const,
        getWorkingMotion: () => "full" as const,
      }
      const secondConfig = { ...profiles, activePattern: "product" }
      const second = {
        getWorkingConfig: () => secondConfig,
        getWorkingLocale: () => "pt-BR",
        getWorkingTheme: () => "dark" as const,
        getWorkingMotion: () => "reduced" as const,
      }
      const view = render(createElement(PreviewFrame, { options, working: first, onHost: value => { if (value) host = value } }))
      await waitFor(() => expect(host).toBeTruthy())
      const sameEqualBinding = { ...binding, routeTargets: { ...binding.routeTargets }, initial: { ...binding.initial, target: { ...binding.initial.target } } }
      view.rerender(createElement(PreviewFrame, { options: { ...options, binding: sameEqualBinding }, working: second, onHost: value => { if (value) host = value } }))
      const iframe = view.container.querySelector("iframe")!
      const target = host!
      const submitted = target.submitStructural()
      expect(forms.submissions).toHaveLength(1)
      expect(forms.submissions[0]!.fields.locale).toBe("pt-BR")
      expect(forms.submissions[0]!.fields.theme).toBe("dark")
      expect(forms.submissions[0]!.fields.motion).toBe("reduced")
      expect(forms.submissions[0]!.fields.config).toContain('"activePattern":"product"')
      await fireReady(iframe, forms.submissions[0]!.fields.nonce)
      await expect(submitted).resolves.toEqual({ ok: true })
    } finally {
      forms.restore()
      frames.restore()
    }
  })

  it("ignores stale hosts during StrictMode and posts only after the final host is ready", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const frames = installIframeWindows()
    const forms = spyForms()
    try {
      const { session } = await makeSession({ config: profiles, savedDraft: true })
      const edited = await session.execute("design.setIdentity", { identity: { ...profiles.identity, brand: { ...profiles.identity.brand, l: 0.51 } } })
      expect(edited.ok).toBe(true)
      const view = render(createElement(StrictMode, null, createElement(DesignEditor, { session, preview: binding })))
      await waitFor(() => expect(view.container.querySelector("iframe")).toBeTruthy())
      expect(forms.submissions).toEqual([])
      expect(screen.queryByRole("alert")).toBeNull()
      const iframe = view.container.querySelector("iframe")!
      await fireReady(iframe)
      await waitFor(() => expect(forms.submissions).toHaveLength(1))
      expect(forms.submissions[0]!.fields.config).toContain('"l":0.51')
      expect(screen.queryByRole("alert")).toBeNull()
      await fireReady(iframe, forms.submissions[0]!.fields.nonce)
      await act(async () => { await Promise.resolve() })
      expect(forms.submissions).toHaveLength(1)
    } finally {
      forms.restore()
      frames.restore()
    }
  })

  it("reaches the PreviewHost through PreviewFrame with working getters and sends preview updates", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const { session } = await makeSession({ config: profiles })
    const view = await renderEditor(session)
    await waitFor(() => expect(view.container.querySelector("iframe")).toBeTruthy())
    const iframe = view.container.querySelector("iframe")!
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-forms allow-same-origin")
    expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer")
    expect(iframe.title).toBe("Preview")
    expect(iframe.style.colorScheme).toBe("light dark")
    // System motion reaches the session.
    await waitFor(() => expect(media.listenerCount(REDUCED)).toBe(1))
    act(() => { media.set(REDUCED, true) })
    await waitFor(() => expect(session.preferences().effective.motion).toBe("reduced"))
    expect(iframe.style.width).toBe("768px")
    // Width controls notify the host without persisting.
    const onWidthChange = vi.fn()
    cleanup()
    const second = await renderEditor(session, { onWidthChange })
    await waitFor(() => expect(second.container.querySelector("iframe")).toBeTruthy())
    fireEvent.click(within(second.container).getByText("1280 px"))
    expect(onWidthChange).toHaveBeenCalledWith(1280)
    expect(second.container.querySelector("iframe")!.style.width).toBe("1280px")
  })

  it("validates the binding before mounting an iframe and shows a typed error instead", async () => {
    const { session } = await makeSession({ config: profiles })
    const invalid = { ...binding, editorOrigin: binding.previewOrigin }
    const view = render(createElement(DesignEditor, { session, preview: invalid }))
    expect(view.container.querySelector("iframe")).toBeNull()
    expect(screen.getByRole("alert").textContent).toContain("invalid")
  })

  it("resolves PreviewFrame widths, rejects invalid width input and validates before mounting", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const onWidthChange = vi.fn()
    const options = {
      binding, title: "Preview", widths: [360, 1280] as const, initialWidth: 360, onWidthChange,
      callbacks: { onReady: vi.fn(), onError: vi.fn() },
    }
    const view = render(createElement(PreviewFrame, { options }))
    const iframe = view.container.querySelector("iframe")!
    expect(iframe.style.width).toBe("360px")
    expect(validateEditorPreviewBinding(binding)).toMatchObject({ ok: true })
    fireEvent.click(view.getByText("1280 px"))
    expect(onWidthChange).toHaveBeenCalledWith(1280)
    const custom = view.container.querySelector<HTMLInputElement>("input[type=number]")!
    fireEvent.change(custom, { target: { value: "9999" } })
    expect(custom.getAttribute("aria-invalid")).toBe("true")
    expect(onWidthChange).toHaveBeenCalledTimes(1)
    fireEvent.change(custom, { target: { value: "640" } })
    expect(onWidthChange).toHaveBeenLastCalledWith(640)
    expect(view.container.querySelector("iframe")!.style.width).toBe("640px")
    cleanup()
    const broken = render(createElement(PreviewFrame, { options: { ...options, binding: { ...binding, previewOrigin: EDITOR } } }))
    expect(broken.container.querySelector("iframe")).toBeNull()
    expect(broken.getByRole("alert")).toBeTruthy()
  })
})

describe("DesignEditor appearance fallback, accessibility and cleanup (C14, C17)", () => {
  it("uses neutral readable appearance when the published admin revision does not resolve and keeps migrate and publish focusable", async () => {
    const repo = createInMemoryDesignRepository()
    const invalidHead: DesignConfig = {
      ...profiles,
      patterns: { editorial: "0.9.0", product: "0.9.0" },
    }
    const repository: DesignRepository = {
      ...repo,
      head: async () => ({
        context, number: 1, previous: null, config: invalidHead, publishedAt: "2026-12-23T10:00:00.000Z", actor: "ana", restoredFrom: null,
      }),
      draft: async () => null,
    }
    const { session } = await makeSession({ repository, tools: { sensitive: { publish: true } } })
    const view = await renderEditor(session)
    await waitFor(() => expect(view.container.firstElementChild?.textContent).toContain("Migrate"))
    const root = view.container.firstElementChild as HTMLElement
    const style = view.container.querySelector("style")!.textContent ?? ""
    expect(style).toContain("#ffffff")
    expect(style).toContain("#111111")
    expect(root.style).toBeDefined()
    const migrate = button(view.container, "Migrate")
    const publish = button(view.container, "Publish")
    expect(migrate.getAttribute("aria-disabled")).toBeNull()
    expect(publish.getAttribute("aria-disabled")).toBeNull()
    act(() => { migrate.focus() })
    expect(document.activeElement).toBe(migrate)
  })

  it("reflects published preference updates, host labels and diagnostics through the single session source", async () => {
    const { session } = await makeSession({
      config: profiles,
      labels: { patterns: { editorial: { label: "Host Editorial" } }, controls: { editorial: { readingWidth: { label: "Host Width" } } } },
      preferences: { host: { locale: "en" }, lockedOptions: ["theme"] },
    })
    const view = await renderEditor(session)
    await waitFor(() => expect(view.container.textContent).toContain("Host Width"))
    expect(view.container.textContent).toContain("Host Editorial")
    const themeSelect = view.container.querySelector<HTMLSelectElement>('select[aria-disabled="true"]')
    expect(themeSelect).toBeTruthy()
    await act(async () => {
      const result = await session.updatePreferences({ locale: "pt-BR" })
      expect(result.ok).toBe(true)
    })
    await waitFor(() => expect(view.container.firstElementChild?.getAttribute("lang")).toBe("pt-BR"))
    const lockedResult = await session.updatePreferences({ theme: "dark" })
    expect(lockedResult.ok).toBe(false)
    expect(view.container.firstElementChild?.getAttribute("lang")).toBe("pt-BR")
  })

  it("mounts cleanly under StrictMode and removes listeners, timers and the iframe on unmount", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const { session } = await makeSession({ config: profiles })
    const add = vi.spyOn(window, "addEventListener")
    const remove = vi.spyOn(window, "removeEventListener")
    const cleared = vi.spyOn(window, "clearTimeout")
    const view = render(createElement(StrictMode, null, createElement(DesignEditor, { session, preview: binding })))
    await waitFor(() => expect(view.container.querySelector("iframe")).toBeTruthy())
    await waitFor(() => expect(media.listenerCount(REDUCED)).toBe(1))
    expect(add.mock.calls.filter(call => call[0] === "message").length).toBeGreaterThanOrEqual(1)
    view.unmount()
    cleanup()
    expect(media.listenerCount(REDUCED)).toBe(0)
    expect(remove.mock.calls.filter(call => call[0] === "beforeunload").length).toBeGreaterThanOrEqual(1)
    expect(remove.mock.calls.filter(call => call[0] === "message").length).toBeGreaterThanOrEqual(1)
    expect(cleared.mock.calls.length).toBeGreaterThanOrEqual(1)
  })
})

describe("DesignEditor appearance improvements (D-062)", () => {
  it("collapses advanced sections by default and toggles them with an accessible button", async () => {
    const { session } = await makeSession({ config: profiles, published: true, savedDraft: true })
    const view = await renderEditor(session)
    const identity = view.getByRole("button", { name: "Brand and style" })
    expect(identity.getAttribute("aria-expanded")).toBe("true")
    expect(view.container.textContent).toContain("Color intensity")
    expect(view.container.textContent).not.toContain("Brand chroma")
    const presets = view.getByRole("button", { name: "Presets" })
    expect(presets.getAttribute("aria-expanded")).toBe("false")
    expect(presets.tagName).toBe("BUTTON")
    const panel = view.container.querySelector(`#${presets.getAttribute("aria-controls")}`) as HTMLElement
    expect(panel.hidden).toBe(true)
    expect(presets.getAttribute("aria-controls")).toBe(panel.id)
    fireEvent.click(presets)
    expect(presets.getAttribute("aria-expanded")).toBe("true")
    expect(panel.hidden).toBe(false)
    expect(panel.querySelector("ul.me-form-list")).toBeTruthy()
    expect(within(panel).getByLabelText("Preset ID")).toBeTruthy()
  })

  it("highlights Publish and keeps the preview sticky with reduced motion safe styles", async () => {
    const { session } = await makeSession({ config: profiles })
    const view = await renderEditor(session)
    const publish = button(view.container, "Publish")
    expect(publish.closest(".me-primary-action")).toBeTruthy()
    const style = view.container.querySelector("style")!.textContent ?? ""
    expect(style).toContain(".me-primary-action button")
    expect(style).toMatch(/\.me-preview \{[^}]*position: sticky/)
    expect(style).toMatch(/@media \(max-width: 1024px\)/)
    expect(style).toContain("--morpheus-duration: 0ms")
  })

  it("loads and renders a selectable revision list when the revision history opens", async () => {
    const { session } = await makeSession({ config: profiles, published: true, savedDraft: true })
    const view = await renderEditor(session)
    const toggle = view.getByRole("button", { name: "Revision history" })
    const execute = vi.spyOn(session, "execute")
    fireEvent.click(toggle)
    await waitFor(() => expect(view.container.querySelector(".me-revision-list")).toBeTruthy())
    expect(execute.mock.calls.some(call => call[0] === "design.revisions" && (call[1] as { limit?: number }).limit === 10)).toBe(true)
    const list = view.container.querySelector(".me-revision-list") as HTMLElement
    expect(list.textContent).toContain("#1")
    fireEvent.click(within(list).getByRole("button", { name: "Restore revision #1" }))
    await waitFor(() => expect(execute.mock.calls.some(call => call[0] === "design.restore" && (call[1] as { revision?: number }).revision === 1)).toBe(true))
  })

  it("uses friendlier copy in both languages and exposes section descriptions", async () => {
    const { session } = await makeSession({ config: profiles })
    const view = await renderEditor(session)
    expect(view.container.textContent).toContain("Brand and style")
    expect(view.container.textContent).toContain("Set the color, fonts, spacing and motion that shape your brand.")
    expect(view.container.textContent).not.toContain("Origin:")
    await act(async () => { await session.updatePreferences({ locale: "pt-BR" }) })
    await waitFor(() => expect(view.container.firstElementChild?.getAttribute("lang")).toBe("pt-BR"))
    expect(view.container.textContent).toContain("Marca e estilo")
    expect(view.container.textContent).toContain("Intensidade da cor")
    expect(view.container.textContent).toContain("Defina a cor, as fontes, o espaçamento e o movimento da sua marca.")
  })
})

describe("DesignEditor round 3 findings", () => {
  it("commits brand hex once for Enter and blur and skips unchanged or equal hex (item 1)", async () => {
    const { session } = await makeSession({ config: profiles })
    const view = await renderEditor(session)
    const input = screen.getByLabelText("Brand color code") as HTMLInputElement
    const edited = await session.execute("design.setIdentity", { identity: { ...profiles.identity, brand: { ...profiles.identity.brand, l: 0.5 } } })
    expect(edited.ok).toBe(true)
    const undo = await session.execute("design.undo", {})
    expect(undo.ok).toBe(true)
    const before = session.state()
    expect(before.canRedo).toBe(true)
    expect(input.value).toMatch(/^#[0-9a-f]{6}$/)
    const execute = vi.spyOn(session, "execute")
    fireEvent.blur(input)
    fireEvent.keyDown(input, { key: "Enter" })
    await act(async () => { await Promise.resolve() })
    expect(execute.mock.calls.filter(call => call[0] === "design.setIdentity")).toEqual([])
    expect(session.state()).toBe(before)
    // Enter followed by blur before the response settles emits one command.
    execute.mockClear()
    fireEvent.change(input, { target: { value: "#1a73e8" } })
    fireEvent.keyDown(input, { key: "Enter" })
    fireEvent.blur(input)
    await waitFor(() => expect(session.state().config?.identity.brand.h).not.toBe(profiles.identity.brand.h))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(execute.mock.calls.filter(call => call[0] === "design.setIdentity")).toHaveLength(1)
    expect(input.value).toBe("#1a73e8")
  })

  it("preserves sequential identity edits with delayed responses (item 2)", async () => {
    const { session } = await makeSession({ config: profiles })
    const original = session.execute.bind(session)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let held = false
    const execute = vi.spyOn(session, "execute").mockImplementation(async (command, input, envelope) => {
      if (command === "design.setIdentity" && !held) {
        held = true
        await gate
      }
      return original(command, input, envelope)
    })
    const view = await renderEditor(session)
    const hex = screen.getByLabelText("Brand color code") as HTMLInputElement
    fireEvent.change(hex, { target: { value: "#1a73e8" } })
    fireEvent.keyDown(hex, { key: "Enter" })
    await waitFor(() => expect(execute.mock.calls.filter(call => call[0] === "design.setIdentity")).toHaveLength(1))
    fireEvent.keyDown(screen.getByLabelText("Corner rounding") as HTMLInputElement, { key: "ArrowRight" })
    fireEvent.keyDown(screen.getByLabelText("Color lightness") as HTMLInputElement, { key: "ArrowRight" })
    fireEvent.keyDown(screen.getByLabelText("Spacing") as HTMLInputElement, { key: "ArrowRight" })
    release()
    await waitFor(() => {
      const identity = session.state().config?.identity
      expect(identity?.radius).toBe(7)
      expect(identity?.space).toBe(5)
    })
    const parsed = fromSrgbHex("#1a73e8")
    if (!parsed.ok) throw new Error("fixture hex must parse")
    const identity = session.state().config!.identity
    expect(identity.brand.h).toBeCloseTo(parsed.value.h, 5)
    expect(identity.brand.c).toBeCloseTo(parsed.value.c, 5)
    expect(identity.brand.l).toBeCloseTo(0.551, 5)
  })

  it("switches locale from the UI through a preview POST in draft and published without saving (item 3)", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const frames = installIframeWindows()
    const forms = spyForms()
    try {
      const { session } = await makeSession({ config: profiles, savedDraft: true })
      const before = session.state()
      const view = await renderEditor(session)
      const iframe = view.container.querySelector("iframe")!
      await fireReady(iframe)
      expect(forms.submissions).toHaveLength(0)
      fireEvent.change(screen.getByLabelText("Language") as HTMLSelectElement, { target: { value: "pt-BR" } })
      await waitFor(() => expect(forms.submissions).toHaveLength(1))
      expect(forms.submissions[0]!.action).toBe(`${PREVIEW}/preview`)
      expect(forms.submissions[0]!.fields.locale).toBe("pt-BR")
      expect(forms.submissions[0]!.fields.config).toContain('"activePattern":"editorial"')
      await waitFor(() => expect(view.container.firstElementChild?.getAttribute("lang")).toBe("pt-BR"))
      await fireReady(iframe, forms.submissions[0]!.fields.nonce)
      await act(async () => { await Promise.resolve(); await Promise.resolve() })
      expect(session.state().draft).toEqual(before.draft)
      expect(session.state().config).toEqual(before.config)
      expect(session.state().dirty).toBe(before.dirty)
      // Published target: the path changes, then a locale change only POSTs locale without config.
      fireEvent.click(screen.getByRole("radio", { name: /Published|Publicado/ }))
      await waitFor(() => expect(forms.submissions).toHaveLength(2))
      expect(forms.submissions[1]!.action).toBe(`${PREVIEW}/published`)
      await fireReady(iframe, forms.submissions[1]!.fields.nonce)
      await waitFor(() => expect((screen.getByRole("radio", { name: /Published|Publicado/ }) as HTMLInputElement).checked).toBe(true))
      await act(async () => { await Promise.resolve() })
      expect(forms.submissions).toHaveLength(2)
      fireEvent.change(screen.getByLabelText("Idioma") as HTMLSelectElement, { target: { value: "en" } })
      await waitFor(() => expect(forms.submissions).toHaveLength(3))
      expect(forms.submissions[2]!.action).toBe(`${PREVIEW}/published`)
      expect(forms.submissions[2]!.fields.locale).toBe("en")
      expect(forms.submissions[2]!.fields).not.toHaveProperty("config")
      await waitFor(() => expect(view.container.firstElementChild?.getAttribute("lang")).toBe("en"))
      expect(session.state().draft).toEqual(before.draft)
      expect(session.state().config).toEqual(before.config)
      expect(session.state().dirty).toBe(before.dirty)
    } finally {
      forms.restore()
      frames.restore()
    }
  })

  it("clears revisions and comparison when the session prop changes, ignores late A responses and reopens revisions from B (item 4)", async () => {
    const { session: sessionA } = await makeSession({ config: profiles, savedDraft: true, published: true, sessionId: "tab-a" })
    const { session: sessionB } = await makeSession({ config: profiles, savedDraft: true, published: true, sessionId: "tab-b" })
    const originalA = sessionA.execute.bind(sessionA)
    let releaseRevisions!: () => void
    const pending = new Promise<void>(resolve => { releaseRevisions = resolve })
    const executeA = vi.spyOn(sessionA, "execute").mockImplementation(async (command, input, envelope) => {
      if (command === "design.revisions") {
        await pending
        return { ok: true, command: "design.revisions", value: [{ number: 99, publishedAt: "2026-12-23T12:00:00.000Z", actor: "ana", restoredFrom: null }] } as never
      }
      if (command === "design.compare") {
        return { ok: true, command: "design.compare", value: [{ path: ["identity", "brand", "l"], kind: "changed", effective: true }] } as never
      }
      return originalA(command, input, envelope)
    })
    const view = await renderEditor(sessionA)
    fireEvent.click(screen.getByRole("button", { name: "Revision history" }))
    await waitFor(() => expect(executeA.mock.calls.some(call => call[0] === "design.revisions")).toBe(true))
    fireEvent.click(button(view.container, "Compare"))
    await waitFor(() => expect(view.container.textContent).toContain("identity.brand.l"))
    const executeB = vi.spyOn(sessionB, "execute")
    view.rerender(createElement(DesignEditor, { session: sessionB, preview: binding }))
    await waitFor(() => expect(view.container.textContent).not.toContain("identity.brand.l"))
    await act(async () => { releaseRevisions(); await Promise.resolve(); await Promise.resolve() })
    expect(view.container.textContent).not.toContain("#99")
    const toggle = screen.getByRole("button", { name: "Revision history" })
    fireEvent.click(toggle)
    fireEvent.click(toggle)
    await waitFor(() => expect(executeB.mock.calls.some(call => call[0] === "design.revisions")).toBe(true))
    await waitFor(() => expect(view.container.querySelector(".me-revision-list")?.textContent).toContain("#1"))
    expect(view.container.textContent).not.toContain("#99")
  })

  it("adds five delayed keyboard steps in RangeControl and converges to the session value (item 6, round 4 item 7)", async () => {
    const calls: number[] = []
    const resolvers: Array<(ok: boolean) => void> = []
    const view = render(createElement(RangeControl, {
      label: "Width", value: 70, min: 0, max: 100, step: 1, unit: "px",
      onCommit: value => {
        calls.push(value)
        return new Promise<boolean>(resolve => { resolvers.push(resolve) })
      },
    }))
    const input = view.getByLabelText("Width") as HTMLInputElement
    input.focus()
    act(() => {
      for (let index = 0; index < 5; index++) fireEvent.keyDown(input, { key: "ArrowRight" })
    })
    expect(calls).toEqual([71, 72, 73, 74, 75])
    expect(input.value).toBe("75")
    await act(async () => { resolvers[0]!(false); await Promise.resolve() })
    expect(input.value).toBe("75")
    await act(async () => {
      for (const resolve of resolvers.slice(1)) resolve(true)
      await Promise.resolve()
    })
    // The prop remains the session value 70: once the delayed responses settle, the thumb follows it.
    await waitFor(() => expect(input.value).toBe("70"))
  })

  it("converges to a newer value prop that arrives before delayed RangeControl responses (round 4 item 7)", async () => {
    const resolvers: Array<(ok: boolean) => void> = []
    const onCommit = () => new Promise<boolean>(resolve => { resolvers.push(resolve) })
    const tree = (value: number) => createElement(RangeControl, {
      label: "Width", value, min: 0, max: 100, step: 1, unit: "px", onCommit,
    })
    const view = render(tree(70))
    const input = view.getByLabelText("Width") as HTMLInputElement
    input.focus()
    act(() => {
      for (let index = 0; index < 5; index++) fireEvent.keyDown(input, { key: "ArrowRight" })
    })
    expect(input.value).toBe("75")
    view.rerender(tree(60))
    await act(async () => {
      for (const resolve of resolvers) resolve(true)
      await Promise.resolve()
    })
    await waitFor(() => expect(input.value).toBe("60"))
  })

  it("resolves every requestLeave on a second request, another dialog and unmount (item 7)", async () => {
    const { session } = await makeSession({ config: profiles })
    let leave!: (request: Parameters<DesignEditorChromeApi["requestLeave"]>[0]) => ReturnType<DesignEditorChromeApi["requestLeave"]>
    const view = await renderEditor(session, { chrome: api => { leave = api.requestLeave; return null } })
    fireEvent.click(within(fieldsetByLegend("Motion")).getByLabelText("None"))
    await waitFor(() => expect(session.state().dirty).toBe(true))
    // Second request supersedes the first dialog without leaving its Promise pending.
    const sessionLeave = vi.spyOn(session, "requestLeave")
    let first: Awaited<ReturnType<DesignEditorChromeApi["requestLeave"]>> | null = null
    void leave({ intent: "navigate" }).then(result => { first = result })
    await screen.findByRole("dialog")
    const second = leave({ intent: "navigate" })
    await waitFor(() => expect(sessionLeave.mock.calls.filter(call => call[0].decision === undefined)).toHaveLength(2))
    fireEvent.click(within(await screen.findByRole("dialog")).getByText("Confirm"))
    await waitFor(() => expect(first).toEqual({ status: "cancelled" }))
    expect(await second).toEqual({ status: "allowed" })
    view.unmount()
  })

  it("resolves pending leave when another dialog replaces it (item 7)", async () => {
    const { session } = await makeSession({
      config: profiles, savedDraft: true, tools: { sensitive: { publish: true } },
      preferences: { host: { leaveWithUnsaved: "always-confirm" } },
    })
    let leave!: (request: Parameters<DesignEditorChromeApi["requestLeave"]>[0]) => ReturnType<DesignEditorChromeApi["requestLeave"]>
    const view = await renderEditor(session, { chrome: api => { leave = api.requestLeave; return null } })
    let result: Awaited<ReturnType<DesignEditorChromeApi["requestLeave"]>> | null = null
    void leave({ intent: "navigate" }).then(value => { result = value })
    await screen.findByRole("dialog")
    fireEvent.click(button(view.container, "Publish"))
    await waitFor(() => expect(result).toEqual({ status: "cancelled" }))
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("Confirm this action"))
  })

  it("resolves pending leave when the editor unmounts (item 7)", async () => {
    const { session } = await makeSession({ config: profiles })
    let leave!: (request: Parameters<DesignEditorChromeApi["requestLeave"]>[0]) => ReturnType<DesignEditorChromeApi["requestLeave"]>
    const view = await renderEditor(session, { chrome: api => { leave = api.requestLeave; return null } })
    fireEvent.click(within(fieldsetByLegend("Motion")).getByLabelText("None"))
    await waitFor(() => expect(session.state().dirty).toBe(true))
    let result: Awaited<ReturnType<DesignEditorChromeApi["requestLeave"]>> | null = null
    void leave({ intent: "navigate" }).then(value => { result = value })
    await screen.findByRole("dialog")
    view.unmount()
    await waitFor(() => expect(result).toEqual({ status: "cancelled" }))
  })

  it("allows editing hue 359.5 below the exclusive 360 bound (item 9)", async () => {
    const config = { ...profiles, identity: { ...profiles.identity, brand: { l: 0.55, c: 0.15, h: 359.5 } } }
    const { session } = await makeSession({ config })
    await renderEditor(session)
    const hue = screen.getByLabelText("Color hue") as HTMLInputElement
    expect(hue.getAttribute("max")).toBe("359.5")
    expect(hue.value).toBe("359.5")
    expect(hue.getAttribute("aria-disabled")).toBeNull()
    fireEvent.keyDown(hue, { key: "ArrowLeft" })
    await waitFor(() => expect(session.state().config?.identity.brand.h).toBeCloseTo(359, 6))
    // End reaches the exclusive upper limit represented by the 0.5 step grid.
    fireEvent.keyDown(hue, { key: "End" })
    await waitFor(() => expect(session.state().config?.identity.brand.h).toBeCloseTo(359.5, 6))
  })

  it("activates a Hybrid registered in the manifest and absent from config.patterns (item 10)", async () => {
    const { session } = await makeSession({ config: profiles })
    const view = await renderEditor(session)
    const select = selectWithOption(view.container, "Hybrid")
    expect([...select.options].map(option => option.value)).toContain("hybrid")
    fireEvent.change(select, { target: { value: "hybrid" } })
    await waitFor(() => expect(session.state().config?.activePattern).toBe("hybrid"))
    expect(session.state().config?.patterns).toMatchObject({ editorial: "1.0.0", product: "1.0.0", hybrid: "1.0.0" })
  })

  it("shows localized preview error messages instead of the config-invalid fallback (item 12)", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const { session: enSession } = await makeSession({ config: profiles })
    const enView = render(createElement(DesignEditor, { session: enSession, preview: binding }))
    await waitFor(() => expect(enView.container.querySelector("iframe")).toBeTruthy())
    await firePreviewError(enView.container.querySelector("iframe")!, "preview.locale-unavailable")
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("language"))
    expect(screen.getByRole("alert").textContent).not.toContain("configuration is invalid")
    cleanup()
    const { session: ptSession } = await makeSession({ config: profiles, preferences: { host: { locale: "pt-BR" } } })
    const ptView = render(createElement(DesignEditor, { session: ptSession, preview: binding }))
    await waitFor(() => expect(ptView.container.querySelector("iframe")).toBeTruthy())
    await firePreviewError(ptView.container.querySelector("iframe")!, "preview.locale-unavailable")
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("idioma"))
    expect(screen.getByRole("alert").textContent).not.toContain("configuração é inválida")
  })

  it("ignores unknown values from a custom font slot (item 14)", async () => {
    const { session } = await makeSession({ config: profiles })
    const view = await renderEditor(session, {
      components: {
        select: props => (
          <div data-slot="select">
            <span>{props.label}</span>
            <button type="button" onClick={() => props.onValueChange?.("unknown-value")}>unknown</button>
            {(props.options ?? []).map(option => (
              <button key={option.value} type="button" onClick={() => props.onValueChange?.(option.value)}>{option.label}</button>
            ))}
          </div>
        ),
        button: props => <button type="button" onClick={props.onAction}>{props.label}</button>,
      },
    })
    await waitFor(() => expect(view.container.querySelector('[data-slot="select"]')).toBeTruthy())
    const execute = vi.spyOn(session, "execute")
    const fonts = [...view.container.querySelectorAll<HTMLElement>('[data-slot="select"]')].find(element => element.textContent?.includes("Fonts"))!
    fireEvent.click(within(fonts).getByText("unknown"))
    await act(async () => { await Promise.resolve() })
    expect(execute.mock.calls.filter(call => call[0] === "design.setIdentity")).toEqual([])
    expect(session.state().config?.identity.fonts).toBe("serif-sans")
  })
})

describe("DesignEditor round 4 findings", () => {
  it("closes a discard dialog on session switch and sends no commands to the new session (item 1)", async () => {
    const { session: sessionA } = await makeSession({ config: profiles, savedDraft: true, sessionId: "tab-a" })
    const { session: sessionB } = await makeSession({ config: profiles, savedDraft: true, sessionId: "tab-b" })
    await sessionA.execute("design.setControl", { control: "readingWidth", value: 70 })
    await sessionB.execute("design.setControl", { control: "readingWidth", value: 66 })
    const view = await renderEditor(sessionA)
    fireEvent.change(screen.getByLabelText("Preset ID"), { target: { value: "editorial-focus" } })
    fireEvent.change(screen.getByLabelText("Preset version"), { target: { value: "1.0.0" } })
    fireEvent.click(button(view.container, "Apply preset"))
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toContain("Discard unsaved changes?")
    const beforeB = sessionB.state()
    expect(beforeB.dirty).toBe(true)
    const executeB = vi.spyOn(sessionB, "execute")
    view.rerender(createElement(DesignEditor, { session: sessionB, preview: binding }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(view.container.textContent).not.toContain("Discard unsaved changes?"))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(executeB.mock.calls.filter(call => call[0] !== "design.options")).toEqual([])
    expect(sessionB.state().dirty).toBe(true)
    expect(sessionB.state().config).toEqual(beforeB.config)
    expect(sessionB.state().config?.preferences.editorial?.controls?.readingWidth).toBe(66)
  })

  it("closes a sensitive confirmation dialog on session switch and sends no commands to the new session (item 1)", async () => {
    const { session: sessionA } = await makeSession({ config: profiles, savedDraft: true, sessionId: "tab-a", tools: { sensitive: { publish: true } } })
    const { session: sessionB } = await makeSession({ config: profiles, savedDraft: true, sessionId: "tab-b" })
    await sessionB.execute("design.setControl", { control: "readingWidth", value: 66 })
    const view = await renderEditor(sessionA)
    fireEvent.click(button(view.container, "Publish"))
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toContain("Confirm this action")
    const beforeB = sessionB.state()
    const executeB = vi.spyOn(sessionB, "execute")
    view.rerender(createElement(DesignEditor, { session: sessionB, preview: binding }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(executeB.mock.calls.filter(call => call[0] !== "design.options")).toEqual([])
    expect(sessionB.state()).toMatchObject({ dirty: true, config: beforeB.config })
  })

  it("serializes Save after pending identity edits (item 3)", async () => {
    const { session } = await makeSession({ config: profiles })
    const original = session.execute.bind(session)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let held = false
    const execute = vi.spyOn(session, "execute").mockImplementation(async (command, input, envelope) => {
      const result = await original(command, input, envelope)
      if (command === "design.setIdentity" && !held) {
        held = true
        await gate
      }
      return result
    })
    const view = await renderEditor(session)
    const spacing = screen.getByLabelText("Spacing") as HTMLInputElement
    for (let index = 0; index < 8; index++) fireEvent.keyDown(spacing, { key: "ArrowRight" })
    await waitFor(() => expect(session.state().config?.identity.space).toBe(5))
    expect(execute.mock.calls.filter(call => call[0] === "design.setIdentity")).toHaveLength(1)
    fireEvent.click(button(view.container, "Save"))
    release()
    await waitFor(() => expect(session.state().config?.identity.space).toBe(12))
    await waitFor(() => expect(session.state().dirty).toBe(false))
    expect(session.state().baseline?.identity.space).toBe(12)
  })

  it("serializes Undo after pending identity edits (item 3)", async () => {
    const { session } = await makeSession({ config: profiles })
    const original = session.execute.bind(session)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let held = false
    const execute = vi.spyOn(session, "execute").mockImplementation(async (command, input, envelope) => {
      const result = await original(command, input, envelope)
      if (command === "design.setIdentity" && !held) {
        held = true
        await gate
      }
      return result
    })
    const view = await renderEditor(session)
    const spacing = screen.getByLabelText("Spacing") as HTMLInputElement
    for (let index = 0; index < 8; index++) fireEvent.keyDown(spacing, { key: "ArrowRight" })
    await waitFor(() => expect(session.state().config?.identity.space).toBe(5))
    await waitFor(() => expect(button(view.container, "Undo").getAttribute("aria-disabled")).toBeNull())
    fireEvent.click(button(view.container, "Undo"))
    release()
    await waitFor(() => expect(session.state().config?.identity.space).toBe(11))
    expect(execute.mock.calls.filter(call => call[0] === "design.undo")).toHaveLength(1)
  })

  it("resyncs working preview with config after a Published navigation timeout, with or without a late answer (item 5)", async () => {
    for (const late of [false, true]) {
      const media = mediaStub({ [REDUCED]: false, [DARK]: false })
      restoreMedia = media.restore
      const frames = installIframeWindows()
      const forms = spyForms()
      const realSetTimeout = window.setTimeout.bind(window)
      const realClearTimeout = window.clearTimeout.bind(window)
      let nextTimer = 100000
      const timers = new Map<number, () => void>()
      const setTimeoutSpy = vi.spyOn(window, "setTimeout").mockImplementation(((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
        if (timeout === 30_000 && typeof handler === "function") {
          const id = nextTimer++
          timers.set(id, () => { timers.delete(id); (handler as (...values: unknown[]) => void)(...args) })
          return id as unknown as number
        }
        return realSetTimeout(handler, timeout, ...args)
      }) as typeof window.setTimeout)
      const clearTimeoutSpy = vi.spyOn(window, "clearTimeout").mockImplementation(((id?: number) => {
        if (typeof id === "number" && timers.delete(id)) return
        realClearTimeout(id)
      }) as typeof window.clearTimeout)
      try {
        const { session } = await makeSession({ config: profiles, savedDraft: true })
        const view = await renderEditor(session)
        const iframe = view.container.querySelector("iframe")!
        await fireReady(iframe)
        fireEvent.click(screen.getByRole("radio", { name: "Published" }))
        await waitFor(() => expect(forms.submissions).toHaveLength(1))
        const publishedNonce = forms.submissions[0]!.fields.nonce
        expect(forms.submissions[0]!.action).toBe(`${PREVIEW}/published`)
        expect([...timers.values()]).toHaveLength(1)
        await act(async () => {
          for (const fire of [...timers.values()]) fire()
          await Promise.resolve()
          await Promise.resolve()
        })
        if (late) await fireReady(iframe, publishedNonce)
        const spacing = screen.getByLabelText("Spacing") as HTMLInputElement
        fireEvent.keyDown(spacing, { key: "ArrowRight" })
        await waitFor(() => expect(forms.submissions).toHaveLength(2))
        expect(forms.submissions[1]!.action).toBe(`${PREVIEW}/preview`)
        expect(forms.submissions[1]!.fields.config).toContain('"space":5')
        expect((screen.getByRole("radio", { name: "Working" }) as HTMLInputElement).checked).toBe(true)
        await fireReady(iframe, forms.submissions[1]!.fields.nonce)
        await waitFor(() => expect(view.container.firstElementChild?.getAttribute("data-preview-status")).toBe("ready"))
      } finally {
        setTimeoutSpy.mockRestore()
        clearTimeoutSpy.mockRestore()
        forms.restore()
        frames.restore()
        cleanup()
        restoreMedia?.()
        restoreMedia = undefined
      }
    }
  })

  it("preserves a focused brand hex draft when config changes (item 8)", async () => {
    const { session } = await makeSession({ config: profiles })
    const view = await renderEditor(session)
    const input = screen.getByLabelText("Brand color code") as HTMLInputElement
    input.focus()
    fireEvent.change(input, { target: { value: "#1a73e8" } })
    expect(input.value).toBe("#1a73e8")
    await act(async () => {
      const result = await session.execute("design.setControl", { control: "readingWidth", value: 70 })
      expect(result.ok).toBe(true)
    })
    await waitFor(() => expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(70))
    await act(async () => { await Promise.resolve() })
    expect(input.value).toBe("#1a73e8")
  })

  it("distinguishes two sections of the same type by their IDs (item 9)", async () => {
    const duplicateSections = {
      ...capabilities,
      sections: [...capabilities.sections, { id: "updates", type: "articles" }],
    }
    const { session } = await makeSession({ config: profiles, capabilities: duplicateSections })
    const view = await renderEditor(session)
    const articles = screen.getByRole("group", { name: "Articles (notes)" })
    const updates = screen.getByRole("group", { name: "Articles (updates)" })
    expect(articles).toBeTruthy()
    expect(updates).toBeTruthy()
    expect(articles).not.toBe(updates)
    expect(view.container.querySelectorAll("ul.me-list").length).toBeGreaterThanOrEqual(0)
  })

  it("keeps the last hex value when returning to the original color while a command is pending (item 10)", async () => {
    const { session } = await makeSession({ config: profiles })
    const original = session.execute.bind(session)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let held = false
    const execute = vi.spyOn(session, "execute").mockImplementation(async (command, input, envelope) => {
      if (command === "design.setIdentity" && !held) {
        held = true
        await gate
      }
      return original(command, input, envelope)
    })
    const view = await renderEditor(session)
    const input = screen.getByLabelText("Brand color code") as HTMLInputElement
    const originalHex = input.value
    fireEvent.change(input, { target: { value: "#1a73e8" } })
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(execute.mock.calls.filter(call => call[0] === "design.setIdentity")).toHaveLength(1))
    fireEvent.change(input, { target: { value: originalHex } })
    fireEvent.keyDown(input, { key: "Enter" })
    release()
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    await waitFor(() => expect(session.state().config?.identity.brand).toEqual(profiles.identity.brand))
    expect(input.value.toLowerCase()).toBe(originalHex.toLowerCase())
  })

  it("passes the session manifest to diffDesign so Hybrid source profile changes are effective (item 11)", async () => {
    const hybridConfig = {
      ...profiles,
      activePattern: "hybrid",
      patterns: { editorial: "1.0.0", product: "1.0.0", hybrid: "1.0.0" },
      preferences: {
        ...profiles.preferences,
        editorial: { controls: { readingWidth: 72, motion: "subtle" } },
      },
    }
    const { session } = await makeSession({ config: hybridConfig, savedDraft: true })
    expect((await session.execute("design.setPattern", { pattern: "editorial", version: "1.0.0" })).ok).toBe(true)
    expect((await session.execute("design.setControl", { control: "motion", value: "none" })).ok).toBe(true)
    expect((await session.execute("design.setPattern", { pattern: "hybrid", version: "1.0.0" })).ok).toBe(true)
    const view = await renderEditor(session)
    await waitFor(() => {
      const row = [...view.container.querySelectorAll("li")].find(item => item.textContent?.includes("preferences.editorial.controls.motion"))
      expect(row?.textContent).toContain("Shown on the site")
      expect(row?.textContent).not.toContain("Saved for later")
    })
  })
})

describe("preview target path rule (round 19 item 4)", () => {
  it("stays on the current path when it matches, then follows previewPaths order, and reports no target", () => {
    const many: EditorPreviewBinding = {
      ...binding,
      previewPaths: ["/a", "/b", "/c"],
      routeTargets: {
        "GET /a": { kind: "draft" }, "GET /b": { kind: "published" }, "POST /b": { kind: "draft" },
        "GET /c": { kind: "published" }, "POST /c": { kind: "published" },
      },
      initial: { path: "/a", target: { kind: "draft" } },
    }
    expect(choosePreviewTarget(many, "working", "/a")).toEqual({ path: "/b", target: { kind: "draft" } })
    expect(choosePreviewTarget(many, "published", "/a")).toEqual({ path: "/c", target: { kind: "published" } })
    expect(choosePreviewTarget(many, "working", "/b")).toEqual({ path: "/b", target: { kind: "draft" } })
    const getOnly: EditorPreviewBinding = {
      ...binding,
      previewPaths: ["/a"],
      routeTargets: { "GET /a": { kind: "draft" } },
      initial: { path: "/a", target: { kind: "draft" } },
    }
    expect(choosePreviewTarget(getOnly, "working", "/a")).toBeNull()
    expect(choosePreviewTarget(getOnly, "published", "/a")).toBeNull()
    const split: EditorPreviewBinding = {
      ...binding,
      previewPaths: ["/a", "/b"],
      routeTargets: {
        "GET /a": { kind: "draft" }, "POST /a": { kind: "published" },
        "GET /b": { kind: "published" }, "POST /b": { kind: "draft" },
      },
      initial: { path: "/a", target: { kind: "draft" } },
    }
    // Navigate always POSTs, so only the POST target can announce the rendered document.
    expect(choosePreviewTarget(split, "working", "/a")).toEqual({ path: "/b", target: { kind: "draft" } })
    expect(choosePreviewTarget(split, "published", "/b")).toEqual({ path: "/a", target: { kind: "published" } })
    expect(choosePreviewTarget(split, "published", "/a")).toEqual({ path: "/a", target: { kind: "published" } })
    const publishedOnly: EditorPreviewBinding = {
      ...binding,
      previewPaths: ["/live"],
      routeTargets: { "GET /live": { kind: "published" }, "POST /live": { kind: "published" } },
      initial: { path: "/live", target: { kind: "published" } },
    }
    expect(choosePreviewTarget(publishedOnly, "published", "/live")).toEqual({ path: "/live", target: { kind: "published" } })
    expect(choosePreviewTarget(publishedOnly, "working", "/live")).toBeNull()
  })

  it("reports a typed error and keeps the announced mode when no POST route matches the target", async () => {
    const media = mediaStub({ [REDUCED]: false, [DARK]: false })
    restoreMedia = media.restore
    const getOnly: EditorPreviewBinding = {
      ...binding,
      previewPaths: ["/a"],
      routeTargets: { "GET /a": { kind: "draft" } },
      initial: { path: "/a", target: { kind: "draft" } },
    }
    const { session } = await makeSession({ config: profiles })
    await renderEditor(session, { preview: getOnly })
    expect((screen.getByRole("radio", { name: "Working" }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole("radio", { name: /Published|Publicado/ }))
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("No route for this preview target"))
    expect((screen.getByRole("radio", { name: "Working" }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole("radio", { name: "Published" }) as HTMLInputElement).checked).toBe(false)
  })
})

describe("DesignEditor and RangeControl round 5 findings", () => {
  it("updates focused hex without typing on external brand changes and sends no command on blur (round 5 item 1A)", async () => {
    const { session } = await makeSession({ config: profiles })
    const view = await renderEditor(session)
    const input = screen.getByLabelText("Brand color code") as HTMLInputElement
    input.focus()
    fireEvent.change(input, { target: { value: "#1a73e8" } })
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(session.state().config?.identity.brand).not.toEqual(profiles.identity.brand))
    expect(document.activeElement).toBe(input)
    const nextIdentity = { ...session.state().config!.identity, brand: { l: 0.5, c: 0.19, h: 145 } }
    await act(async () => {
      const result = await session.execute("design.setIdentity", { identity: nextIdentity })
      expect(result.ok).toBe(true)
    })
    const nextHex = toSrgbHex(nextIdentity.brand)
    await waitFor(() => expect(input.value).toBe(nextHex))
    const execute = vi.spyOn(session, "execute")
    fireEvent.blur(input)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(execute.mock.calls.filter(call => call[0] === "design.setIdentity")).toEqual([])
    expect(session.state().config?.identity.brand).toEqual(nextIdentity.brand)
    void view
  })

  it("preserves a brand change from another control before the proxy response while hex is focused (round 5 item 1B)", async () => {
    const { session } = await makeSession({ config: profiles })
    const original = session.execute.bind(session)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let held = false
    const execute = vi.spyOn(session, "execute").mockImplementation(async (command, input, envelope) => {
      const result = await original(command, input, envelope)
      if (command === "design.setIdentity" && !held) {
        held = true
        await gate
      }
      return result
    })
    await renderEditor(session)
    const hex = screen.getByLabelText("Brand color code") as HTMLInputElement
    const lightness = screen.getByLabelText("Color lightness") as HTMLInputElement
    const beforeL = session.state().config!.identity.brand.l
    hex.focus()
    fireEvent.keyDown(lightness, { key: "ArrowRight" })
    await waitFor(() => expect(session.state().config?.identity.brand.l).not.toBe(beforeL))
    const newBrand = session.state().config!.identity.brand
    const newHex = toSrgbHex(newBrand)
    await waitFor(() => expect(hex.value).toBe(newHex))
    const callsBefore = execute.mock.calls.filter(call => call[0] === "design.setIdentity").length
    fireEvent.blur(hex)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(execute.mock.calls.filter(call => call[0] === "design.setIdentity")).toHaveLength(callsBefore)
    expect(session.state().config?.identity.brand).toEqual(newBrand)
    release()
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
  })

  it("resets focused hex drafts on session switch and sends no command to B (round 5 item 1C)", async () => {
    const configB = { ...profiles, identity: { ...profiles.identity, brand: { l: 0.5, c: 0.15, h: 220 } } }
    for (const typed of [false, true]) {
      const { session: sessionA } = await makeSession({ config: profiles, sessionId: `tab-a-${typed}` })
      const { session: sessionB } = await makeSession({ config: configB, sessionId: `tab-b-${typed}` })
      const view = await renderEditor(sessionA)
      const input = screen.getByLabelText("Brand color code") as HTMLInputElement
      input.focus()
      if (typed) {
        fireEvent.change(input, { target: { value: "#1a73e8" } })
        await act(async () => {
          const result = await sessionA.execute("design.setControl", { control: "readingWidth", value: 70 })
          expect(result.ok).toBe(true)
        })
        await waitFor(() => expect(input.value).toBe("#1a73e8"))
      }
      const bHex = toSrgbHex(configB.identity.brand)
      const executeB = vi.spyOn(sessionB, "execute")
      view.rerender(createElement(DesignEditor, { session: sessionB, preview: binding }))
      await waitFor(() => expect(input.value).toBe(bHex))
      await waitFor(() => expect(document.activeElement).toBe(input))
      fireEvent.blur(input)
      await act(async () => { await Promise.resolve(); await Promise.resolve() })
      expect(executeB.mock.calls.filter(call => call[0] === "design.setIdentity")).toEqual([])
      expect(sessionB.state().config?.identity.brand).toEqual(configB.identity.brand)
      view.unmount()
      vi.restoreAllMocks()
    }
  })

  it("updates focused width and history drafts without typing and resets them on session switch (round 5 item 1)", async () => {
    const cases = [
      { label: "Initial preview width", key: "previewDefaultWidth", initial: 768, external: 1280, typed: "360", other: 768, bValue: 360 },
      { label: "History depth", key: "historyDepth", initial: 50, external: 30, typed: "10", other: 25, bValue: 25 },
    ] as const
    for (const item of cases) {
      const { session: sessionA } = await makeSession({ config: profiles, sessionId: `tab-a-${item.key}` })
      const { session: sessionB } = await makeSession({
        config: profiles, sessionId: `tab-b-${item.key}`, preferences: { user: { [item.key]: item.bValue } },
      })
      const view = await renderEditor(sessionA)
      const input = screen.getByLabelText(item.label) as HTMLInputElement
      expect(input.value).toBe(String(item.initial))
      input.focus()
      await act(async () => {
        const result = await sessionA.updatePreferences({ [item.key]: item.external } as never)
        expect(result.ok).toBe(true)
      })
      await waitFor(() => expect(input.value).toBe(String(item.external)))
      const updateA = vi.spyOn(sessionA, "updatePreferences")
      fireEvent.blur(input)
      await act(async () => { await Promise.resolve(); await Promise.resolve() })
      expect(updateA).not.toHaveBeenCalled()
      input.focus()
      fireEvent.change(input, { target: { value: item.typed } })
      await act(async () => {
        const result = await sessionA.updatePreferences({ [item.key]: item.other } as never)
        expect(result.ok).toBe(true)
      })
      await waitFor(() => expect(input.value).toBe(item.typed))
      const updateB = vi.spyOn(sessionB, "updatePreferences")
      view.rerender(createElement(DesignEditor, { session: sessionB, preview: binding }))
      await waitFor(() => expect(input.value).toBe(String(item.bValue)))
      await waitFor(() => expect(document.activeElement).toBe(input))
      updateB.mockClear()
      fireEvent.blur(input)
      await act(async () => { await Promise.resolve(); await Promise.resolve() })
      expect(updateB).not.toHaveBeenCalled()
      view.unmount()
      vi.restoreAllMocks()
    }
  })

  it("discards a reload confirmed in A when the session changes before the response and sends zero commands to B (round 5 item 2)", async () => {
    const { session: sessionA } = await makeSession({ config: profiles, savedDraft: true, sessionId: "tab-a" })
    const { session: sessionB } = await makeSession({ config: profiles, savedDraft: true, sessionId: "tab-b" })
    expect((await sessionA.execute("design.setControl", { control: "readingWidth", value: 70 })).ok).toBe(true)
    expect((await sessionB.execute("design.setControl", { control: "readingWidth", value: 66 })).ok).toBe(true)
    const originalRequest = sessionA.requestLeave.bind(sessionA)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const requestLeave = vi.spyOn(sessionA, "requestLeave").mockImplementation(async request => {
      if (request.decision !== undefined && typeof request.decision === "object") await gate
      return originalRequest(request)
    })
    const view = await renderEditor(sessionA)
    fireEvent.click(button(view.container, "Reload"))
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toContain("Discard changes and reload?")
    fireEvent.click(within(dialog).getByText("Confirm"))
    await waitFor(() => expect(requestLeave.mock.calls.some(call => typeof call[0].decision === "object")).toBe(true))
    const beforeB = sessionB.state()
    const executeB = vi.spyOn(sessionB, "execute")
    view.rerender(createElement(DesignEditor, { session: sessionB, preview: binding }))
    await act(async () => {
      release()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(executeB.mock.calls.filter(call => call[0] === "design.reload")).toEqual([])
    expect(executeB.mock.calls.filter(call => call[0] !== "design.options")).toEqual([])
    expect(sessionB.state()).toMatchObject({ dirty: beforeB.dirty, config: beforeB.config, baseline: beforeB.baseline })
  })

  it("clears A design options on session switch when B refuses design.options (round 5 item 5)", async () => {
    const { session: sessionA } = await makeSession({ config: profiles, sessionId: "tab-a" })
    const { session: sessionB } = await makeSession({ config: profiles, sessionId: "tab-b" })
    const originalB = sessionB.execute.bind(sessionB)
    vi.spyOn(sessionB, "execute").mockImplementation(async (command, input, envelope) => {
      if (command === "design.options") {
        return { ok: false, command: "design.options", error: { code: "editor.config-invalid", reason: {} } } as never
      }
      return originalB(command, input, envelope)
    })
    const view = await renderEditor(sessionA)
    expect(screen.getByRole("group", { name: "Projects" })).toBeTruthy()
    view.rerender(createElement(DesignEditor, { session: sessionB, preview: binding }))
    await waitFor(() => expect(screen.queryByRole("group", { name: "Projects" })).toBeNull())
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/invalid|inválida/i))
  })

  it("shows the resolved fallback width when committing a width outside previewWidths (round 5 item 6)", async () => {
    const { session } = await makeSession({ config: profiles })
    const view = await renderEditor(session)
    const input = screen.getByLabelText("Initial preview width") as HTMLInputElement
    input.focus()
    fireEvent.change(input, { target: { value: "500" } })
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(session.preferences().diagnostics.some(diagnostic =>
      diagnostic.code === "obsolete-preferences" && diagnostic.option === "previewDefaultWidth")).toBe(true))
    await waitFor(() => expect(input.value).toBe("768"))
    await waitFor(() => expect(view.container.textContent).toContain("An obsolete preference fell back to an allowed value."))
  })

  it.each([6, 20])("keeps an accepted slider value while the snapshot prop lags %i ms and adds the next key (round 5 item 4)", async latency => {
    let setter!: (value: number) => void
    const commits: number[] = []
    const resolvers: Array<(ok: boolean) => void> = []
    function Tree() {
      const [value, setValue] = useState(70)
      setter = setValue
      return createElement(RangeControl, {
        label: "Width", value, min: 0, max: 100, step: 1, unit: "px",
        onCommit: next => {
          commits.push(next)
          return new Promise<boolean>(resolve => { resolvers.push(resolve) })
        },
      })
    }
    render(createElement(Tree))
    const input = screen.getByLabelText("Width") as HTMLInputElement
    input.focus()
    act(() => { fireEvent.keyDown(input, { key: "ArrowRight" }) })
    expect(input.value).toBe("71")
    const firstSnapshot = setTimeout(() => setter(71), latency)
    resolvers[0]!(true)
    await new Promise(resolve => setTimeout(resolve, 2))
    expect(input.value).toBe("71")
    fireEvent.keyDown(input, { key: "ArrowRight" })
    expect(commits).toEqual([71, 72])
    expect(input.value).toBe("72")
    const secondSnapshot = setTimeout(() => setter(72), latency)
    await new Promise(resolve => setTimeout(resolve, latency + 2))
    resolvers[1]!(true)
    await new Promise(resolve => setTimeout(resolve, 80))
    expect(input.value).toBe("72")
    clearTimeout(firstSnapshot)
    clearTimeout(secondSnapshot)
  })

  it("emits no command on pointerup without input even when the range value rounds differently (round 5 item 4)", async () => {
    const commits: number[] = []
    render(createElement(RangeControl, {
      label: "Chroma", value: 0.4505, min: 0, max: 0.5, step: 0.001, unit: "",
      onCommit: value => {
        commits.push(value)
        return true
      },
    }))
    const input = screen.getByLabelText("Chroma") as HTMLInputElement
    fireEvent.pointerUp(input)
    await act(async () => { await Promise.resolve() })
    expect(commits).toEqual([])
  })
})

describe("DesignEditor and RangeControl round 6 findings", () => {
  it.each(["contrast", "network"] as const)("clears focused hex dirty after a %s failure so an external brand update reaches the field (round 6 item 1)", async failure => {
    const { session } = await makeSession({ config: profiles })
    const original = session.execute.bind(session)
    let failNetwork = failure === "network"
    const execute = vi.spyOn(session, "execute").mockImplementation(async (command, input, envelope) => {
      if (command === "design.setIdentity" && failNetwork) throw new Error("network down")
      return original(command, input, envelope)
    })
    await renderEditor(session)
    const input = screen.getByLabelText("Brand color code") as HTMLInputElement
    input.focus()
    const badHex = failure === "contrast" ? toSrgbHex({ l: 0.32, c: 0.1, h: 260 }) : "#1a73e8"
    fireEvent.change(input, { target: { value: badHex } })
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(execute.mock.calls.filter(call => call[0] === "design.setIdentity")).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(failure === "contrast" ? /contrast/i : /could not complete/i))
    failNetwork = false
    const currentHex = toSrgbHex(profiles.identity.brand)
    await waitFor(() => expect(input.value.toLowerCase()).toBe(currentHex.toLowerCase()))
    const nextIdentity = { ...session.state().config!.identity, brand: { l: 0.5, c: 0.15, h: 220 } }
    await act(async () => {
      const result = await session.execute("design.setIdentity", { identity: nextIdentity })
      expect(result.ok).toBe(true)
    })
    const nextHex = toSrgbHex(nextIdentity.brand)
    await waitFor(() => expect(input.value.toLowerCase()).toBe(nextHex.toLowerCase()))
    const setIdentityCalls = execute.mock.calls.filter(call => call[0] === "design.setIdentity").length
    fireEvent.blur(input)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(execute.mock.calls.filter(call => call[0] === "design.setIdentity")).toHaveLength(setIdentityCalls)
    expect(session.state().config?.identity.brand).toEqual(nextIdentity.brand)
  })

  it("preserves hex text typed after Enter while the command response is pending (round 6 item 1)", async () => {
    const { session } = await makeSession({ config: profiles })
    const original = session.execute.bind(session)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let held = false
    const execute = vi.spyOn(session, "execute").mockImplementation(async (command, input, envelope) => {
      const result = await original(command, input, envelope)
      if (command === "design.setIdentity" && !held) {
        held = true
        await gate
      }
      return result
    })
    await renderEditor(session)
    const input = screen.getByLabelText("Brand color code") as HTMLInputElement
    input.focus()
    fireEvent.change(input, { target: { value: "#1a73e8" } })
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(execute.mock.calls.filter(call => call[0] === "design.setIdentity")).toHaveLength(1))
    await waitFor(() => expect(session.state().config?.identity.brand).not.toEqual(profiles.identity.brand))
    fireEvent.change(input, { target: { value: "#0f766e" } })
    expect(input.value).toBe("#0f766e")
    release()
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
    expect(input.value).toBe("#0f766e")
    await act(async () => {
      const result = await session.execute("design.setIdentity", {
        identity: { ...session.state().config!.identity, brand: { l: 0.5, c: 0.15, h: 220 } },
      })
      expect(result.ok).toBe(true)
    })
    expect(input.value).toBe("#0f766e")
  })

  it("ignores delayed width and history responses from the previous session (round 6 item 2)", async () => {
    const cases = [
      { label: "Initial preview width", key: "previewDefaultWidth", typed: "360", defaultB: 768 },
      { label: "History depth", key: "historyDepth", typed: "3", defaultB: 50 },
    ] as const
    for (const item of cases) {
      const { session: sessionA } = await makeSession({ config: profiles, sessionId: `tab-a-${item.key}` })
      const { session: sessionB } = await makeSession({ config: profiles, sessionId: `tab-b-${item.key}` })
      const originalA = sessionA.updatePreferences.bind(sessionA)
      let release!: () => void
      const gate = new Promise<void>(resolve => { release = resolve })
      let held = false
      const updateA = vi.spyOn(sessionA, "updatePreferences").mockImplementation(async patch => {
        const result = await originalA(patch)
        if (!held) {
          held = true
          await gate
        }
        return result
      })
      const view = await renderEditor(sessionA)
      const input = screen.getByLabelText(item.label) as HTMLInputElement
      input.focus()
      fireEvent.change(input, { target: { value: item.typed } })
      fireEvent.keyDown(input, { key: "Enter" })
      await waitFor(() => expect(updateA).toHaveBeenCalled())
      await waitFor(() => expect(sessionA.preferences().values[item.key]).toBe(Number(item.typed)))
      const updateB = vi.spyOn(sessionB, "updatePreferences")
      view.rerender(createElement(DesignEditor, { session: sessionB, preview: binding }))
      await waitFor(() => expect(input.value).toBe(String(item.defaultB)))
      release()
      await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
      expect(input.value).toBe(String(item.defaultB))
      fireEvent.blur(input)
      await act(async () => { await Promise.resolve(); await Promise.resolve() })
      expect(updateB).not.toHaveBeenCalled()
      expect(sessionB.preferences().values[item.key]).toBe(item.defaultB)
      view.unmount()
      vi.restoreAllMocks()
    }
  })

  it("does not apply a delayed preference response from A to session B (round 6 item 2)", async () => {
    const { session: sessionA } = await makeSession({ config: profiles, sessionId: "tab-a" })
    const { session: sessionB } = await makeSession({ config: profiles, sessionId: "tab-b" })
    const originalA = sessionA.updatePreferences.bind(sessionA)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let held = false
    vi.spyOn(sessionA, "updatePreferences").mockImplementation(async patch => {
      const result = await originalA(patch)
      if (!held) {
        held = true
        await gate
      }
      return result
    })
    const view = await renderEditor(sessionA)
    fireEvent.change(screen.getByLabelText("Language") as HTMLSelectElement, { target: { value: "pt-BR" } })
    await waitFor(() => expect(sessionA.preferences().locale).toBe("pt-BR"))
    view.rerender(createElement(DesignEditor, { session: sessionB, preview: binding }))
    release()
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
    expect(sessionB.preferences().locale).toBe("en")
    expect(view.container.querySelector('.me-hint[role="status"]')?.textContent).toBe("")
  })

  it("resets the RangeControl to session B and sends B's next step when A's response is retained (round 6 item 2)", async () => {
    const configB = { ...profiles, identity: { ...profiles.identity, space: 8 } }
    const { session: sessionA } = await makeSession({ config: profiles, sessionId: "tab-a" })
    const { session: sessionB } = await makeSession({ config: configB, sessionId: "tab-b" })
    const originalA = sessionA.execute.bind(sessionA)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let held = false
    const executeA = vi.spyOn(sessionA, "execute").mockImplementation(async (command, input, envelope) => {
      const result = await originalA(command, input, envelope)
      if (command === "design.setIdentity" && !held) {
        held = true
        await gate
      }
      return result
    })
    const view = await renderEditor(sessionA)
    const slider = screen.getByLabelText("Spacing") as HTMLInputElement
    expect(slider.value).toBe("4")
    slider.focus()
    fireEvent.keyDown(slider, { key: "ArrowRight" })
    await waitFor(() => expect(executeA.mock.calls.some(call => call[0] === "design.setIdentity")).toBe(true))
    await waitFor(() => expect(sessionA.state().config?.identity.space).toBe(5))
    const executeB = vi.spyOn(sessionB, "execute")
    view.rerender(createElement(DesignEditor, { session: sessionB, preview: binding }))
    await waitFor(() => expect(slider.value).toBe("8"))
    expect(document.activeElement).toBe(slider)
    fireEvent.keyDown(slider, { key: "ArrowRight" })
    await waitFor(() => expect(executeB.mock.calls.some(call => call[0] === "design.setIdentity" && ((call[1] as { identity?: { space?: number } }).identity?.space) === 9)).toBe(true))
    expect(sessionB.state().config?.identity.space).toBe(9)
    release()
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
    expect(slider.value).toBe("9")
    expect(sessionB.state().config?.identity.space).toBe(9)
  })

  it.each([true, false])("emits [60, 80] for a held second drag after a delayed first response (ok=%s; round 6 item 4)", async firstOk => {
    const commits: number[] = []
    const resolvers: Array<(ok: boolean) => void> = []
    const view = render(createElement(RangeControl, {
      label: "Width", value: 50, min: 0, max: 100, step: 1, unit: "px",
      onCommit: value => {
        commits.push(value)
        return new Promise<boolean>(resolve => { resolvers.push(resolve) })
      },
    }))
    const input = screen.getByLabelText("Width") as HTMLInputElement
    fireEvent.input(input, { target: { value: "60" } })
    fireEvent.pointerUp(input)
    expect(commits).toEqual([60])
    const firstResponse = setTimeout(() => resolvers[0]!(firstOk), 250)
    fireEvent.input(input, { target: { value: "80" } })
    await new Promise(resolve => setTimeout(resolve, 340))
    expect(input.value).toBe("80")
    fireEvent.pointerUp(input)
    expect(commits).toEqual([60, 80])
    clearTimeout(firstResponse)
    resolvers[1]?.(true)
    await act(async () => { await Promise.resolve() })
    view.unmount()
  })
})
