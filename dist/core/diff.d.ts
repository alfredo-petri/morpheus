import type { DiffResult } from "./types.ts";
/**
 * Structural differences from `before` to `after`, two stored configurations of the same context,
 * schema and pattern versions. Pure; the result is frozen and sorted by path.
 */
export declare function diffDesign(before: unknown, after: unknown): DiffResult;
