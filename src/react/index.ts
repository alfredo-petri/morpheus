import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type { HTMLAttributes, ReactNode, RefObject } from "react"
import type { DesignResolution, ResolvedSection } from "../core/types.ts"
import { surfaceAttributes } from "../internal/css-attributes.ts"
import { applyCssVariables, buildCssVariables } from "../internal/css-variables.ts"
import type { CssVariables, StyleTarget } from "../internal/css-variables.ts"

export type MorpheusTheme = "light" | "dark" | "system" | "inherit"
export type MorpheusMotion = "full" | "reduced" | "system"

export interface MorpheusSurfaceProps extends HTMLAttributes<HTMLElement> {
  readonly resolution: DesignResolution
  /** Requested theme; `system` follows prefers-color-scheme and `inherit` reads a `.dark` ancestor. */
  readonly theme?: MorpheusTheme
  /** Requested motion; the prefers-reduced-motion media floor always wins over `full`. */
  readonly motion?: MorpheusMotion
  readonly as?: string
}

export interface MorpheusContextValue {
  readonly resolution: DesignResolution
  readonly theme: MorpheusTheme
  readonly motion: MorpheusMotion
}

const MorpheusContext = createContext<MorpheusContextValue | null>(null)
const DARK_QUERY = "(prefers-color-scheme: dark)"
const REDUCED_QUERY = "(prefers-reduced-motion: reduce)"

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

function matchMediaList(query: string): MediaQueryList | null {
  const scope = globalThis as unknown as { matchMedia?: (input: string) => MediaQueryList }
  if (typeof scope.matchMedia === "function") return scope.matchMedia(query)
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia(query)
  }
  return null
}

function useMediaQuery(query: string, active: boolean): boolean {
  const [matches, setMatches] = useState(() => (active ? matchMediaList(query)?.matches ?? false : false))
  useEffect(() => {
    if (!active) return
    const media = matchMediaList(query)
    if (!media) {
      setMatches(false)
      return
    }
    const update = () => setMatches(media.matches)
    update()
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", update)
      return () => media.removeEventListener("change", update)
    }
    return undefined
  }, [query, active])
  return active ? matches : false
}

function hasDarkAncestor(element: HTMLElement): boolean {
  let current = element.parentElement
  while (current !== null) {
    if (current.classList.contains("dark")) return true
    current = current.parentElement
  }
  return false
}

function useInheritedDark(active: boolean, elementRef: RefObject<HTMLElement | null>, as: string): boolean {
  const [dark, setDark] = useState(false)
  useIsomorphicLayoutEffect(() => {
    if (!active) return
    const element = elementRef.current
    if (!element) return
    const update = () => {
      const next = hasDarkAncestor(element)
      setDark(previous => (previous === next ? previous : next))
    }
    update()
    const documentRoot = element.ownerDocument?.documentElement
    const view = element.ownerDocument?.defaultView
    const Observer = view?.MutationObserver ?? (typeof MutationObserver === "undefined" ? undefined : MutationObserver)
    if (!Observer || !documentRoot) return
    const observer = new Observer(() => update())
    observer.observe(documentRoot, { attributes: true, attributeFilter: ["class"], subtree: true })
    return () => observer.disconnect()
  }, [active, elementRef, as])
  return active ? dark : false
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
  const elementRef = useRef<HTMLElement | null>(null)
  const systemDark = useMediaQuery(DARK_QUERY, theme === "system")
  const reducedMedia = useMediaQuery(REDUCED_QUERY, true)
  const inheritedDark = useInheritedDark(theme === "inherit", elementRef, as)

  const effectiveTheme: "light" | "dark" = theme === "light"
    ? "light"
    : theme === "dark"
      ? "dark"
      : theme === "inherit"
        ? (inheritedDark ? "dark" : "light")
        : (systemDark ? "dark" : "light")
  const effectiveMotion: "full" | "reduced" = motion === "reduced" || reducedMedia ? "reduced" : "full"

  const appliedVariables = useRef<CssVariables>({})
  const appliedAttributes = useRef<Readonly<Record<string, string>>>({})

  useIsomorphicLayoutEffect(() => {
    const element = elementRef.current
    if (!element) return
    const sets = buildCssVariables(resolution)
    const nextVariables = sets[effectiveTheme][effectiveMotion]
    const nextAttributes = surfaceAttributes(resolution)
    const style = element.style as unknown as StyleTarget
    applyCssVariables(style, nextVariables, appliedVariables.current)
    appliedVariables.current = nextVariables
    for (const name of Object.keys(appliedAttributes.current)) {
      if (!Object.hasOwn(nextAttributes, name)) element.removeAttribute(name)
    }
    for (const [name, value] of Object.entries(nextAttributes)) element.setAttribute(name, value)
    appliedAttributes.current = nextAttributes
    return () => {
      applyCssVariables(style, {}, appliedVariables.current)
      appliedVariables.current = {}
      for (const name of Object.keys(appliedAttributes.current)) element.removeAttribute(name)
      appliedAttributes.current = {}
    }
  }, [resolution, effectiveTheme, effectiveMotion])

  const contextValue = useMemo<MorpheusContextValue>(
    () => ({ resolution, theme, motion }),
    [resolution, theme, motion],
  )

  const props = { ...rest, ref: elementRef } as HTMLAttributes<HTMLElement> & {
    ref: RefObject<HTMLElement | null>
  }
  return createElement(
    MorpheusContext.Provider,
    { value: contextValue },
    createElement(as, props, children),
  )
}

/** Resolution and requested theme/motion of the enclosing surface. */
export function useMorpheus(): MorpheusContextValue {
  const value = useContext(MorpheusContext)
  if (value === null) throw new Error("useMorpheus must be used inside MorpheusSurface")
  return value
}

/** Section entry of the enclosing resolution; fails loudly for an unknown section ID. */
export function useSectionVariant(sectionId: string): ResolvedSection {
  const { resolution } = useMorpheus()
  const section = resolution.sections.find(candidate => candidate.id === sectionId)
  if (!section) throw new Error(`Unknown section ID: ${sectionId}`)
  return section
}
