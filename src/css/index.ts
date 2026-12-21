import { z } from "zod"
import { checkContrast } from "../core/tokens.ts"
import type { DesignResolution, DesignTokens } from "../core/types.ts"

export type CssVariables = Readonly<Record<`--morphic-${string}`, string>>

export interface CssVariableSets {
  readonly light: { readonly full: CssVariables; readonly reduced: CssVariables }
  readonly dark: { readonly full: CssVariables; readonly reduced: CssVariables }
}

/** Structural subset of `CSSStyleDeclaration`; no DOM dependency. */
export interface StyleTarget {
  setProperty(name: string, value: string): void
  removeProperty(name: string): unknown
}

const finite = z.number().finite().nonnegative()
const color = z.object({ $value: z.object({ hex: z.string().regex(/^#[0-9a-f]{6}$/) }) })
const palette = z.object({ background: color, text: color, brand: color, onBrand: color, focus: color })
const px = z.object({ $value: z.object({ value: finite, unit: z.literal("px") }) })
const family = z.object({ $value: z.array(z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} -]{0,63}$/u)).min(1) })

const resolutionSchema = z.object({
  tokens: z.object({
    color: z.object({ light: palette, dark: palette }),
    font: z.object({ heading: family, body: family }),
    space: z.object({ xs: px, s: px, m: px, l: px, xl: px }),
    radius: px,
    duration: z.object({ $value: z.object({ value: finite, unit: z.literal("ms") }) }),
  }),
  controls: z.record(
    z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
    z.union([
      z.object({ kind: z.literal("choice") }),
      z.object({ kind: z.literal("range"), value: finite, unit: z.enum(["ch", "px"]) }),
    ]),
  ),
})

const GENERIC = new Set([
  "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "math", "emoji", "fangsong",
  "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded",
])

const fontList = (families: readonly string[]) =>
  families.map(name => (GENERIC.has(name) ? name : `"${name}"`)).join(", ")

const NAME = /^--morphic-[a-z0-9]+(-[a-z0-9]+)*$/
const kebab = (id: string) => id.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/_/g, "-").toLowerCase()

/**
 * Variable maps for each theme and motion preference (D05). The host applies one map to the
 * container of a surface and removes the previous one; nothing global is emitted.
 */
export function toCssVariables(resolution: DesignResolution): CssVariableSets {
  const parsed = resolutionSchema.safeParse(resolution)
  if (!parsed.success) throw new TypeError("toCssVariables accepts only a successful resolveDesign value")
  const { tokens } = resolution
  const { failures } = checkContrast(tokens)
  if (failures.length > 0) throw new TypeError("toCssVariables refused a resolution that fails the contrast checks")

  const shared: Record<string, string> = {
    "--morphic-font-heading": fontList(tokens.font.heading.$value),
    "--morphic-font-body": fontList(tokens.font.body.$value),
    "--morphic-radius": `${tokens.radius.$value.value}px`,
  }
  for (const [step, token] of Object.entries(tokens.space)) shared[`--morphic-space-${step}`] = `${token.$value.value}px`
  for (const [id, control] of Object.entries(resolution.controls)) {
    if (control.kind !== "range") continue
    const name = `--morphic-control-${kebab(id)}`
    if (!NAME.test(name) || name in shared) throw new TypeError("Control IDs must map to distinct CSS names")
    shared[name] = `${control.value}${control.unit}`
  }

  const theme = (name: keyof DesignTokens["color"]) => {
    const colors = tokens.color[name]
    const base = {
      "--morphic-color-background": colors.background.$value.hex,
      "--morphic-color-text": colors.text.$value.hex,
      "--morphic-color-brand": colors.brand.$value.hex,
      "--morphic-color-on-brand": colors.onBrand.$value.hex,
      "--morphic-color-focus": colors.focus.$value.hex,
      ...shared,
    }
    return {
      full: Object.freeze({ ...base, "--morphic-duration": `${tokens.duration.$value.value}ms` }),
      reduced: Object.freeze({ ...base, "--morphic-duration": "0ms" }),
    }
  }
  return Object.freeze({ light: Object.freeze(theme("light")), dark: Object.freeze(theme("dark")) })
}

/** Replace the variables of one surface: set `next` and remove names only `previous` had. */
export function applyCssVariables(target: StyleTarget, next: CssVariables, previous: CssVariables = {}): void {
  for (const name of Object.keys(previous)) if (!(name in next)) target.removeProperty(name)
  for (const [name, value] of Object.entries(next)) {
    if (!NAME.test(name)) throw new TypeError("Only --morphic- custom properties can be applied")
    target.setProperty(name, value)
  }
}
