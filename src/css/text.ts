import { controlProperty } from "../core/own.ts"
import type { DesignResolution } from "../core/types.ts"
import { assertCssVariableSets } from "../internal/css-values.ts"
import { parseDarkSelector, parseSimpleSelector, parseSurfaceSelector, replaceAmpersand } from "./selector.ts"
import type { CssVariables, CssVariableSets } from "./index.ts"

export interface DarkScope {
  readonly selector?: string
  readonly media?: { readonly prefersColorScheme: "dark" }
}

export interface ReducedMotionScope {
  /** Structured media floor; omitted or `true` means the mandatory reduce media query. */
  readonly media?: true | { readonly prefersReducedMotion: "reduce" }
  /** Optional simple relative selector; always composed inside `scope.surface`. */
  readonly selector?: string
}

export interface CssTextScope {
  /** Host container selector of one organization and surface; never `html` or `body`. */
  readonly surface: string
  /** Class/attribute relative selector with one `&`, or structured selector and/or media. */
  readonly dark: string | DarkScope
  readonly reducedMotion?: ReducedMotionScope
}

interface NormalizedDark {
  readonly selector?: string
  readonly media: boolean
}

interface NormalizedReduced {
  readonly selector?: string
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function normalizeDark(dark: unknown): NormalizedDark {
  if (typeof dark === "string") return { selector: parseDarkSelector(dark), media: false }
  if (!isPlainObject(dark)) throw new TypeError("scope.dark must be a relative selector or a structured object")
  for (const key of Object.keys(dark)) {
    if (key !== "selector" && key !== "media") throw new TypeError("scope.dark has an unknown key")
  }
  const selectorValue = dark.selector
  const mediaValue = dark.media
  if (selectorValue === undefined && mediaValue === undefined) {
    throw new TypeError("scope.dark cannot be an empty object")
  }
  let selector: string | undefined
  if (selectorValue !== undefined) selector = parseDarkSelector(selectorValue)
  let media = false
  if (mediaValue !== undefined) {
    if (!isPlainObject(mediaValue) || Object.keys(mediaValue).length !== 1
      || mediaValue.prefersColorScheme !== "dark") {
      throw new TypeError('scope.dark.media must be exactly { prefersColorScheme: "dark" }')
    }
    media = true
  }
  return { ...(selector === undefined ? {} : { selector }), media }
}

function normalizeReduced(reducedMotion: unknown): NormalizedReduced {
  if (reducedMotion === undefined) return {}
  if (!isPlainObject(reducedMotion)) throw new TypeError("scope.reducedMotion must be an object")
  for (const key of Object.keys(reducedMotion)) {
    if (key !== "media" && key !== "selector") throw new TypeError("scope.reducedMotion has an unknown key")
  }
  const media = reducedMotion.media
  if (media !== undefined && media !== true) {
    if (!isPlainObject(media) || Object.keys(media).length !== 1 || media.prefersReducedMotion !== "reduce") {
      throw new TypeError('scope.reducedMotion.media must be true or { prefersReducedMotion: "reduce" }')
    }
  }
  const selectorValue = reducedMotion.selector
  const selector = selectorValue === undefined ? undefined : parseSimpleSelector(selectorValue)
  return selector === undefined ? {} : { selector }
}

function normalizeScope(scope: unknown): {
  readonly surface: string
  readonly dark: NormalizedDark
  readonly reducedMotion: NormalizedReduced
} {
  if (!isPlainObject(scope)) throw new TypeError("scope must be an object")
  for (const key of Object.keys(scope)) {
    if (key !== "surface" && key !== "dark" && key !== "reducedMotion") {
      throw new TypeError("scope has an unknown key")
    }
  }
  if (!("surface" in scope)) throw new TypeError("scope.surface is required")
  if (!("dark" in scope)) throw new TypeError("scope.dark is required")
  return {
    surface: parseSurfaceSelector(scope.surface),
    dark: normalizeDark(scope.dark),
    reducedMotion: normalizeReduced(scope.reducedMotion),
  }
}

function declarations(vars: CssVariables, indent: string): string {
  return Object.entries(vars)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([name, value]) => `${indent}  ${name}: ${value};`)
    .join("\n")
}

