import type { CssVariableSets } from "../internal/css-variables.ts";
export interface DarkScope {
    readonly selector?: string;
    readonly media?: {
        readonly prefersColorScheme: "dark";
    };
}
export interface ReducedMotionScope {
    /** Structured media floor; omitted or `true` means the mandatory reduce media query. */
    readonly media?: true | {
        readonly prefersReducedMotion: "reduce";
    };
    /** Optional simple relative selector; always composed inside `scope.surface`. */
    readonly selector?: string;
}
export interface CssTextScope {
    /** Host container selector of one organization and surface; never `html` or `body`. */
    readonly surface: string;
    /** Class/attribute relative selector with one `&`, or structured selector and/or media. */
    readonly dark: string | DarkScope;
    readonly reducedMotion?: ReducedMotionScope;
}
/**
 * Generate host-scoped CSS from the four variable maps. Every rule lives under `scope.surface`;
 * nothing is emitted for `:root`. The structured media dark mode and the `prefers-reduced-motion`
 * floor are always explicit, and invalid selectors or values throw `TypeError` before any CSS.
 */
export declare function toCssText(sets: CssVariableSets, scope: CssTextScope): string;
