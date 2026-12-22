import type { DesignResolution } from "../core/types.ts";
import type { CssVariableSets } from "../internal/css-variables.ts";
export type { CssVariableSets, CssVariables, StyleTarget } from "../internal/css-variables.ts";
export { applyCssVariables } from "../internal/css-variables.ts";
export { surfaceAttributes } from "../internal/css-attributes.ts";
export { toCssText } from "./text.ts";
export type { CssTextScope, DarkScope, ReducedMotionScope } from "./text.ts";
/**
 * Variable maps for each theme and motion preference (D05). The host applies one map to the
 * container of a surface and removes the previous one; nothing global is emitted.
 */
export declare function toCssVariables(resolution: DesignResolution): CssVariableSets;
