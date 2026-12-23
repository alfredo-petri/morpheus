import type { DesignResolution } from "../core/types.ts";
/**
 * Surface attributes derived from a resolution: active pattern and one
 * `data-morpheus-control-<kebab>` per choice control, never identity. Refuses kebab collisions
 * and IDs that cannot form a distinct attribute name before emitting anything.
 */
export declare function surfaceAttributes(resolution: DesignResolution): Readonly<Record<`data-morpheus-${string}`, string>>;
