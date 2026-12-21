import type { PresetInput, PresetResult } from "./types.ts";
/**
 * Materializes a preset in the profile of its pattern. Identity and the other profiles are kept;
 * the result is validated by `resolveDesign` and returned with its changes. Pure.
 */
export declare function applyPreset(input: PresetInput): PresetResult;
