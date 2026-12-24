// @vitest-environment happy-dom
import { StrictMode, createElement, useLayoutEffect, useRef } from "react"
import type { ReactNode } from "react"
import { act, cleanup, render } from "@testing-library/react"
import { flushSync } from "react-dom"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { DesignResolution, DesignResult } from "@alfredo-petri/morpheus/core"
import { resolveDesign } from "@alfredo-petri/morpheus/core"
import { MorpheusSurface, useMorpheus, useSectionVariant } from "@alfredo-petri/morpheus/react"
import { input, profiles, withActive } from "./fixtures.ts"

function ok(result: DesignResult): DesignResolution {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

const editorial = ok(resolveDesign(input(profiles)))
const product = ok(resolveDesign(input(withActive(profiles, "product"))))
const DARK = "(prefers-color-scheme: dark)"
const REDUCED = "(prefers-reduced-motion: reduce)"

interface MediaState {
  matches: boolean
  listeners: Set<() => void>
}

function installMatchMedia(initial: Record<string, boolean> = {}, flipAfterFirstRead: Record<string, boolean> = {}) {
  const states = new Map<string, MediaState>()
  const flipped = new Set<string>()
  const stateFor = (query: string): MediaState => {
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
      get matches() {
        const value = state.matches
        if (query in flipAfterFirstRead && !flipped.has(query)) {
          flipped.add(query)
          state.matches = flipAfterFirstRead[query]!
        }
        return value
      },
      get media() { return query },
      onchange: null,
      addEventListener: (event: string, listener: () => void) => {
        if (event === "change") state.listeners.add(listener)
      },
      removeEventListener: (event: string, listener: () => void) => {
        if (event === "change") state.listeners.delete(listener)
      },
      addListener: (listener: () => void) => { state.listeners.add(listener) },
      removeListener: (listener: () => void) => { state.listeners.delete(listener) },
      dispatchEvent: () => true,
    } as unknown as MediaQueryList
  }
  const globalRecord = globalThis as unknown as { matchMedia?: typeof window.matchMedia }
  const originalGlobal = globalRecord.matchMedia
  const hadGlobal = Object.hasOwn(globalRecord, "matchMedia")
  const originalWindow = typeof window === "undefined" ? undefined : window.matchMedia
  globalRecord.matchMedia = stub as typeof window.matchMedia
  if (typeof window !== "undefined") window.matchMedia = stub as typeof window.matchMedia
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
      if (hadGlobal) globalRecord.matchMedia = originalGlobal
      else delete globalRecord.matchMedia
      if (typeof window !== "undefined") window.matchMedia = originalWindow as typeof window.matchMedia
    },
  }
}

let restoreMedia: (() => void) | undefined
afterEach(() => {
  cleanup()
  restoreMedia?.()
  restoreMedia = undefined
  vi.restoreAllMocks()
})

function installMedia(initial?: Record<string, boolean>, flipAfterFirstRead?: Record<string, boolean>) {
  const media = installMatchMedia(initial, flipAfterFirstRead)
  restoreMedia = media.restore
  return media
}

function surfaceOf(container: HTMLElement): HTMLElement {
  const element = container.firstElementChild
  if (!(element instanceof HTMLElement)) throw new Error("surface missing")
  return element
}

function spyStyleWrites() {
  const proto = Object.getPrototypeOf(document.createElement("div").style) as CSSStyleDeclaration
  const original = proto.setProperty
  const calls: [string, string][] = []
  proto.setProperty = function (this: CSSStyleDeclaration, name: string, value: string | null, priority?: string) {
    if (name.startsWith("--morpheus-")) calls.push([name, value ?? ""])
    return original.call(this, name, value, priority)
  }
  return {
    calls,
    restore() { proto.setProperty = original },
  }
}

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

