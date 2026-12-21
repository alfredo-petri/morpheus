import type { DiffOptions, DiffResult } from "./types.ts";
/**
 * Structural differences from `before` to `after`, two stored configurations of the same context,
 * schema and pattern versions. Pure; the result is frozen and sorted by path. With `options.manifest`
 * and an active Hybrid, changes to the profiles of the sources used by its sections are effective.
 */
export declare function diffDesign(before: unknown, after: unknown, options?: DiffOptions): DiffResult;
