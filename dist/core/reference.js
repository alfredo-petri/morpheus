import { deepFreeze } from "./own.js";
/** Reference definitions of the three Morpheus patterns. Register them explicitly in `resolveDesign`. */
const literal = {
    patterns: [
        {
            kind: "concrete",
            id: "editorial",
            version: "1.0.0",
            controls: {
                readingWidth: { kind: "range", min: 56, max: 80, step: 1, unit: "ch", default: 68 },
                motion: { kind: "choice", values: ["subtle", "none"], default: "subtle" },
            },
            constraints: [],
            sections: {
                hero: { variants: ["typographic"], default: "typographic" },
                articles: { variants: ["list"], default: "list" },
                projects: { variants: ["list"], default: "list" },
            },
            identity: { radius: { max: 16 } },
        },
        {
            kind: "concrete",
            id: "product",
            version: "1.0.0",
            controls: {
                density: { kind: "choice", values: ["comfortable", "compact"], default: "comfortable" },
                previewEffects: { kind: "choice", values: ["on", "off"], default: "on" },
            },
            constraints: [{ control: "density", equals: "compact", target: "previewEffects", allowed: ["off"] }],
            sections: {
                hero: { variants: ["showcase", "text"], default: "showcase" },
                articles: { variants: ["cards", "list"], default: "cards" },
                projects: { variants: ["grid", "bento"], default: "grid" },
            },
        },
        {
            kind: "hybrid",
            id: "hybrid",
            version: "1.0.0",
            sources: ["editorial", "product"],
            controls: {
                readingWidth: { kind: "range", min: 56, max: 80, step: 1, unit: "ch", default: 68 },
            },
            constraints: [],
            sections: {
                hero: { default: { pattern: "product", variant: "showcase" } },
                articles: { default: { pattern: "editorial", variant: "list" } },
                projects: { default: { pattern: "product", variant: "grid" } },
            },
        },
    ],
};
/**
 * The same frozen reference manifest with its literal type, for `defineVariantClasses`:
 * `patterns`, section types and variants stay literal at compile time.
 */
export const referenceManifestLiteral = deepFreeze(literal);
/** Reference definitions of the three Morpheus patterns, wide `DesignManifest` type. */
export const referenceManifest = referenceManifestLiteral;
