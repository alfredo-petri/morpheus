// @vitest-environment node
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { DesignResolution, DesignResult } from "@alfredo-petri/morpheus/core"
import { resolveDesign } from "@alfredo-petri/morpheus/core"
import { compatAvailability, hasCompatTag, prepareCompatDist } from "./compat-old.ts"
import { input, profiles } from "./fixtures.ts"

const DARK = "(prefers-color-scheme: dark)"
const REDUCED = "(prefers-reduced-motion: reduce)"

function ok(result: DesignResult): DesignResolution {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

type SurfaceComponent = typeof import("@alfredo-petri/morpheus/react").MorpheusSurface
type Theme = "light" | "dark" | "system" | "inherit"
type Motion = "full" | "reduced" | "system"

interface Scenario {
  readonly theme: Theme
  readonly motion: Motion
  readonly darkMedia: boolean
  readonly reducedMedia: boolean
  readonly inheritDark: boolean
  readonly mode: "mount" | "hydration"
}

const providedOldDist = process.env.MORPHEUS_COMPAT_OLD_DIST
const compatAvailable = compatAvailability({
  provided: providedOldDist,
  tagAvailable: Boolean(providedOldDist) || hasCompatTag(),
  ci: process.env.CI,
})
const describeCompat = compatAvailable ? describe : describe.skip
let prepared: ReturnType<typeof prepareCompatDist> | undefined
let oldSurface: SurfaceComponent
let newSurface: SurfaceComponent
let win: {
  CSSStyleDeclaration: { prototype: { setProperty: (...args: unknown[]) => unknown; removeProperty: (...args: unknown[]) => unknown } }
  Element: { prototype: { setAttribute: (...args: unknown[]) => unknown; removeAttribute: (...args: unknown[]) => unknown } }
  document: Document
  matchMedia?: unknown
}
let React: typeof import("react")
let act: typeof import("@testing-library/react").act
let cleanup: typeof import("@testing-library/react").cleanup
let render: typeof import("@testing-library/react").render
let hydrateRoot: typeof import("react-dom/client").hydrateRoot
let renderToStaticMarkup: typeof import("react-dom/server").renderToStaticMarkup
let editorial: DesignResolution
const globalsBefore = new Map<string, PropertyDescriptor | undefined>()

function setGlobal(key: string, value: unknown): void {
  if (!globalsBefore.has(key)) globalsBefore.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
  Object.defineProperty(globalThis, key, { value, writable: true, configurable: true, enumerable: true })
}

beforeAll(async () => {
  editorial = ok(resolveDesign(input(profiles)))
  const { Window } = await import("happy-dom")
  const window = new Window({ url: "http://localhost/" })
  win = window as unknown as typeof win
  for (const key of [
    "document", "navigator", "HTMLElement", "Element", "Node", "MutationObserver", "getComputedStyle",
    "CustomEvent", "Event", "Storage", "DocumentFragment", "Text", "Comment", "HTMLDivElement",
    "HTMLSpanElement", "requestAnimationFrame", "cancelAnimationFrame", "CSSStyleDeclaration",
  ]) {
    const value = (window as unknown as Record<string, unknown>)[key]
    if (value !== undefined) {
      setGlobal(key, typeof value === "function" && key === "getComputedStyle"
        ? (value as (...args: unknown[]) => unknown).bind(window)
        : value)
    }
  }
  setGlobal("window", window)
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  React = await import("react")
  newSurface = (await import("@alfredo-petri/morpheus/react")).MorpheusSurface
  const testing = await import("@testing-library/react")
  act = testing.act
  cleanup = testing.cleanup
  render = testing.render
  hydrateRoot = (await import("react-dom/client")).hydrateRoot
  renderToStaticMarkup = (await import("react-dom/server")).renderToStaticMarkup
  if (providedOldDist) oldSurface = await loadSurface(providedOldDist)
  else {
    prepared = prepareCompatDist()
    oldSurface = await loadSurface(prepared.root)
  }
})

async function loadSurface(root: string): Promise<SurfaceComponent> {
  const url = pathToFileURL(join(root, "dist/react/index.js")).href
  const module = await import(/* @vite-ignore */ url) as { MorpheusSurface: SurfaceComponent }
  return module.MorpheusSurface
}

afterAll(() => {
  prepared?.cleanup()
  for (const [key, descriptor] of globalsBefore) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete (globalThis as unknown as Record<string, unknown>)[key]
  }
})

function installMedia(dark: boolean, reduced: boolean): () => void {
  const stub = (query: string) => ({
    get matches() { return query === DARK ? dark : query === REDUCED ? reduced : false },
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  } as unknown as MediaQueryList)
  const previousGlobal = (globalThis as unknown as { matchMedia?: unknown }).matchMedia
  const previousWindow = win.matchMedia
  ;(globalThis as unknown as { matchMedia?: unknown }).matchMedia = stub
  win.matchMedia = stub
  return () => {
    ;(globalThis as unknown as { matchMedia?: unknown }).matchMedia = previousGlobal
    win.matchMedia = previousWindow
  }
}

function withNoMedia<T>(run: () => T): T {
  const previousGlobal = (globalThis as unknown as { matchMedia?: unknown }).matchMedia
  const previousWindow = win.matchMedia
  delete (globalThis as unknown as { matchMedia?: unknown }).matchMedia
  delete win.matchMedia
  try {
    return run()
  } finally {
    ;(globalThis as unknown as { matchMedia?: unknown }).matchMedia = previousGlobal
    win.matchMedia = previousWindow
  }
}

