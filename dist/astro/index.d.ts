import { toCssVariables } from "../css/index.ts";
import type { CssTextScope } from "../css/index.ts";
type DesignResolution = Parameters<typeof toCssVariables>[0];
export type MorpheusTheme = "light" | "dark" | "system" | "inherit";
export type MorpheusMotion = "full" | "reduced" | "system";
export interface SurfacePropsOptions {
    /** Concrete themes are emitted inline; `system` and `inherit` leave colors to the stylesheet. */
    readonly theme?: MorpheusTheme;
    /** `full` and `system` omit the duration inline so the stylesheet media floor always wins. */
    readonly motion?: MorpheusMotion;
}
export type SurfacePropsResult = {
    readonly style: string;
} & Readonly<Record<`data-morpheus-${string}`, string>>;
/**
 * Frontmatter helper for Astro pages: returns the `style` string and `data-morpheus-*` attributes
 * of one surface. `surfaceStyleSheet` supplies the same resolution's scoped stylesheet; together
 * they avoid a theme or motion flash on the first paint. Never writes a full duration inline.
 */
export declare function surfaceProps(resolution: DesignResolution, options?: SurfacePropsOptions): SurfacePropsResult;
/** Frontmatter helper returning the host-scoped stylesheet for one resolution and scope. */
export declare function surfaceStyleSheet(resolution: DesignResolution, scope: CssTextScope): string;
export {};
