import type { DesignResolution } from "../core/types.ts";
import type { CssVariableSets, CssVariables, StyleTarget } from "../internal/css-variables.ts";
export type { CssVariableSets, CssVariables, StyleTarget } from "../internal/css-variables.ts";
/** Replace the variables of one surface after validating that every name is `--morpheus-*`. */
export declare function applyCssVariables(target: StyleTarget, next: CssVariables, previous?: CssVariables): void;
export { surfaceAttributes } from "../internal/css-attributes.ts";
export { toCssText } from "./text.ts";
export type { CssTextScope, DarkScope, ReducedMotionScope } from "./text.ts";
/**
 * Variable maps for each theme and motion preference (D05). The host applies one map to the
 * container of a surface and removes the previous one; nothing global is emitted.
 */
export declare function toCssVariables(resolution: DesignResolution): CssVariableSets;
