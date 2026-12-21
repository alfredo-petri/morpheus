import type { OklchColor } from "./types.ts";
export type Rgb = readonly [number, number, number];
/** Reduce chroma until the color fits sRGB, keeping lightness and hue. */
export declare function toGamut(color: OklchColor): OklchColor;
/** Gamut-map, convert and quantize once to the 8-bit sRGB color that is rendered. */
export declare function toSrgbHex(color: OklchColor): string;
/** WCAG 2.2 contrast ratio of two opaque `#rrggbb` colors, unrounded. */
export declare function contrastRatio(a: string, b: string): number;
/** Compares the exact ratio: no rounding can turn a failure into a pass. */
export declare function meetsContrast(ratio: number, minimum: number): boolean;
