// @vitest-environment happy-dom
import { Activity, createElement, useLayoutEffect, useRef } from "react"
import { act, cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import type { DesignResolution, DesignResult } from "@alfredo-petri/morpheus/core"
import { resolveDesign } from "@alfredo-petri/morpheus/core"
import { MorpheusSurface } from "@alfredo-petri/morpheus/react"
import { input, profiles } from "./fixtures.ts"

const DARK = "(prefers-color-scheme: dark)"
const REDUCED = "(prefers-reduced-motion: reduce)"

function ok(result: DesignResult): DesignResolution {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}
const editorial = ok(resolveDesign(input(profiles)))

function stubMedia() {
  const states = new Map<string, { matches: boolean; listeners: Set<() => void> }>()
  const state = (query: string) => {
    let item = states.get(query)
    if (!item) { item = { matches: false, listeners: new Set() }; states.set(query, item) }
    return item
  }
  const stub = (query: string) => {
    const item = state(query)
    return {
      get matches() { return item.matches },
      media: query,
      onchange: null,
      addEventListener: (event: string, listener: () => void) => { if (event === "change") item.listeners.add(listener) },
      removeEventListener: (event: string, listener: () => void) => { if (event === "change") item.listeners.delete(listener) },
      dispatchEvent: () => true,
    } as unknown as MediaQueryList
  }
  const original = globalThis.matchMedia
  const originalWindow = typeof window === "undefined" ? undefined : window.matchMedia
  globalThis.matchMedia = stub as typeof window.matchMedia
  if (typeof window !== "undefined") window.matchMedia = stub as typeof window.matchMedia
  return {
    set(query: string, matches: boolean) { const item = state(query); item.matches = matches; for (const listener of [...item.listeners]) listener() },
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

describe("MorpheusSurface React 19 Activity", () => {
  it("rereads reduced motion and dark theme after Activity hides, media changes and it shows again", async () => {
    const media = stubMedia()
    restore = media.restore
    const tree = (mode: "visible" | "hidden") => createElement(Activity, {
      mode,
      children: createElement(MorpheusSurface, { resolution: editorial, theme: "system", motion: "full" },
        createElement("span", null, "content")),
    })
    const view = render(tree("visible"))
    const surface = () => view.container.querySelector<HTMLElement>("[data-morpheus-pattern]")!
    expect(surface().style.getPropertyValue("--morpheus-duration")).toBe("200ms")
    expect(surface().style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.light.brand.$value.hex)

    view.rerender(tree("hidden"))
    act(() => {
      media.set(REDUCED, true)
      media.set(DARK, true)
    })
    view.rerender(tree("visible"))
    const shown = surface()
    expect(shown.style.getPropertyValue("--morpheus-duration")).toBe("0ms")
    expect(shown.style.getPropertyValue("--morpheus-color-brand")).toBe(editorial.tokens.color.dark.brand.$value.hex)
  })

  it("clears the surface while hidden, so children see none in the commit that shows it again", () => {
    restore = stubMedia().restore
    const seen: string[] = []
    const Child = () => {
      const ref = useRef<HTMLSpanElement>(null)
      useLayoutEffect(() => { seen.push(ref.current!.parentElement!.style.getPropertyValue("--morpheus-duration")) })
      return createElement("span", { ref })
    }
    const tree = (mode: "visible" | "hidden") => createElement(Activity, {
      mode, children: createElement(MorpheusSurface, { resolution: editorial, theme: "light", motion: "full" }, createElement(Child)),
    })
    const view = render(tree("visible"))
    const duration = () => view.container.querySelector("span")!.parentElement!.style.getPropertyValue("--morpheus-duration")
    view.rerender(tree("hidden"))
    expect(duration()).toBe("")
    seen.length = 0
    view.rerender(tree("visible"))
    expect(seen).toEqual([""])
    expect(duration()).toBe("200ms")
  })
})
