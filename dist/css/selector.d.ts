/** A surface selector: a complex selector without `&` or a top-level comma. */
export declare function parseSurfaceSelector(selector: unknown): string;
/** A dark relative selector containing `&` exactly once. */
export declare function parseDarkSelector(selector: unknown): string;
/** A simple relative selector for explicit reduced motion: no type, `&` or combinators. */
export declare function parseSimpleSelector(selector: unknown): string;
export declare function replaceAmpersand(selector: string, root: string): string;