function block(selector: string, vars: CssVariables, indent = ""): string {
  return `${indent}${selector} {\n${declarations(vars, indent)}\n${indent}}`
}

function mediaBlock(query: string, body: string, indent: string): string {
  return `${indent}@media ${query} {\n${body}\n${indent}}`
}

function darkRule(dark: NormalizedDark, root: string, vars: CssVariables, indent: string): string {
  if (dark.media) {
    const selector = dark.selector === undefined ? root : replaceAmpersand(dark.selector, root)
    return mediaBlock("(prefers-color-scheme: dark)", block(selector, vars, `${indent}  `), indent)
  }
  if (dark.selector === undefined) throw new TypeError("scope.dark requires a selector or media")
  return block(replaceAmpersand(dark.selector, root), vars, indent)
}

/**
 * Generate host-scoped CSS from the four variable maps. Every rule lives under `scope.surface`;
 * nothing is emitted for `:root`. The structured media dark mode and the `prefers-reduced-motion`
 * floor are always explicit, and invalid selectors or values throw `TypeError` before any CSS.
 */
export function toCssText(sets: CssVariableSets, scope: CssTextScope): string {
  assertCssVariableSets(sets)
  const normalized = normalizeScope(scope)
  const { surface, dark, reducedMotion } = normalized
  const parts: string[] = []
  parts.push(block(surface, sets.light.full))
  parts.push(darkRule(dark, surface, sets.dark.full, ""))
  if (reducedMotion.selector !== undefined) {
    const selector = reducedMotion.selector
    const composed = `:is(${surface}${selector}, ${selector} ${surface})`
    parts.push(block(composed, sets.light.reduced))
    parts.push(darkRule(dark, composed, sets.dark.reduced, ""))
  }
  const floor = [
    block(surface, sets.light.reduced, "  "),
    darkRule(dark, surface, sets.dark.reduced, "  "),
  ].join("\n")
  parts.push(mediaBlock("(prefers-reduced-motion: reduce)", floor, ""))
  return parts.join("\n")
}

/**
 * Surface DOM attributes derived from a resolution: the active pattern and one
 * `data-morpheus-control-<kebab>` per choice control. Never identity. Kebab collisions or IDs
 * that cannot form a distinct attribute name throw `TypeError` before any attribute is emitted.
 */
export function surfaceAttributes(resolution: DesignResolution): Readonly<Record<`data-morpheus-${string}`, string>> {
  if (!isPlainObject(resolution)) throw new TypeError("surfaceAttributes expects a resolution object")
  const pattern = resolution.pattern
  if (!isPlainObject(pattern) || typeof pattern.id !== "string" || pattern.id.length === 0) {
    throw new TypeError("surfaceAttributes expects a resolution with an active pattern")
  }
  if (!isPlainObject(resolution.controls)) throw new TypeError("surfaceAttributes expects resolution controls")
  const entries: [`data-morpheus-${string}`, string][] = [["data-morpheus-pattern", pattern.id]]
  const seen = new Set<string>(["data-morpheus-pattern"])
  for (const [id, control] of Object.entries(resolution.controls)) {
    if (!isPlainObject(control)) throw new TypeError("surfaceAttributes expects applied controls")
    if (control.kind !== "choice") continue
    if (typeof control.value !== "string") throw new TypeError("Choice control values must be strings")
    const property = controlProperty(id)
    if (!property) {
      throw new TypeError(`Choice control ID cannot form a distinct kebab attribute name`)
    }
    const name = `data-morpheus-control-${property.slice("--morpheus-control-".length)}` as const
    if (seen.has(name)) {
      throw new TypeError("Choice controls collide on the same kebab attribute name")
    }
    seen.add(name)
    entries.push([name, control.value])
  }
  return Object.freeze(Object.fromEntries(entries) as Record<`data-morpheus-${string}`, string>)
}
