// @vitest-environment happy-dom
import { act, cleanup } from "@testing-library/react"
import { createElement } from "react"
import { hydrateRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { referenceManifest } from "@alfredo-petri/morpheus/core"
import { createDesignPublication, createInMemoryDesignRepository } from "@alfredo-petri/morpheus/publication"
import { createEditorSession } from "@alfredo-petri/morpheus/editor"
import type { EditorPreviewBinding } from "@alfredo-petri/morpheus/preview"
import { DesignEditor } from "@alfredo-petri/morpheus/react/editor"
import { capabilities, context, profiles } from "./fixtures.ts"

const REDUCED = "(prefers-reduced-motion: reduce)"
const binding: EditorPreviewBinding = {
  editorOrigin: "https://editor.example.com:5173", previewOrigin: "https://preview.example.com:4443",
  previewPaths: ["/preview"], routeTargets: { "GET /preview": { kind: "draft" }, "POST /preview": { kind: "draft" } },
  csrf: { field: "csrf", token: "t".repeat(32) }, initial: { path: "/preview", target: { kind: "draft" } },
}

async function makeSession() {
  const clock = { now: () => new Date("2026-12-23T12:00:00.000Z") }
  const policy = { authorize: async () => ({ allowed: true }) }
  const publication = createDesignPublication({ repository: createInMemoryDesignRepository(), policy, clock, events: { deliver: async () => {} }, manifest: referenceManifest })
  return createEditorSession({ publication, policy, clock, context, actor: "ana", sessionId: "tab-1", capabilities, manifest: referenceManifest, initialConfig: profiles })
}

function stubMedia(matches: boolean) {
  const listeners = new Set<() => void>()
  const stub = (query: string): MediaQueryList => ({
    get matches() { return query === REDUCED ? matches : false },
    media: query,
    onchange: null,
    addEventListener: (_: string, listener: () => void) => { if (query === REDUCED) listeners.add(listener) },
    removeEventListener: (_: string, listener: () => void) => { if (query === REDUCED) listeners.delete(listener) },
    addListener: (listener: () => void) => { if (query === REDUCED) listeners.add(listener) },
    removeListener: (listener: () => void) => { if (query === REDUCED) listeners.delete(listener) },
    dispatchEvent: () => true,
  }) as unknown as MediaQueryList
  const original = window.matchMedia
  window.matchMedia = stub as typeof window.matchMedia
  return {
    listenerCount: () => listeners.size,
    restore: () => { window.matchMedia = original },
  }
}

let restoreFrames: (() => void) | undefined
beforeEach(() => {
  const windows = new WeakMap<HTMLIFrameElement, Window>()
  const original = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow")
  const fakeFor = (element: HTMLIFrameElement): Window => {
    let found = windows.get(element)
    if (!found) {
      found = { postMessage: () => undefined, closed: false } as unknown as Window
      windows.set(element, found)
    }
    return found
  }
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    configurable: true,
    get(this: HTMLIFrameElement) { return fakeFor(this) },
  })
  restoreFrames = () => {
    if (original) Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", original)
    else delete (HTMLIFrameElement.prototype as unknown as { contentWindow?: unknown }).contentWindow
  }
})
afterEach(() => {
  cleanup()
  restoreFrames?.()
  restoreFrames = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe("DesignEditor hydration", () => {
  it("hydrates server markup without mismatch and applies reduced motion before paint", async () => {
    const session = await makeSession()
    const globalRecord = globalThis as unknown as { matchMedia?: unknown }
    const windowRecord = window as unknown as { matchMedia?: unknown }
    const saved = [globalRecord.matchMedia, windowRecord.matchMedia]
    delete globalRecord.matchMedia
    delete windowRecord.matchMedia
    let serverHtml: string
    try {
      serverHtml = renderToStaticMarkup(createElement(DesignEditor, { session, preview: binding }))
    } finally {
      if (saved[0] === undefined) delete globalRecord.matchMedia
      else globalRecord.matchMedia = saved[0]
      if (saved[1] === undefined) delete windowRecord.matchMedia
      else windowRecord.matchMedia = saved[1]
    }
    expect(serverHtml).toContain('data-editor-motion="full"')
    const media = stubMedia(true)
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    const recoverable: unknown[] = []
    const container = document.createElement("div")
    document.body.append(container)
    container.innerHTML = serverHtml
    let root: ReturnType<typeof hydrateRoot> | undefined
    try {
      await act(async () => {
        root = hydrateRoot(container, createElement(DesignEditor, { session, preview: binding }), {
          onRecoverableError: error => { recoverable.push(error) },
        })
        await Promise.resolve()
      })
      expect(recoverable).toEqual([])
      expect(consoleError).not.toHaveBeenCalled()
      const rootElement = container.firstElementChild as HTMLElement
      expect(rootElement.getAttribute("data-editor-motion")).toBe("reduced")
      await act(async () => { await session.updateSystemReducedMotion(true) })
      expect(media.listenerCount()).toBe(1)
      await act(async () => root?.unmount())
      expect(media.listenerCount()).toBe(0)
    } finally {
      consoleError.mockRestore()
      media.restore()
    }
  })
})
