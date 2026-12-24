/** Opaque correlation of one iframe load or submission: 16 to 32 random bytes, base64url without padding. */
export declare const NONCE: RegExp;
/** Public slot where the server bootstrap leaves the correlation and status for `connectPreview`. */
export declare const BOOTSTRAP_SLOT = "morpheus.preview.bootstrap";
/** Name of the only query parameter of a preview GET. */
export declare const LOAD_PARAMETER = "morpheus_load";
export declare const isNonce: (value: unknown) => value is string;
/** An absolute HTTPS origin written exactly as the browser sends it. */
export declare function isHttpsOrigin(value: unknown): value is string;
/** A route path starts with one `/` and has no `//`, `@`, `\`, control, query or fragment. */
export declare function isPreviewPath(path: unknown, previewOrigin: string): path is string;
/** URL of a preview path, or undefined when it would leave the preview origin. */
export declare function previewUrl(path: string, previewOrigin: string): URL | undefined;
