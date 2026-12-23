import type { DesignResolution, DesignTokens } from "../core/types.ts";
export type CssVariables = Readonly<Record<`--morpheus-${string}`, string>>;
export interface CssVariableSets {
    readonly light: {
        readonly full: CssVariables;
        readonly reduced: CssVariables;
    };
    readonly dark: {
        readonly full: CssVariables;
        readonly reduced: CssVariables;
    };
}
/** Structural subset of `CSSStyleDeclaration`; no DOM dependency. */
export interface StyleTarget {
    setProperty(name: string, value: string): void;
    removeProperty(name: string): unknown;
}
/** Variables for one theme and motion preference (browser runtime, no Zod or contrast work). */
export declare function cssVariablesFor(resolution: DesignResolution, theme: keyof DesignTokens["color"], motion: "full" | "reduced" | null): CssVariables;
/**
 * Build the four variable maps from an already validated resolution. Shared by `./css` (which
 * adds Zod and contrast validation) and the browser runtime (`./react`, no Zod).
 */
export declare function buildCssVariables(resolution: DesignResolution): CssVariableSets;
/** Replace the variables of one surface: set `next` and remove names only `previous` had. */
export declare function applyCssVariables(target: StyleTarget, next: CssVariables, previous?: CssVariables): void;
