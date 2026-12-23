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

function matchMedia(query: string): MediaQueryList | null | undefined {
  return globalThis.matchMedia?.(query) ?? globalThis.window?.matchMedia?.(query)
}

/** Browsers get media values synchronously; SSR and the first markup write no full duration. */
function useMedia(query: string): boolean | undefined {
  const [matches, setMatches] = React.useState(() => matchMedia(query)?.matches)
  useLayout(() => {
    const media = matchMedia(query)
    if (!media) return
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [query])
  return matches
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
  const [inherited, setInherited] = React.useState(false)
  useLayout(() => {
    if (theme !== "inherit") return
    const element = ref.current
    if (!element) return
    const update = () => setInherited(element.parentElement?.closest(".dark") != null)
    update()
    const observer = new MutationObserver(update)
    observer.observe(element.ownerDocument.documentElement, { attributes: true, attributeFilter: ["class"], subtree: true })
    return () => observer.disconnect()
  }, [theme, as])
  const dark = theme === "dark" || (theme === "system" ? systemDark : theme === "inherit" && inherited)
  const effectiveTheme: "light" | "dark" = dark ? "dark" : "light"
  const effectiveMotion: "full" | "reduced" | null = motion === "reduced" || reduced
    ? "reduced"
    : reduced === false ? "full" : null
  const applied = React.useRef<{ v: CssVariables; a: Readonly<Record<string, string>> }>({ v: {}, a: {} })

  useLayout(() => {
    const element = ref.current
    if (!element) return
    const next = cssVariablesFor(resolution, effectiveTheme, effectiveMotion)
    const attrs = surfaceAttributes(resolution)
    const style = element.style as unknown as StyleTarget
    const state = applied.current
    applyCssVariables(style, next, state.v)
    state.v = next
    for (const name in state.a) element.removeAttribute(name)
    for (const name in attrs) element.setAttribute(name, attrs[name as `data-morpheus-${string}`]!)
    state.a = attrs
    return () => {
      applyCssVariables(style, {}, state.v)
      for (const name in state.a) element.removeAttribute(name)
    }
  }, [resolution, effectiveTheme, effectiveMotion, as])

  return React.createElement(Context.Provider, { value: { resolution, theme, motion } },
    React.createElement(as, { ...rest, ref } as HTMLAttributes<HTMLElement> & { ref: RefObject<HTMLElement | null> }, children))
}

/** Resolution and requested theme/motion of the enclosing surface. */
export function useMorpheus(): MorpheusContextValue {
  const value = React.useContext(Context)
  if (!value) throw Error()
  return value
}

/** Section entry of the enclosing resolution; fails loudly for an unknown section ID. */
export function useSectionVariant(sectionId: string): ResolvedSection {
  const { resolution } = useMorpheus()
  const section = resolution.sections.find(candidate => candidate.id === sectionId)
  if (!section) throw Error()
  return section
}
