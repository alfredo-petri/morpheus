import type { DesignInput, DesignResult } from "./types.ts";
/** Pure projection of a validated configuration. Never mutates the input. */
export declare function resolveDesign(input: DesignInput): DesignResult;
