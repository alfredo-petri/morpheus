// @vitest-environment happy-dom
import { act, cleanup } from "@testing-library/react"
import { StrictMode, createElement, useLayoutEffect, useRef } from "react"
import type { ReactNode } from "react"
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

function LayoutProbe({ dark = false, onLayout, children }: {
  dark?: boolean
  onLayout: (element: HTMLElement) => void
  children?: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const surface = ref.current?.firstElementChild
    if (surface instanceof HTMLElement) onLayout(surface)
  })
  return createElement("div", { ref, className: dark ? "dark" : undefined }, children)
}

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

  it("hydrates theme=system with dark media before the parent layout effect and never writes light or full duration", async () => {
    const lightBg = editorial.tokens.color.light.background.$value.hex
    const darkBg = editorial.tokens.color.dark.background.$value.hex
    for (const strict of [false, true]) {
      const globalRecord = globalThis as unknown as { matchMedia?: unknown }
      const windowRecord = window as unknown as { matchMedia?: unknown }
      const hadGlobal = Object.hasOwn(globalRecord, "matchMedia")
      const hadWindow = Object.hasOwn(windowRecord, "matchMedia")
      const originalGlobal = globalRecord.matchMedia
      const originalWindow = windowRecord.matchMedia
      delete globalRecord.matchMedia
      delete windowRecord.matchMedia
      const tree = (onLayout: (element: HTMLElement) => void) => {
        const element = createElement(MorpheusSurface, { id: "hydrated-system-surface", resolution: editorial, theme: "system", motion: "full" },
          createElement("span", null, "content"))
        const wrapped = createElement(LayoutProbe, { onLayout }, element)
        return strict ? createElement(StrictMode, null, wrapped) : wrapped
      }
      let serverHtml: string
      try {
        serverHtml = renderToStaticMarkup(tree(() => {}))
      } finally {
        if (hadGlobal) globalRecord.matchMedia = originalGlobal
        else delete globalRecord.matchMedia
        if (hadWindow) windowRecord.matchMedia = originalWindow
        else delete windowRecord.matchMedia
      }
      const media = stubMedia({ [DARK]: true, [REDUCED]: true })
      restore = media.restore
      const proto = Object.getPrototypeOf(document.createElement("div").style) as CSSStyleDeclaration
      const originalSet = proto.setProperty
      const calls: [string, string][] = []
      proto.setProperty = function (this: CSSStyleDeclaration, name: string, value: string | null, priority?: string) {
        if (name.startsWith("--morpheus-")) calls.push([name, value ?? ""])
        return originalSet.call(this, name, value, priority)
      }
      const container = document.createElement("div")
      document.body.append(container)
      container.innerHTML = serverHtml
      const seen: { background: string; duration: string }[] = []
      let root: ReturnType<typeof hydrateRoot> | undefined
      try {
        await act(async () => {
          root = hydrateRoot(container, tree(element => {
            seen.push({
              background: element.style.getPropertyValue("--morpheus-color-background"),
              duration: element.style.getPropertyValue("--morpheus-duration"),
            })
          }))
          await Promise.resolve()
        })
        expect(seen.length, `strict=${strict}`).toBeGreaterThan(0)
        for (const entry of seen) {
          expect(entry.background, `strict=${strict}`).not.toBe(lightBg)
          expect([darkBg, ""]).toContain(entry.background)
          expect(entry.duration, `strict=${strict}`).not.toBe("200ms")
          expect(["0ms", ""]).toContain(entry.duration)
        }
        expect(calls.some(([name, value]) => name === "--morpheus-color-background" && value === lightBg)).toBe(false)
        expect(calls.some(([name, value]) => name === "--morpheus-duration" && value === "200ms")).toBe(false)
        const surface = container.querySelector<HTMLElement>("#hydrated-system-surface")!
        expect(surface.style.getPropertyValue("--morpheus-color-background")).toBe(darkBg)
        expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("0ms")
        expect(surface.getAttribute("data-morpheus-pattern")).toBe("editorial")
      } finally {
        proto.setProperty = originalSet
        if (root) await act(async () => root?.unmount())
        container.remove()
        restore?.()
        restore = undefined
      }
    }
  })


  it("hydrates theme=inherit under a dark ancestor before the parent layout effect and never writes light or full duration", async () => {
    const lightBg = editorial.tokens.color.light.background.$value.hex
    const darkBg = editorial.tokens.color.dark.background.$value.hex
    for (const strict of [false, true]) {
      const globalRecord = globalThis as unknown as { matchMedia?: unknown }
      const windowRecord = window as unknown as { matchMedia?: unknown }
      const hadGlobal = Object.hasOwn(globalRecord, "matchMedia")
      const hadWindow = Object.hasOwn(windowRecord, "matchMedia")
      const originalGlobal = globalRecord.matchMedia
      const originalWindow = windowRecord.matchMedia
      delete globalRecord.matchMedia
      delete windowRecord.matchMedia
      const tree = (onLayout: (element: HTMLElement) => void) => {
        const element = createElement(MorpheusSurface, { id: "hydrated-inherit-surface", resolution: editorial, theme: "inherit", motion: "full" },
          createElement("span", null, "content"))
        const wrapped = createElement(LayoutProbe, { dark: true, onLayout }, element)
        return strict ? createElement(StrictMode, null, wrapped) : wrapped
      }
      let serverHtml: string
      try {
        serverHtml = renderToStaticMarkup(tree(() => {}))
      } finally {
        if (hadGlobal) globalRecord.matchMedia = originalGlobal
        else delete globalRecord.matchMedia
        if (hadWindow) windowRecord.matchMedia = originalWindow
        else delete windowRecord.matchMedia
      }
      const media = stubMedia({ [DARK]: false, [REDUCED]: true })
      restore = media.restore
      const proto = Object.getPrototypeOf(document.createElement("div").style) as CSSStyleDeclaration
      const originalSet = proto.setProperty
      const calls: [string, string][] = []
      proto.setProperty = function (this: CSSStyleDeclaration, name: string, value: string | null, priority?: string) {
        if (name.startsWith("--morpheus-")) calls.push([name, value ?? ""])
        return originalSet.call(this, name, value, priority)
      }
      const container = document.createElement("div")
      document.body.append(container)
      container.innerHTML = serverHtml
      const seen: { background: string; duration: string }[] = []
      let root: ReturnType<typeof hydrateRoot> | undefined
      try {
        await act(async () => {
          root = hydrateRoot(container, tree(element => {
            seen.push({
              background: element.style.getPropertyValue("--morpheus-color-background"),
              duration: element.style.getPropertyValue("--morpheus-duration"),
            })
          }))
          await Promise.resolve()
        })
        expect(seen.length, `strict=${strict}`).toBeGreaterThan(0)
        for (const entry of seen) {
          expect(entry.background, `strict=${strict}`).not.toBe(lightBg)
          expect([darkBg, ""]).toContain(entry.background)
          expect(entry.duration, `strict=${strict}`).not.toBe("200ms")
          expect(["0ms", ""]).toContain(entry.duration)
        }
        expect(calls.some(([name, value]) => name === "--morpheus-color-background" && value === lightBg)).toBe(false)
        expect(calls.some(([name, value]) => name === "--morpheus-duration" && value === "200ms")).toBe(false)
        const surface = container.querySelector<HTMLElement>("#hydrated-inherit-surface")!
        expect(surface.style.getPropertyValue("--morpheus-color-background")).toBe(darkBg)
        expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("0ms")
        expect(surface.getAttribute("data-morpheus-pattern")).toBe("editorial")
      } finally {
        proto.setProperty = originalSet
        if (root) await act(async () => root?.unmount())
        container.remove()
        restore?.()
        restore = undefined
      }
    }
  })

})
