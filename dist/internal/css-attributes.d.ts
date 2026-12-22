import type { DesignResolution } from "../core/types.ts";
/**
 * Surface DOM attributes derived from a resolution: the active pattern and one
 * `data-morpheus-control-<kebab>` per choice control. Never identity. Kebab collisions or IDs
 * that cannot form a distinct attribute name throw `TypeError` before any attribute is emitted.
 */
export declare function surfaceAttributes(resolution: DesignResolution): Readonly<Record<`data-morpheus-${string}`, string>>;
