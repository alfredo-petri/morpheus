import type { DesignResolution } from "../core/types.ts"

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

export function toCssVariables(_resolution: DesignResolution): CssVariableSets {
  throw new Error("toCssVariables is not implemented")
}

export function applyCssVariables(_target: StyleTarget, _next: CssVariables, _previous?: CssVariables): void {
  throw new Error("applyCssVariables is not implemented")
}
