import { controlProperty } from "../core/own.ts"
import type { DesignResolution, DesignTokens } from "../core/types.ts"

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

const GENERIC = new Set([
  "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "math", "emoji", "fangsong",
  "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded",
])

const fontList = (families: readonly string[]) =>
  families.map(name => (GENERIC.has(name) ? name : `"${name}"`)).join(", ")

/** Variables for one theme and motion preference (browser runtime, no Zod or contrast work). */
export function cssVariablesFor(
  resolution: DesignResolution,
  theme: keyof DesignTokens["color"],
  motion: "full" | "reduced" | null,
): CssVariables {
  const { tokens } = resolution
  const colors = tokens.color[theme]
  const variables: Record<string, string> = {
    "--morpheus-font-heading": fontList(tokens.font.heading.$value),
    "--morpheus-font-body": fontList(tokens.font.body.$value),
    "--morpheus-radius": `${tokens.radius.$value.value}px`,
    "--morpheus-color-background": colors.background.$value.hex,
    "--morpheus-color-text": colors.text.$value.hex,
    "--morpheus-color-brand": colors.brand.$value.hex,
    "--morpheus-color-on-brand": colors.onBrand.$value.hex,
    "--morpheus-color-focus": colors.focus.$value.hex,
    ...(motion === null ? {} : { "--morpheus-duration": motion === "reduced" ? "0ms" : `${tokens.duration.$value.value}ms` }),
  }
  for (const [step, token] of Object.entries(tokens.space)) variables[`--morpheus-space-${step}`] = `${token.$value.value}px`
  for (const [id, control] of Object.entries(resolution.controls)) {
    if (control.kind !== "range") continue
    const name = controlProperty(id)
    if (!name) throw TypeError()
    variables[name] = `${control.value}${control.unit}`
  }
  return variables
}

/**
 * Build the four variable maps from an already validated resolution. Shared by `./css` (which
 * adds Zod and contrast validation) and the browser runtime (`./react`, no Zod).
 */
export function buildCssVariables(resolution: DesignResolution): CssVariableSets {
  const make = (theme: keyof DesignTokens["color"]) => ({
    full: Object.freeze(cssVariablesFor(resolution, theme, "full")),
    reduced: Object.freeze(cssVariablesFor(resolution, theme, "reduced")),
  })
  return Object.freeze({ light: Object.freeze(make("light")), dark: Object.freeze(make("dark")) })
}

/** Replace the variables of one surface: set `next` and remove names only `previous` had. */
export function applyCssVariables(target: StyleTarget, next: CssVariables, previous: CssVariables = {}): void {
  for (const name of Object.keys(previous)) if (!Object.hasOwn(next, name)) target.removeProperty(name)
  for (const [name, value] of Object.entries(next)) target.setProperty(name, value)
}