function recordWrites() {
  const styleProto = win.CSSStyleDeclaration.prototype
  const elementProto = win.Element.prototype
  const originalSet = styleProto.setProperty
  const originalRemove = styleProto.removeProperty
  const originalSetAttribute = elementProto.setAttribute
  const originalRemoveAttribute = elementProto.removeAttribute
  const events: string[] = []
  styleProto.setProperty = function (this: unknown, name: unknown, value: unknown, priority?: unknown) {
    if (typeof name === "string" && name.startsWith("--morpheus-")) events.push(`set ${name}=${String(value ?? "")}`)
    return originalSet.call(this, name, value, priority)
  }
  styleProto.removeProperty = function (this: unknown, name: unknown) {
    if (typeof name === "string" && name.startsWith("--morpheus-")) events.push(`remove ${name}`)
    return originalRemove.call(this, name)
  }
  elementProto.setAttribute = function (this: unknown, name: unknown, value: unknown) {
    if (typeof name === "string" && name.startsWith("data-morpheus-")) events.push(`attr ${name}=${String(value)}`)
    return originalSetAttribute.call(this, name, value)
  }
  elementProto.removeAttribute = function (this: unknown, name: unknown) {
    if (typeof name === "string" && name.startsWith("data-morpheus-")) events.push(`removeAttr ${name}`)
    return originalRemoveAttribute.call(this, name)
  }
  return {
    events,
    restore() {
      styleProto.setProperty = originalSet
      styleProto.removeProperty = originalRemove
      elementProto.setAttribute = originalSetAttribute
      elementProto.removeAttribute = originalRemoveAttribute
    },
  }
}

function finalSnapshot(element: Element) {
  return {
    style: element.getAttribute("style"),
    attributes: [...element.attributes].filter(attribute => attribute.name.startsWith("data-morpheus-"))
      .map(attribute => `${attribute.name}=${attribute.value}`),
  }
}

async function runScenario(Surface: SurfaceComponent, scenario: Scenario): Promise<{ readonly events: readonly string[]; readonly final: ReturnType<typeof finalSnapshot> }> {
  const darkAncestor = scenario.theme === "inherit" && scenario.inheritDark
  const tree = () => React.createElement("div", { className: darkAncestor ? "dark" : undefined },
    React.createElement(Surface, {
      id: "compat-surface",
      resolution: editorial,
      theme: scenario.theme,
      motion: scenario.motion,
    }, React.createElement("span", null, "content")))
  let html = ""
  if (scenario.mode === "hydration") html = withNoMedia(() => renderToStaticMarkup(tree()))
  const restoreMedia = installMedia(scenario.darkMedia, scenario.reducedMedia)
  const recorder = recordWrites()
  try {
    if (scenario.mode === "mount") {
      const view = render(tree())
      const surface = view.container.querySelector("#compat-surface")!
      const final = finalSnapshot(surface)
      await act(async () => view.unmount())
      cleanup()
      return { events: recorder.events.slice(), final }
    }
    const container = document.createElement("div")
    document.body.append(container)
    container.innerHTML = html
    let root: ReturnType<typeof hydrateRoot> | undefined
    await act(async () => {
      root = hydrateRoot(container, tree())
      await Promise.resolve()
    })
    const surface = container.querySelector("#compat-surface")!
    const final = finalSnapshot(surface)
    await act(async () => root?.unmount())
    container.remove()
    return { events: recorder.events.slice(), final }
  } finally {
    recorder.restore()
    restoreMedia()
  }
}

function scenarios(mode: "mount" | "hydration"): readonly Scenario[] {
  const all: Scenario[] = []
  for (const darkMedia of [false, true]) {
    for (const reducedMedia of [false, true]) {
      for (const theme of ["light", "dark", "system", "inherit"] as const) {
        for (const inheritDark of theme === "inherit" ? [false, true] : [false]) {
          for (const motion of ["full", "reduced", "system"] as const) {
            all.push({ theme, motion, darkMedia, reducedMedia, inheritDark, mode })
          }
        }
      }
    }
  }
  return all
}

describeCompat("React sequence compatibility with the published 0.8.0 dist", () => {
  for (const mode of ["mount", "hydration"] as const) {
    it(`keeps the setProperty and attribute sequence of 0.8.0 for every theme, motion and media combination on ${mode}`, async () => {
      const lightBackground = (resolveDesign(input(profiles)) as Extract<DesignResult, { ok: true }>).value.tokens.color.light.background.$value.hex
      const scenariosForMode = scenarios(mode)
      expect(scenariosForMode.length).toBe(60)
      for (const scenario of scenariosForMode) {
        const oldResult = await runScenario(oldSurface, scenario)
        const newResult = await runScenario(newSurface, scenario)
        const label = JSON.stringify(scenario)
        expect(newResult.final, label).toEqual(oldResult.final)
        if (scenario.theme === "inherit" && scenario.inheritDark) {
          // 0.8.0 wrote a transient light map, cleaned it up, then wrote the dark map and
          // redundantly removed the already removed attributes. The fixed runtime keeps the
          // dark map suffix without the transient light map or those redundant removals.
          expect(oldResult.events.some(event => event === `set --morpheus-color-background=${lightBackground}`), label).toBe(true)
          expect(newResult.events.some(event => event === `set --morpheus-color-background=${lightBackground}`), label).toBe(false)
          const redundant = 2
          const darkTail = oldResult.events.slice(oldResult.events.length - newResult.events.length - redundant)
          expect(darkTail, label).toHaveLength(newResult.events.length + redundant)
          const normalized = darkTail.filter((event, index) => {
            if (!event.startsWith("removeAttr ")) return true
            const attribute = event.slice("removeAttr ".length)
            return !darkTail.slice(index + 1).some(next => next.startsWith(`attr ${attribute}=`))
          })
          expect(normalized, label).toEqual(newResult.events)
        } else {
          expect(newResult.events, label).toEqual(oldResult.events)
        }
      }
    }, 120_000)
  }
})
