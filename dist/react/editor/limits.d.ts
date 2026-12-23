import type { DesignManifest } from "../../core/types.ts";
export interface RangeLimit {
    readonly min: number;
    readonly max: number;
    readonly step: number;
}
export interface IdentityLimits {
    readonly brand: {
        readonly l: RangeLimit;
        readonly c: RangeLimit;
        readonly h: RangeLimit;
    };
    readonly space: RangeLimit;
    readonly radius: RangeLimit;
    readonly motion: RangeLimit;
}
/** Bounds derived from the core identity schema and the active pattern (identity radius max). */
export declare function identityLimits(manifest: DesignManifest | undefined, activePattern: string): IdentityLimits;
