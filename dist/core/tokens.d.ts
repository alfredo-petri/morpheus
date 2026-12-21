import type { ContrastCheck, DesignTokens, FontPair, Identity } from "./types.ts";
export declare function deriveTokens(identity: Identity, fonts: FontPair): DesignTokens;
/** Measure every required pair on the emitted 8-bit colors of both themes. */
export declare function checkContrast(tokens: DesignTokens): {
    checks: ContrastCheck[];
    failures: ContrastCheck[];
};
