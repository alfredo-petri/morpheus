import { z } from "zod"
import { controlProperty, isMorpheusProperty } from "../core/own.ts"
import { checkContrast } from "../core/tokens.ts"
import type { DesignResolution, DesignTokens } from "../core/types.ts"
export { surfaceAttributes, toCssText } from "./text.ts"
export type { CssTextScope, DarkScope, ReducedMotionScope } from "./text.ts"

export type CssVariables = Readonly<Record<`--morpheus-${string}`, string>>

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
      z.object({ kind: z.literal("range"), value: z.number().finite(), unit: z.enum(["ch", "px"]) }),
    ]),
  ),
})

const GENERIC = new Set([
  "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "math", "emoji", "fangsong",
  "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded",
])

const fontList = (families: readonly string[]) =>
  families.map(name => (GENERIC.has(name) ? name : `"${name}"`)).join(", ")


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
    "--morpheus-font-heading": fontList(tokens.font.heading.$value),
    "--morpheus-font-body": fontList(tokens.font.body.$value),
    "--morpheus-radius": `${tokens.radius.$value.value}px`,
  }
  for (const [step, token] of Object.entries(tokens.space)) shared[`--morpheus-space-${step}`] = `${token.$value.value}px`
  for (const [id, control] of Object.entries(resolution.controls)) {
    if (control.kind !== "range") continue
    const name = controlProperty(id)
    if (!name || Object.hasOwn(shared, name)) throw new TypeError("Control IDs must map to distinct CSS names")
    shared[name] = `${control.value}${control.unit}`
  }

  const theme = (name: keyof DesignTokens["color"]) => {
    const colors = tokens.color[name]
    const base = {
      "--morpheus-color-background": colors.background.$value.hex,
      "--morpheus-color-text": colors.text.$value.hex,
      "--morpheus-color-brand": colors.brand.$value.hex,
      "--morpheus-color-on-brand": colors.onBrand.$value.hex,
      "--morpheus-color-focus": colors.focus.$value.hex,
      ...shared,
    }
    return {
      full: Object.freeze({ ...base, "--morpheus-duration": `${tokens.duration.$value.value}ms` }),
      reduced: Object.freeze({ ...base, "--morpheus-duration": "0ms" }),
    }
  }
  return Object.freeze({ light: Object.freeze(theme("light")), dark: Object.freeze(theme("dark")) })
}

/** Replace the variables of one surface: set `next` and remove names only `previous` had. */
export function applyCssVariables(target: StyleTarget, next: CssVariables, previous: CssVariables = {}): void {
  for (const name of Object.keys(previous)) if (!Object.hasOwn(next, name)) target.removeProperty(name)
  for (const [name, value] of Object.entries(next)) {
    if (!isMorpheusProperty(name)) throw new TypeError("Only --morpheus- custom properties can be applied")
    target.setProperty(name, value)
  }
}
