import { z } from "zod"
import { controlProperty, isMorpheusProperty } from "../core/own.ts"
import { checkContrast } from "../core/tokens.ts"
import type { DesignResolution } from "../core/types.ts"
import { applyCssVariables as applyVariables, buildCssVariables } from "../internal/css-variables.ts"
import type { CssVariableSets, CssVariables, StyleTarget } from "../internal/css-variables.ts"

export type { CssVariableSets, CssVariables, StyleTarget } from "../internal/css-variables.ts"
/** Replace the variables of one surface after validating that every name is `--morpheus-*`. */
export function applyCssVariables(target: StyleTarget, next: CssVariables, previous: CssVariables = {}): void {
  for (const name of Object.keys(next)) {
    if (!isMorpheusProperty(name)) throw new TypeError("Only --morpheus- custom properties can be applied")
  }
  applyVariables(target, next, previous)
}
export { surfaceAttributes } from "../internal/css-attributes.ts"
export { toCssText } from "./text.ts"
export type { CssTextScope, DarkScope, ReducedMotionScope } from "./text.ts"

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

/**
 * Variable maps for each theme and motion preference (D05). The host applies one map to the
 * container of a surface and removes the previous one; nothing global is emitted.
 */
export function toCssVariables(resolution: DesignResolution): CssVariableSets {
  const parsed = resolutionSchema.safeParse(resolution)
  if (!parsed.success) throw new TypeError("toCssVariables accepts only a successful resolveDesign value")
  if (checkContrast(resolution.tokens).failures.length > 0) throw new TypeError("toCssVariables refused a resolution that fails the contrast checks")
  const names = new Set<string>()
  for (const [id, control] of Object.entries(resolution.controls)) {
    if (control.kind !== "range") continue
    const name = controlProperty(id)
    if (!name || names.has(name)) throw new TypeError("Control IDs must map to distinct CSS names")
    names.add(name)
  }
  return buildCssVariables(resolution)
}