describe("MorpheusSurface", () => {
  it("applies variables and surface attributes, swaps without stale names and cleans up on unmount", () => {
    installMedia({ [REDUCED]: false, [DARK]: false })
    const view = render(createElement(MorpheusSurface, {
      resolution: editorial,
      theme: "light",
      motion: "full",
    }, createElement("button", { "data-testid": "action" }, "Run")))

    const surface = surfaceOf(view.container)
    expect(surface.tagName).toBe("DIV")
    expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.light.brand.$value.hex)
    expect(surface.style.getPropertyValue("--morpheus-control-reading-width")).toBe("72ch")
    expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("200ms")
    expect(surface.getAttribute("data-morpheus-pattern")).toBe("editorial")
    expect(surface.getAttribute("data-morpheus-control-motion")).toBe("subtle")
    expect(surface.hasAttribute("data-morpheus-control-density")).toBe(false)
    expect([...surface.attributes].some(attribute => attribute.name.includes("org") || attribute.name.includes("surface"))).toBe(false)
    const button = view.getByTestId("action")

    view.rerender(createElement(MorpheusSurface, {
      resolution: product,
      theme: "dark",
      motion: "reduced",
    }, createElement("button", { "data-testid": "action" }, "Run")))
    expect(view.getByTestId("action")).toBe(button)
    expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe(product.tokens.color.dark.brand.$value.hex)
    expect(surface.style.getPropertyValue("--morpheus-control-reading-width")).toBe("")
    expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("0ms")
    expect(surface.getAttribute("data-morpheus-pattern")).toBe("product")
    expect(surface.getAttribute("data-morpheus-control-density")).toBe("comfortable")
    expect(surface.getAttribute("data-morpheus-control-preview-effects")).toBe("on")
    expect(surface.hasAttribute("data-morpheus-control-motion")).toBe(false)

    view.unmount()
    expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe("")
    expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("")
    expect(surface.hasAttribute("data-morpheus-pattern")).toBe(false)
    expect(surface.hasAttribute("data-morpheus-control-density")).toBe(false)
    expect(surface.hasAttribute("data-morpheus-control-preview-effects")).toBe(false)
  })

  it("keeps two surfaces isolated and supports another element type", () => {
    installMedia({ [REDUCED]: false, [DARK]: false })
    const tree = (first: DesignResolution, firstTheme: "light" | "dark") => createElement("div", null,
      createElement(MorpheusSurface, { key: "a", id: "one", resolution: first, theme: firstTheme, motion: "full" },
        createElement("span", null, "one")),
      createElement(MorpheusSurface, { key: "b", id: "two", resolution: editorial, theme: "light", motion: "full", as: "section" },
        createElement("span", null, "two")))

    const view = render(tree(editorial, "light"))
    const one = view.container.querySelector<HTMLElement>("#one")!
    const two = view.container.querySelector<HTMLElement>("#two")!
    expect(two.tagName).toBe("SECTION")
    const twoBefore = { style: two.getAttribute("style"), pattern: two.getAttribute("data-morpheus-pattern") }
    view.rerender(tree(product, "dark"))
    expect(one.getAttribute("data-morpheus-pattern")).toBe("product")
    expect(two.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.light.brand.$value.hex)
    expect(two.getAttribute("style")).toBe(twoBefore.style)
    expect(two.getAttribute("data-morpheus-pattern")).toBe(twoBefore.pattern)
  })

  it("resolves system theme from matchMedia, preserves the requested system theme and follows changes", () => {
    const media = installMedia({ [DARK]: false, [REDUCED]: false })
    function Probe() {
      const value = useMorpheus()
      return createElement("span", { "data-theme": value.theme, "data-motion": value.motion }, "probe")
    }
    const view = render(createElement(MorpheusSurface, {
      resolution: editorial,
      theme: "system",
      motion: "system",
    }, createElement(Probe)))
    const surface = surfaceOf(view.container)
    expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.light.brand.$value.hex)
    expect(view.container.querySelector("[data-theme]")?.getAttribute("data-theme")).toBe("system")
    expect(view.container.querySelector("[data-theme]")?.getAttribute("data-motion")).toBe("system")
    expect(media.listenerCount(DARK)).toBe(1)

    act(() => media.set(DARK, true))
    expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.dark.brand.$value.hex)
    expect(view.container.querySelector("[data-theme]")?.getAttribute("data-theme")).toBe("system")

    act(() => media.set(DARK, false))
    expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.light.brand.$value.hex)
    view.unmount()
    expect(media.listenerCount(DARK)).toBe(0)
    expect(media.listenerCount(REDUCED)).toBe(0)
  })

  it("follows a dark ancestor class for theme inherit through MutationObserver without writing classes or storage", async () => {
    installMedia({ [REDUCED]: false, [DARK]: false })
    const setItem = vi.spyOn(Storage.prototype, "setItem")
    const view = render(createElement("div", { id: "outer" },
      createElement(MorpheusSurface, { resolution: editorial, theme: "inherit", motion: "full" },
        createElement("span", null, "content"))))
    const outer = view.container.querySelector<HTMLElement>("#outer")!
    const surface = outer.querySelector<HTMLElement>("[data-morpheus-pattern]")!
    expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.light.brand.$value.hex)

    await act(async () => {
      outer.classList.add("dark")
      await Promise.resolve()
    })
    expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.dark.brand.$value.hex)

    await act(async () => {
      outer.classList.remove("dark")
      await Promise.resolve()
    })
    expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.light.brand.$value.hex)
    expect(surface.classList.contains("dark")).toBe(false)
    expect(setItem).not.toHaveBeenCalled()
  })

  it("applies only the five known colors and ignores extra tokens.color fields", () => {
    installMedia({ [REDUCED]: false, [DARK]: false })
    const extended = structuredClone(editorial) as unknown as {
      tokens: { color: { light: Record<string, unknown>; dark: Record<string, unknown> } }
    }
    for (const theme of [extended.tokens.color.light, extended.tokens.color.dark]) {
      theme.highlight = { $type: "color", $value: { colorSpace: "oklch", components: [0.7, 0.1, 40], alpha: 1, hex: "#b45309" } }
      theme.note = "metadata"
    }
    const view = render(createElement(MorpheusSurface, {
      resolution: extended as unknown as DesignResolution,
      theme: "light",
      motion: "full",
    }, createElement("span", null, "content")))
    const surface = surfaceOf(view.container)
    expect(surface.style.getPropertyValue("--morpheus-color-highlight")).toBe("")
    expect(surface.style.getPropertyValue("--morpheus-color-note")).toBe("")
    expect(surface.style.getPropertyValue("--morpheus-color-background")).toBe(editorial.tokens.color.light.background.$value.hex)
    view.unmount()
  })

  it("never writes a full duration inline when prefers-reduced-motion matches, even with motion full", () => {
    const media = installMedia({ [REDUCED]: true, [DARK]: false })
    const view = render(createElement(MorpheusSurface, {
      resolution: editorial,
      theme: "dark",
      motion: "full",
    }, createElement("span", null, "content")))
    const surface = surfaceOf(view.container)
    expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("0ms")
    expect(surface.getAttribute("style")).not.toContain("200ms")
    expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.dark.brand.$value.hex)
    expect(getComputedStyle(surface).getPropertyValue("--morpheus-duration").trim()).toBe("0ms")

    act(() => media.set(REDUCED, false))
    expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("200ms")

    act(() => media.set(REDUCED, true))
    expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("0ms")
    expect(surface.getAttribute("style")).not.toContain("200ms")
    view.unmount()
    expect(media.listenerCount(REDUCED)).toBe(0)
    expect(media.listenerCount(DARK)).toBe(0)
  })

  it("reduces motion explicitly and resolves sections through hooks", () => {
    installMedia({ [REDUCED]: false, [DARK]: false })
    function SectionProbe() {
      const section = useSectionVariant("intro")
      return createElement("span", { "data-variant": section.variant }, section.variant)
    }
    const view = render(createElement(MorpheusSurface, {
      resolution: editorial,
      theme: "light",
      motion: "reduced",
    }, createElement(SectionProbe)))
    const surface = surfaceOf(view.container)
    expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("0ms")
    expect(view.container.querySelector("[data-variant]")?.getAttribute("data-variant")).toBe("typographic")
    view.rerender(createElement(MorpheusSurface, {
      resolution: product,
      theme: "light",
      motion: "reduced",
    }, createElement(SectionProbe)))
    expect(view.container.querySelector("[data-variant]")?.getAttribute("data-variant")).toBe("showcase")
  })
  it("reapplies variables, duration and attributes when only the as prop changes", () => {
    installMedia({ [REDUCED]: false, [DARK]: false })
    const view = render(createElement(MorpheusSurface, { resolution: editorial, theme: "light", motion: "full" },
      createElement("span", null, "content")))
    const first = surfaceOf(view.container)
    view.rerender(createElement(MorpheusSurface, { resolution: editorial, theme: "light", motion: "full", as: "section" },
      createElement("span", null, "content")))
    const second = surfaceOf(view.container)
    expect(second).not.toBe(first)
    expect(second.tagName).toBe("SECTION")
    expect(second.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.light.brand.$value.hex)
    expect(second.style.getPropertyValue("--morpheus-duration")).toBe("200ms")
    expect(second.getAttribute("data-morpheus-pattern")).toBe("editorial")
    expect(second.getAttribute("data-morpheus-control-motion")).toBe("subtle")
    expect(first.style.getPropertyValue("--morpheus-color-brand")).toBe("")
    expect(first.hasAttribute("data-morpheus-pattern")).toBe(false)
    view.unmount()
    expect(second.style.getPropertyValue("--morpheus-color-brand")).toBe("")
    expect(second.hasAttribute("data-morpheus-pattern")).toBe(false)
  })

  it("rereads media before paint when the preference changed between render and subscription", () => {
    installMedia({ [REDUCED]: false, [DARK]: false }, { [REDUCED]: true, [DARK]: true })
    const view = render(createElement(MorpheusSurface, { resolution: editorial, theme: "system", motion: "full" },
      createElement("span", null, "content")))
    const surface = surfaceOf(view.container)
    expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("0ms")
    expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.dark.brand.$value.hex)
    view.unmount()
  })

  it("survives StrictMode double effects and cleans up on unmount", () => {
    installMedia({ [REDUCED]: false, [DARK]: false })
    const view = render(createElement(StrictMode, null,
      createElement(MorpheusSurface, { resolution: editorial, theme: "light", motion: "full" },
        createElement("span", null, "strict"))))
    const surface = surfaceOf(view.container)
    expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.light.brand.$value.hex)
    expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("200ms")
    expect(surface.getAttribute("data-morpheus-pattern")).toBe("editorial")
    view.unmount()
    expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe("")
    expect(surface.hasAttribute("data-morpheus-pattern")).toBe(false)
  })

  it("does not write a full duration inline when matchMedia is unavailable", () => {
    const globalRecord = globalThis as unknown as { matchMedia?: unknown }
    const windowRecord = window as unknown as { matchMedia?: unknown }
    const originalGlobal = globalRecord.matchMedia
    const originalWindow = windowRecord.matchMedia
    const hadGlobal = Object.hasOwn(globalRecord, "matchMedia")
    const hadWindow = Object.hasOwn(windowRecord, "matchMedia")
    delete globalRecord.matchMedia
    delete windowRecord.matchMedia
    try {
      const view = render(createElement(MorpheusSurface, { resolution: editorial, theme: "light", motion: "full" },
        createElement("span", null, "no media")))
      const surface = surfaceOf(view.container)
      expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("")
      expect(surface.getAttribute("style") ?? "").not.toContain("ms")
      expect(surface.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.light.brand.$value.hex)
      view.rerender(createElement(MorpheusSurface, { resolution: editorial, theme: "light", motion: "reduced" },
        createElement("span", null, "no media")))
      expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("0ms")
      view.rerender(createElement(MorpheusSurface, { resolution: editorial, theme: "light", motion: "full" },
        createElement("span", null, "no media")))
      expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("")
      view.unmount()
      expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("")
    } finally {
      if (hadGlobal) globalRecord.matchMedia = originalGlobal
      if (hadWindow) windowRecord.matchMedia = originalWindow
    }
  })


  it("gives distinct error messages from useMorpheus and useSectionVariant", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    const messages: string[] = []
    function Bare() { useMorpheus(); return null }
    function Missing() { useSectionVariant("missing"); return null }
    for (const element of [
      createElement(Bare),
      createElement(MorpheusSurface, { resolution: editorial, theme: "light", motion: "reduced" }, createElement(Missing)),
    ]) {
      let caught: unknown
      try {
        render(element)
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(Error)
      const message = (caught as Error).message
      expect(message.length).toBeGreaterThan(0)
      messages.push(message)
    }
    expect(messages[0]).toMatch(/useMorpheus.*MorpheusSurface/)
    expect(messages[1]).toMatch(/useSectionVariant/)
    expect(messages[0]).not.toBe(messages[1])
    consoleError.mockRestore()
  })

  it("keeps variables visible to children's layout effects across updates and unmount", () => {
    installMedia({ [REDUCED]: false, [DARK]: false })
    const seen: string[] = []
    function Child({ label }: { label: string }) {
      useMorpheus()
      const ref = useRef<HTMLSpanElement>(null)
      useLayoutEffect(() => {
        const surface = ref.current?.parentElement as HTMLElement
        seen.push(`${label}:setup:${surface.style.getPropertyValue("--morpheus-color-background")}`)
        return () => {
          seen.push(`${label}:cleanup:${surface.style.getPropertyValue("--morpheus-color-background")}`)
        }
      })
      return createElement("span", { ref }, label)
    }
    const tree = (theme: "light" | "dark") => createElement(MorpheusSurface, { resolution: editorial, theme, motion: "full" },
      createElement(Child, { label: theme }))
    const view = render(tree("light"))
    const surface = surfaceOf(view.container)
    seen.length = 0
    view.rerender(tree("dark"))
    view.unmount()
    const light = editorial.tokens.color.light.background.$value.hex
    const dark = editorial.tokens.color.dark.background.$value.hex
    expect(seen).toEqual([
      `light:cleanup:${light}`,
      `dark:setup:${light}`,
      `dark:cleanup:${dark}`,
    ])
    expect(surface.style.getPropertyValue("--morpheus-color-background")).toBe("")
    expect(surface.hasAttribute("data-morpheus-pattern")).toBe(false)
  })

  it("documents cleanup guarantee limits on mount, updates, as changes, unmount and StrictMode", () => {
    installMedia({ [REDUCED]: false, [DARK]: false })
    const seen: string[] = []
    function Child({ tag }: { tag: string }) {
      useMorpheus()
      const ref = useRef<HTMLSpanElement>(null)
      useLayoutEffect(() => {
        const surface = ref.current?.parentElement as HTMLElement | null
        const value = surface?.style.getPropertyValue("--morpheus-color-background")
        seen.push(`${tag}:setup:${value}`)
        return () => {
          seen.push(`${tag}:cleanup:${surface?.style.getPropertyValue("--morpheus-color-background") ?? ""}`)
        }
      })
      return createElement("span", { ref }, tag)
    }
    const tree = (theme: "light" | "dark", as = "div") => createElement(MorpheusSurface, {
      resolution: editorial, theme, motion: "full", as,
    }, createElement(Child, { tag: `${theme}-${as}` }))

    const light = editorial.tokens.color.light.background.$value.hex
    const dark = editorial.tokens.color.dark.background.$value.hex
    const view = render(tree("light"))
    expect(seen).toEqual(["light-div:setup:"])
    seen.length = 0
    view.rerender(tree("dark"))
    expect(seen).toEqual([`light-div:cleanup:${light}`, `dark-div:setup:${light}`])
    seen.length = 0
    view.rerender(tree("dark", "section"))
    expect(seen).toEqual([`dark-div:cleanup:${dark}`, "dark-section:setup:"])
    seen.length = 0
    view.unmount()
    expect(seen).toEqual([`dark-section:cleanup:${dark}`])

    seen.length = 0
    const strict = render(createElement(StrictMode, null, tree("light")))
    expect(seen).toEqual(["light-div:setup:", `light-div:cleanup:${light}`, "light-div:setup:"])
    const strictSurface = surfaceOf(strict.container)
    expect(strictSurface.style.getPropertyValue("--morpheus-color-background")).toBe(light)
    seen.length = 0
    strict.unmount()
    expect(seen).toEqual([`light-div:cleanup:${light}`])
  })

  it("calls matchMedia as a method and falls back to the window when the global one has no answer", () => {
    const list = (matches: boolean) => ({ matches, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList
    const media = installMedia({ [DARK]: false, [REDUCED]: false })
    const scope = globalThis as unknown as { matchMedia?: unknown }
    const own = Object.getOwnPropertyDescriptor(globalThis, "window")!
    const show = () => {
      const view = render(createElement(MorpheusSurface, { resolution: editorial, theme: "system", motion: "full" }))
      const { style } = surfaceOf(view.container)
      const shown = [style.getPropertyValue("--morpheus-color-background"), style.getPropertyValue("--morpheus-duration")]
      view.unmount()
      return shown
    }
    const dark = [editorial.tokens.color.dark.background.$value.hex, "0ms"]
    try {
      // As in browsers, a detached call has no receiver and throws.
      scope.matchMedia = function (this: unknown) {
        if (this !== globalThis) throw new TypeError("Illegal invocation")
        return list(true)
      }
      expect(show()).toEqual(dark)
      const holder = { matchMedia(this: unknown) { if (this !== holder) throw new TypeError("Illegal invocation"); return list(true) } }
      for (const missing of [undefined, () => null, () => undefined]) {
        scope.matchMedia = missing
        const { document, HTMLElement, Element, Node } = window
        Object.defineProperty(globalThis, "window", { configurable: true, value: Object.assign(holder, { document, HTMLElement, Element, Node, event: undefined, HTMLIFrameElement: window.HTMLIFrameElement, getSelection: () => null }) })
        try {
          expect(show(), String(missing)).toEqual(dark)
        } finally {
          Object.defineProperty(globalThis, "window", own)
        }
      }
    } finally {
      Object.defineProperty(globalThis, "window", own)
      media.restore()
    }
  })

  it("ends in the light map when a dark ancestor comes and goes around a synchronous render", async () => {
    installMedia({ [DARK]: false, [REDUCED]: false })
    const tree = (resolution: DesignResolution) => createElement(MorpheusSurface, { resolution, theme: "inherit", motion: "full" })
    const view = render(tree(editorial))
    const background = () => surfaceOf(view.container).style.getPropertyValue("--morpheus-color-background")
    await act(async () => {
      view.container.classList.add("dark")
      flushSync(() => { view.rerender(tree(product)) })
      expect(background()).toBe(product.tokens.color.dark.background.$value.hex)
      view.container.classList.remove("dark")
      await Promise.resolve()
    })
    expect(background()).toBe(product.tokens.color.light.background.$value.hex)
    // And the other way around, from a dark ancestor that leaves for a moment.
    await act(async () => { view.container.classList.add("dark"); await Promise.resolve() })
    await act(async () => {
      view.container.classList.remove("dark")
      flushSync(() => { view.rerender(tree(editorial)) })
      view.container.classList.add("dark")
      await Promise.resolve()
    })
    expect(background()).toBe(editorial.tokens.color.dark.background.$value.hex)
    const spy = spyStyleWrites()
    try {
      await act(async () => { view.container.classList.add("other"); await Promise.resolve() })
      expect(spy.calls).toEqual([])
    } finally {
      spy.restore()
    }
  })

  it("does not rewrite variables for unrelated class mutations with inherit", async () => {
    installMedia({ [REDUCED]: false, [DARK]: false })
    const view = render(createElement("div", { id: "outer" },
      createElement("div", { id: "unrelated" }),
      createElement(MorpheusSurface, { resolution: editorial, theme: "inherit", motion: "full" },
        createElement("span", null, "content"))))
    const outer = view.container.querySelector<HTMLElement>("#outer")!
    const unrelated = view.container.querySelector<HTMLElement>("#unrelated")!
    const surface = outer.querySelector<HTMLElement>("[data-morpheus-pattern]")!
    const setProperty = vi.spyOn(surface.style, "setProperty")
    setProperty.mockClear()
    for (let index = 0; index < 10; index++) {
      await act(async () => {
        unrelated.className = `other-${index}`
        await Promise.resolve()
      })
    }
    expect(setProperty).not.toHaveBeenCalled()
    await act(async () => {
      outer.classList.add("dark")
      await Promise.resolve()
    })
    expect(setProperty).toHaveBeenCalled()
    expect(surface.style.getPropertyValue("--morpheus-color-background")).toBe(editorial.tokens.color.dark.background.$value.hex)
  })

  it("rerenders useMorpheus consumers when the system theme changes", () => {
    const media = installMedia({ [REDUCED]: false, [DARK]: false })
    let renders = 0
    function Probe() {
      renders++
      const value = useMorpheus()
      return createElement("span", { "data-theme": value.theme }, "probe")
    }
    const view = render(createElement(MorpheusSurface, { resolution: editorial, theme: "system", motion: "full" },
      createElement(Probe)))
    const before = renders
    act(() => media.set(DARK, true))
    expect(renders).toBeGreaterThan(before)
    expect(surfaceOf(view.container).style.getPropertyValue("--morpheus-color-background"))
      .toBe(editorial.tokens.color.dark.background.$value.hex)
  })

  it("without matchMedia inherit still follows a dark ancestor while system falls back to light", () => {
    const globalRecord = globalThis as unknown as { matchMedia?: unknown }
    const windowRecord = window as unknown as { matchMedia?: unknown }
    const hadGlobal = Object.hasOwn(globalRecord, "matchMedia")
    const hadWindow = Object.hasOwn(windowRecord, "matchMedia")
    const originalGlobal = globalRecord.matchMedia
    const originalWindow = windowRecord.matchMedia
    delete globalRecord.matchMedia
    delete windowRecord.matchMedia
    try {
      const inherit = render(createElement("div", { className: "dark" },
        createElement(MorpheusSurface, { resolution: editorial, theme: "inherit", motion: "full" },
          createElement("span", null, "inherit"))))
      const inheritSurface = inherit.container.querySelector<HTMLElement>("[data-morpheus-pattern]")!
      expect(inheritSurface.style.getPropertyValue("--morpheus-color-background"))
        .toBe(editorial.tokens.color.dark.background.$value.hex)
      expect(inheritSurface.style.getPropertyValue("--morpheus-duration")).toBe("")

      const system = render(createElement(MorpheusSurface, { resolution: editorial, theme: "system", motion: "full" },
        createElement("span", null, "system")))
      const systemSurface = surfaceOf(system.container)
      expect(systemSurface.style.getPropertyValue("--morpheus-color-background"))
        .toBe(editorial.tokens.color.light.background.$value.hex)
      expect(systemSurface.style.getPropertyValue("--morpheus-duration")).toBe("")
    } finally {
      if (hadGlobal) globalRecord.matchMedia = originalGlobal
      else delete globalRecord.matchMedia
      if (hadWindow) windowRecord.matchMedia = originalWindow
      else delete windowRecord.matchMedia
    }
  })

  it("resolves inherit under a dark ancestor before the parent layout effect and never writes light or full duration", () => {
    const lightBg = editorial.tokens.color.light.background.$value.hex
    const darkBg = editorial.tokens.color.dark.background.$value.hex
    for (const strict of [false, true]) {
      const media = installMedia({ [DARK]: false, [REDUCED]: true })
      const spy = spyStyleWrites()
      const seen: { background: string; duration: string }[] = []
      const tree = createElement(LayoutProbe, {
        dark: true,
        onLayout: element => {
          seen.push({
            background: element.style.getPropertyValue("--morpheus-color-background"),
            duration: element.style.getPropertyValue("--morpheus-duration"),
          })
        },
      }, createElement(MorpheusSurface, { id: "inherit-surface", resolution: editorial, theme: "inherit", motion: "full" },
        createElement("span", null, "content")))
      const view = render(strict ? createElement(StrictMode, null, tree) : tree)
      try {
        expect(seen.length, `strict=${strict}`).toBeGreaterThan(0)
        for (const entry of seen) {
          expect(entry, `strict=${strict}`).toEqual({ background: darkBg, duration: "0ms" })
        }
        expect(spy.calls.some(([name, value]) => name === "--morpheus-color-background" && value === lightBg)).toBe(false)
        expect(spy.calls.some(([name, value]) => name === "--morpheus-duration" && value === "200ms")).toBe(false)
        const surface = view.container.querySelector<HTMLElement>("#inherit-surface")!
        expect(surface.style.getPropertyValue("--morpheus-color-background")).toBe(darkBg)
        expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("0ms")
        expect(surface.getAttribute("data-morpheus-pattern")).toBe("editorial")
      } finally {
        spy.restore()
        view.unmount()
        cleanup()
        media.restore()
      }
    }
  })

  it("never writes a full duration before resolving a media preference that changes between render and subscription", () => {
    const lightBg = editorial.tokens.color.light.background.$value.hex
    const darkBg = editorial.tokens.color.dark.background.$value.hex
    for (const strict of [false, true]) {
      const media = installMedia({ [DARK]: false, [REDUCED]: false }, { [DARK]: true, [REDUCED]: true })
      const spy = spyStyleWrites()
      const seen: { background: string; duration: string }[] = []
      const tree = createElement(LayoutProbe, {
        onLayout: element => {
          seen.push({
            background: element.style.getPropertyValue("--morpheus-color-background"),
            duration: element.style.getPropertyValue("--morpheus-duration"),
          })
        },
      }, createElement(MorpheusSurface, { id: "system-surface", resolution: editorial, theme: "system", motion: "full" },
        createElement("span", null, "content")))
      const view = render(strict ? createElement(StrictMode, null, tree) : tree)
      try {
        expect(seen.length, `strict=${strict}`).toBeGreaterThan(0)
        for (const entry of seen) {
          expect(entry, `strict=${strict}`).toEqual({ background: darkBg, duration: "0ms" })
        }
        expect(spy.calls.some(([name, value]) => name === "--morpheus-color-background" && value === lightBg)).toBe(false)
        expect(spy.calls.some(([name, value]) => name === "--morpheus-duration" && value === "200ms")).toBe(false)
        const surface = view.container.querySelector<HTMLElement>("#system-surface")!
        expect(surface.style.getPropertyValue("--morpheus-color-background")).toBe(darkBg)
        expect(surface.style.getPropertyValue("--morpheus-duration")).toBe("0ms")
      } finally {
        spy.restore()
        view.unmount()
        cleanup()
        media.restore()
      }
    }
  })

  it("ignores inherited properties when applying variables and surface attributes", () => {
    installMedia({ [REDUCED]: false, [DARK]: false })
    const variable = "--morpheus-inherited"
    const attribute = "data-morpheus-inherited"
    Object.defineProperty(Object.prototype, variable, { value: "#000000", enumerable: true, writable: true, configurable: true })
    Object.defineProperty(Object.prototype, attribute, { value: "leak", enumerable: true, writable: true, configurable: true })
    const view = render(createElement(MorpheusSurface, { resolution: editorial, theme: "light", motion: "full" },
      createElement("span", null, "content")))
    try {
      const surface = surfaceOf(view.container)
      expect(surface.style.getPropertyValue(variable)).toBe("")
      expect(surface.hasAttribute(attribute)).toBe(false)
      expect(surface.getAttribute("data-morpheus-pattern")).toBe("editorial")
    } finally {
      view.unmount()
      delete (Object.prototype as unknown as Record<string, unknown>)[variable]
      delete (Object.prototype as unknown as Record<string, unknown>)[attribute]
    }
  })

})
