import type { HTMLAttributes, ReactNode } from "react";
import type { DesignResolution, ResolvedSection } from "../core/types.ts";
export type MorpheusTheme = "light" | "dark" | "system" | "inherit";
export type MorpheusMotion = "full" | "reduced" | "system";
export interface MorpheusSurfaceProps extends HTMLAttributes<HTMLElement> {
    readonly resolution: DesignResolution;
    /** Requested theme; `system` follows prefers-color-scheme and `inherit` reads a `.dark` ancestor. */
    readonly theme?: MorpheusTheme;
    /** Requested motion; full duration is applied after mount only when prefers-reduced-motion allows. */
    readonly motion?: MorpheusMotion;
    readonly as?: string;
}
export interface MorpheusContextValue {
    readonly resolution: DesignResolution;
    readonly theme: MorpheusTheme;
    readonly motion: MorpheusMotion;
}
/**
 * Public surface runtime: applies the theme/motion variable map and the surface attributes to
 * one host element, removes stale ones on each change and unmounts clean, and exposes the
 * resolution to descendants. It never writes classes, storage or global document state.
 */
export declare function MorpheusSurface({ resolution, theme, motion, as, children, ...rest }: MorpheusSurfaceProps): ReactNode;
/** Resolution and requested theme/motion of the enclosing surface. */
export declare function useMorpheus(): MorpheusContextValue;
/** Section entry of the enclosing resolution; fails loudly for an unknown section ID. */
export declare function useSectionVariant(sectionId: string): ResolvedSection;
