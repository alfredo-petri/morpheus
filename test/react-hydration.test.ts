// @vitest-environment happy-dom
import { act, cleanup } from "@testing-library/react"
import { createElement } from "react"
import { hydrateRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { DesignResolution, DesignResult } from "@alfredo-petri/morpheus/core"
import { resolveDesign } from "@alfredo-petri/morpheus/core"
import { MorpheusSurface } from "@alfredo-petri/morpheus/react"
import { input, profiles } from "./fixtures.ts"

const REDUCED = "(prefers-reduced-motion: reduce)"
const DARK = "(prefers-color-scheme: dark)"

function ok(result: DesignResult): DesignResolution {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}
const editorial = ok(resolveDesign(input(profiles)))

function stubMedia(matches: Record<string, boolean>) {
  const listeners = new Map<string, Set<() => void>>()
  const stub = (query: string) => ({
    get matches() { return matches[query] ?? false },
    media: query,
    onchange: null,
    addEventListener: (_: string, listener: () => void) => {
      const set = listeners.get(query) ?? new Set()
      set.add(listener); listeners.set(query, set)
    },
    removeEventListener: (_: string, listener: () => void) => { listeners.get(query)?.delete(listener) },
    dispatchEvent: () => true,
  }) as unknown as MediaQueryList
  const original = globalThis.matchMedia
  const originalWindow = typeof window === "undefined" ? undefined : window.matchMedia
  globalThis.matchMedia = stub as typeof window.matchMedia
  if (typeof window !== "undefined") window.matchMedia = stub as typeof window.matchMedia
  return {
    restore() {
      globalThis.matchMedia = original
      if (typeof window !== "undefined") window.matchMedia = originalWindow as typeof window.matchMedia
    },
  }
}

let restore: (() => void) | undefined
afterEach(() => {
  cleanup()
  restore?.()
  restore = undefined
})

describe("MorpheusSurface hydration", () => {
  it("hydrates without recoverable errors or console errors when server HTML came from a runtime without matchMedia", async () => {
    const globalRecord = globalThis as unknown as { matchMedia?: unknown }
    const windowRecord = window as unknown as { matchMedia?: unknown }
    const hadGlobal = Object.hasOwn(globalRecord, "matchMedia")
    const hadWindow = Object.hasOwn(windowRecord, "matchMedia")
    const originalGlobal = globalRecord.matchMedia
    const originalWindow = windowRecord.matchMedia
    delete globalRecord.matchMedia
    delete windowRecord.matchMedia
    let serverHtml: string
    try {
      serverHtml = renderToStaticMarkup(createElement(MorpheusSurface, { resolution: editorial, theme: "system", motion: "full" },
        createElement("span", null, "server-without-media")))
    } finally {
      if (hadGlobal) globalRecord.matchMedia = originalGlobal
      else delete globalRecord.matchMedia
      if (hadWindow) windowRecord.matchMedia = originalWindow
      else delete windowRecord.matchMedia
    }
    expect(serverHtml).not.toContain("style=")
    expect(serverHtml).not.toContain("--morpheus-duration")
    const media = stubMedia({ [REDUCED]: true, [DARK]: false })
    restore = media.restore
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    const recoverable: unknown[] = []
    const container = document.createElement("div")
    document.body.append(container)
    container.innerHTML = serverHtml
    let root: ReturnType<typeof hydrateRoot> | undefined
    try {
      await act(async () => {
        root = hydrateRoot(container, createElement(MorpheusSurface, { resolution: editorial, theme: "system", motion: "full" },
          createElement("span", null, "server-without-media")), {
          onRecoverableError: error => { recoverable.push(error) },
        })
        await Promise.resolve()
      })
      expect(recoverable).toEqual([])
      expect(consoleError).not.toHaveBeenCalled()
      const surface = container.firstElementChild as HTMLElement
      expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("0ms")
      expect(surface.getAttribute("data-morpheus-pattern")).toBe("editorial")
      await act(async () => root?.unmount())
    } finally {
      consoleError.mockRestore()
      container.remove()
    }
  })

  it("hydrates without writing a full duration and applies the conservative reduced snapshot", async () => {
    const media = stubMedia({ [REDUCED]: true, [DARK]: false })
    restore = media.restore
    const element = () => createElement(MorpheusSurface, { resolution: editorial, theme: "system", motion: "full" },
      createElement("span", null, "hydrated"))
    const serverHtml = renderToStaticMarkup(element())
    expect(serverHtml).not.toContain("--morpheus-duration")
    expect(serverHtml).not.toContain("200ms")
    for (const extra of ["", " [data-morpheus-pattern]"]) {
      const container = document.createElement("div")
      container.id = `h${extra.length}`
      document.body.append(container)
      container.innerHTML = serverHtml
      const surface = container.firstElementChild as HTMLElement
      let root: ReturnType<typeof hydrateRoot> | undefined
      await act(async () => {
        root = hydrateRoot(container, element())
        await Promise.resolve()
      })
      expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("0ms")
      expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.light.brand.$value.hex)
      expect(surface.getAttribute("data-morpheus-pattern")).toBe("editorial")
      await act(async () => root?.unmount())
      container.remove()
    }
  })
})
