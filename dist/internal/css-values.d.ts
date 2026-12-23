export declare function isValidFontList(value: string): boolean;
/** Validate one `--morpheus-*` value against the family the emitter uses for that key. */
export declare function isValidCssVariable(name: string, value: unknown): boolean;
/** Validate a complete variable map, throwing `TypeError` without echoing values. */
export declare function assertCssVariables(input: unknown): void;
/** Validate the four maps of `CssVariableSets` (light/dark × full/reduced). */
export declare function assertCssVariableSets(input: unknown): void;
