import type { DesignManifest } from "./types.ts";
/**
 * The same frozen reference manifest with its literal type, for `defineVariantClasses`:
 * `patterns`, section types and variants stay literal at compile time.
 */
export declare const referenceManifestLiteral: {
    readonly patterns: readonly [{
        readonly kind: "concrete";
        readonly id: "editorial";
        readonly version: "1.0.0";
        readonly controls: {
            readonly readingWidth: {
                readonly kind: "range";
                readonly min: 56;
                readonly max: 80;
                readonly step: 1;
                readonly unit: "ch";
                readonly default: 68;
            };
            readonly motion: {
                readonly kind: "choice";
                readonly values: readonly ["subtle", "none"];
                readonly default: "subtle";
            };
        };
        readonly constraints: readonly [];
        readonly sections: {
            readonly hero: {
                readonly variants: readonly ["typographic"];
                readonly default: "typographic";
            };
            readonly articles: {
                readonly variants: readonly ["list"];
                readonly default: "list";
            };
            readonly projects: {
                readonly variants: readonly ["list"];
                readonly default: "list";
            };
        };
        readonly identity: {
            readonly radius: {
                readonly max: 16;
            };
        };
    }, {
        readonly kind: "concrete";
        readonly id: "product";
        readonly version: "1.0.0";
        readonly controls: {
            readonly density: {
                readonly kind: "choice";
                readonly values: readonly ["comfortable", "compact"];
                readonly default: "comfortable";
            };
            readonly previewEffects: {
                readonly kind: "choice";
                readonly values: readonly ["on", "off"];
                readonly default: "on";
            };
        };
        readonly constraints: readonly [{
            readonly control: "density";
            readonly equals: "compact";
            readonly target: "previewEffects";
            readonly allowed: readonly ["off"];
        }];
        readonly sections: {
            readonly hero: {
                readonly variants: readonly ["showcase", "text"];
                readonly default: "showcase";
            };
            readonly articles: {
                readonly variants: readonly ["cards", "list"];
                readonly default: "cards";
            };
            readonly projects: {
                readonly variants: readonly ["grid", "bento"];
                readonly default: "grid";
            };
        };
    }, {
        readonly kind: "hybrid";
        readonly id: "hybrid";
        readonly version: "1.0.0";
        readonly sources: readonly ["editorial", "product"];
        readonly controls: {
            readonly readingWidth: {
                readonly kind: "range";
                readonly min: 56;
                readonly max: 80;
                readonly step: 1;
                readonly unit: "ch";
                readonly default: 68;
            };
        };
        readonly constraints: readonly [];
        readonly sections: {
            readonly hero: {
                readonly default: {
                    readonly pattern: "product";
                    readonly variant: "showcase";
                };
            };
            readonly articles: {
                readonly default: {
                    readonly pattern: "editorial";
                    readonly variant: "list";
                };
            };
            readonly projects: {
                readonly default: {
                    readonly pattern: "product";
                    readonly variant: "grid";
                };
            };
        };
    }];
};
/** Reference definitions of the three Morpheus patterns. Register them explicitly in `resolveDesign`. */
export declare const referenceManifest: DesignManifest;
