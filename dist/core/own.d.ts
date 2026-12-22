/**
 * Read a record entry by an ID from the configuration or the host. IDs such as `constructor`
 * pass the ID pattern, so only own properties count; inherited ones read as absent.
 */
export declare function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined;
/** CSS custom property of a range control, or undefined if the ID cannot form a valid name. */
export declare function controlProperty(id: string): `--morpheus-control-${string}` | undefined;
export declare function isMorpheusProperty(name: string): boolean;
/** Freeze a value and everything it contains. */
export declare function deepFreeze<T>(value: T): T;
export declare function isRecord(value: unknown): value is Record<string, unknown>;
/** Structural equality of JSON data: object key order is ignored, array order is not, holes never match. */
export declare function sameData(a: unknown, b: unknown): boolean;
