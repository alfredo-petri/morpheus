import * as React from "react"
import type { HTMLAttributes, ReactNode, RefObject } from "react"
import type { DesignResolution, ResolvedSection } from "../core/types.ts"
import { surfaceAttributes } from "../internal/css-attributes.ts"
import { cssVariablesFor } from "../internal/css-variables.ts"
import type { CssVariables } from "../internal/css-variables.ts"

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

/** Browsers get media values synchronously; SSR and the first markup write no full duration. */
function useMedia(query: string): boolean | undefined {
  const media = matchMedia(query)
  return React.useSyncExternalStore(
    (change) => {
      media?.addEventListener("change", change)
      return () => media?.removeEventListener("change", change)
    },
    () => media?.matches,
    () => undefined,
  )
}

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
  const systemDark = useMedia(DARK)
  const reduced = useMedia(REDUCED)
  const inherited = React.useSyncExternalStore(
    (change) => {
      const element = ref.current
      if (theme !== "inherit" || !element) return () => {}
      const observer = new MutationObserver(change)
      observer.observe(element.ownerDocument.documentElement, { attributes: true, attributeFilter: ["class"], subtree: true })
      change()
      return () => observer.disconnect()
    },
    () => theme === "inherit" && ref.current?.parentElement?.closest(".dark") != null,
    () => false,
  )
  const dark = theme === "dark" || (theme === "system" ? systemDark : inherited)
  const effectiveTheme: "light" | "dark" = dark ? "dark" : "light"
  const effectiveMotion: "full" | "reduced" | null = motion === "reduced" || reduced
    ? "reduced"
    : reduced === false ? "full" : null
  const applied = React.useRef<{
    e: HTMLElement | null
    v: CssVariables
    a: Readonly<Record<string, string>>
  }>({ e: null, v: {}, a: {} })

  const clear = (state: typeof applied.current) => {
    if (!state.e) return
    for (const name in state.v) state.e.style.removeProperty(name)
    for (const name in state.a) state.e.removeAttribute(name)
  }

  // No layout cleanup clears variables: that would expose empty variables to children's layout
  // effects. Stale names are removed while applying the next map; passive cleanup runs after
  // child layout cleanups on unmount.
  useLayout(() => {
    const element = ref.current
    if (!element) return
    const state = applied.current
    if (state.e && state.e !== element) clear(state)
    const next = cssVariablesFor(resolution, effectiveTheme, effectiveMotion)
    const attrs = surfaceAttributes(resolution)
    for (const name in state.v) if (!(name in next)) element.style.removeProperty(name)
    for (const name in next) element.style.setProperty(name, next[name as `--morpheus-${string}`]!)
    state.v = next
    for (const name in state.a) element.removeAttribute(name)
    for (const name in attrs) element.setAttribute(name, attrs[name as `data-morpheus-${string}`]!)
    state.a = attrs
    state.e = element
  }, [resolution, effectiveTheme, effectiveMotion, as])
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
