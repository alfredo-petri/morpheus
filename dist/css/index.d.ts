import type { DesignResolution } from "../core/types.ts";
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
/**
 * Variable maps for each theme and motion preference (D05). The host applies one map to the
 * container of a surface and removes the previous one; nothing global is emitted.
 */
export declare function toCssVariables(resolution: DesignResolution): CssVariableSets;
/** Replace the variables of one surface: set `next` and remove names only `previous` had. */
export declare function applyCssVariables(target: StyleTarget, next: CssVariables, previous?: CssVariables): void;
