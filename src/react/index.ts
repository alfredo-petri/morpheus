import * as React from "react"
import type { HTMLAttributes, ReactNode, RefObject } from "react"
import type { DesignResolution, ResolvedSection } from "../core/types.ts"
import { surfaceAttributes } from "../internal/css-attributes.ts"
import { applyCssVariables, cssVariablesFor } from "../internal/css-variables.ts"
import type { CssVariables, StyleTarget } from "../internal/css-variables.ts"

export type MorpheusTheme = "light" | "dark" | "system" | "inherit"
export type MorpheusMotion = "full" | "reduced" | "system"

export interface MorpheusSurfaceProps extends HTMLAttributes<HTMLElement> {
  readonly resolution: DesignResolution
  /** Requested theme; `system` follows prefers-color-scheme and `inherit` reads a `.dark` ancestor. */
  readonly theme?: MorpheusTheme
  /** Requested motion; full duration is applied after mount only when prefers-reduced-motion allows. */
  readonly motion?: MorpheusMotion
  readonly as?: string
}

export interface MorpheusContextValue {
  readonly resolution: DesignResolution
  readonly theme: MorpheusTheme
  readonly motion: MorpheusMotion
}

const Context = React.createContext<MorpheusContextValue | null>(null)
const DARK = "(prefers-color-scheme: dark)"
const REDUCED = "(prefers-reduced-motion: reduce)"
const useLayout = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect

const matchMedia = (query: string): MediaQueryList | null | undefined =>
  (globalThis.matchMedia ?? globalThis.window?.matchMedia)?.(query)

/**
 * Public surface runtime: applies the theme/motion variable map and the surface attributes to
 * one host element, removes stale ones on each change and unmounts clean, and exposes the
 * resolution to descendants. It never writes classes, storage or global document state.
 */
export function MorpheusSurface({
  resolution,
  theme = "system",
  motion = "system",
  as = "div",
  children,
  ...rest
}: MorpheusSurfaceProps): ReactNode {
  const ref = React.useRef<HTMLElement | null>(null)
  const applied = React.useRef<{
    e: HTMLElement | null
    v: CssVariables
    a: Readonly<Record<string, string>>
  }>({ e: null, v: {}, a: {} })

  const clear = (state: typeof applied.current) => {
    if (!state.e) return
    applyCssVariables(state.e.style as unknown as StyleTarget, {}, state.v)
    for (const name in state.a) state.e.removeAttribute(name)
  }

  const apply = () => {
    const element = ref.current
    if (!element) return
    const state = applied.current
    if (state.e && state.e !== element) clear(state)
    const systemDark = matchMedia(DARK)?.matches
    const reduced = matchMedia(REDUCED)?.matches
    const dark = theme === "dark" || (theme === "system" ? systemDark : theme === "inherit" && element.parentElement?.closest(".dark") != null)
    const effectiveTheme = dark ? "dark" : "light"
    const effectiveMotion = motion === "reduced" || reduced ? "reduced" : reduced === false ? "full" : null
    const next = cssVariablesFor(resolution, effectiveTheme, effectiveMotion)
    const attrs = surfaceAttributes(resolution)
    applyCssVariables(element.style as unknown as StyleTarget, next, state.v)
    state.v = next
    for (const name in state.a) element.removeAttribute(name)
    for (const name in attrs) element.setAttribute(name, attrs[name as `data-morpheus-${string}`]!)
    state.a = attrs
    state.e = element
  }

  // No layout cleanup clears variables: that would expose empty variables to children's layout
  // effects. Listeners clean up here; the passive cleanup removes variables after child cleanups.
  useLayout(() => {
    const element = ref.current
    if (!element) return
    apply()
    const dark = matchMedia(DARK)
    const reduced = matchMedia(REDUCED)
    dark?.addEventListener("change", apply)
    reduced?.addEventListener("change", apply)
    let observer: MutationObserver | undefined
    if (theme === "inherit") {
      observer = new MutationObserver(apply)
      observer.observe(element.ownerDocument.documentElement, { attributes: true, attributeFilter: ["class"], subtree: true })
    }
    apply()
    return () => {
      dark?.removeEventListener("change", apply)
      reduced?.removeEventListener("change", apply)
      observer?.disconnect()
    }
  }, [resolution, theme, motion, as])
  React.useEffect(() => () => clear(applied.current), [])

  return React.createElement(Context.Provider, { value: { resolution, theme, motion } },
    React.createElement(as, { ...rest, ref } as HTMLAttributes<HTMLElement> & { ref: RefObject<HTMLElement | null> }, children))
}

/** Resolution and requested theme/motion of the enclosing surface. */
export function useMorpheus(): MorpheusContextValue {
  const value = React.useContext(Context)
  if (!value) throw Error("useMorpheus requires MorpheusSurface")
  return value
}

/** Section entry of the enclosing resolution; fails loudly for an unknown section ID. */
export function useSectionVariant(sectionId: string): ResolvedSection {
  const { resolution } = useMorpheus()
  const section = resolution.sections.find(candidate => candidate.id === sectionId)
  if (!section) throw Error("useSectionVariant: not found")
  return section
}
