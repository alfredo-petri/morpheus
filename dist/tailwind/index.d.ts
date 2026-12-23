import type { DesignManifest, ResolvedSection } from "../core/types.ts";
type ConcretePatterns<M extends DesignManifest> = Extract<M["patterns"][number], {
    readonly kind: "concrete";
}>;
type SectionTypesOfPattern<P> = P extends {
    readonly sections: infer S;
} ? S extends Readonly<Record<string, unknown>> ? Extract<keyof S, string> : never : never;
type SectionTypesOf<M extends DesignManifest> = ConcretePatterns<M> extends infer P ? P extends unknown ? SectionTypesOfPattern<P> : never : never;
type VariantsOfPatternAt<P, T extends string> = P extends {
    readonly sections: infer S;
} ? S extends Readonly<Record<string, unknown>> ? T extends keyof S ? S[T] extends {
    readonly variants: infer V;
} ? V extends readonly string[] ? V[number] : never : never : never : never : never;
type VariantsOf<M extends DesignManifest, T extends string> = ConcretePatterns<M> extends infer P ? P extends unknown ? VariantsOfPatternAt<P, T> : never : never;
/** Exact variant map derived from a literal manifest: every type and every variant is required. */
export type VariantClassMap<M extends DesignManifest> = {
    readonly [T in SectionTypesOf<M>]: {
        readonly [V in VariantsOf<M, T>]: string;
    };
};
/** Validated static classes, keyed by section type then variant; immutable after definition. */
export type VariantClasses = Readonly<Record<string, Readonly<Record<string, string>>>>;
type RequiresLiteralManifest<M extends DesignManifest> = string extends SectionTypesOf<M> ? {
    readonly "manifest must be written as const satisfies DesignManifest": never;
} : unknown;
/**
 * Validate a host variant class map against a literal manifest (`as const satisfies
 * DesignManifest`). The classes stay in host source where the Tailwind scanner reads them.
 */
export declare function defineVariantClasses<const M extends DesignManifest>(manifest: M & RequiresLiteralManifest<M>, classes: VariantClassMap<M>): VariantClasses;
/** Resolve one resolved section to its static host classes. */
export declare function variantClass(classes: VariantClasses, section: ResolvedSection): string;
export {};
