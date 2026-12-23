import { surfaceAttributes, toCssText, toCssVariables } from "../css/index.ts"
import type { CssTextScope } from "../css/index.ts"

type DesignResolution = Parameters<typeof toCssVariables>[0]

export type MorpheusTheme = "light" | "dark" | "system" | "inherit"
export type MorpheusMotion = "full" | "reduced" | "system"

export interface SurfacePropsOptions {
  /** Concrete themes are emitted inline; `system` and `inherit` leave colors to the stylesheet. */
  readonly theme?: MorpheusTheme
  /** `full` and `system` omit the duration inline so the stylesheet media floor always wins. */
  readonly motion?: MorpheusMotion
}

export type SurfacePropsResult = { readonly style: string } & Readonly<Record<`data-morpheus-${string}`, string>>

const DURATION = "--morpheus-duration"
const COLOR_PREFIX = "--morpheus-color-"
const THEMES = new Set<unknown>(["light", "dark", "system", "inherit"])
const MOTIONS = new Set<unknown>(["full", "reduced", "system"])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Frontmatter helper for Astro pages: returns the `style` string and `data-morpheus-*` attributes
 * of one surface. `surfaceStyleSheet` supplies the same resolution's scoped stylesheet; together
 * they avoid a theme or motion flash on the first paint. Never writes a full duration inline.
 */
export function surfaceProps(
  resolution: DesignResolution,
  options: SurfacePropsOptions = {},
): SurfacePropsResult {
  if (!isPlainObject(options)) throw new TypeError("surfaceProps options must be an object")
  for (const key of Object.keys(options)) {
    if (key !== "theme" && key !== "motion") throw new TypeError("surfaceProps received an unknown option")
  }
  const theme = options.theme ?? "system"
  const motion = options.motion ?? "system"
  if (!THEMES.has(theme)) throw new TypeError('surfaceProps theme must be "light", "dark", "system" or "inherit"')
  if (!MOTIONS.has(motion)) throw new TypeError('surfaceProps motion must be "full", "reduced" or "system"')
  const sets = toCssVariables(resolution)
  const concreteTheme = theme === "light" || theme === "dark" ? theme : "light"
  const source = sets[concreteTheme][motion === "reduced" ? "reduced" : "full"]
  const leaveColors = theme === "system" || theme === "inherit"
  const entries = Object.entries(source).filter(([name]) => {
    if (name === DURATION) return motion === "reduced"
    if (leaveColors && name.startsWith(COLOR_PREFIX)) return false
    return true
  })
  entries.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  const style = entries.map(([name, value]) => `${name}: ${value};`).join(" ")
  const attributes = surfaceAttributes(resolution)
  return Object.freeze({ style, ...attributes }) as SurfacePropsResult
}

/** Frontmatter helper returning the host-scoped stylesheet for one resolution and scope. */
export function surfaceStyleSheet(resolution: DesignResolution, scope: CssTextScope): string {
  return toCssText(toCssVariables(resolution), scope)
}
