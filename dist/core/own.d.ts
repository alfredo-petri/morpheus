/**
 * Read a record entry by an ID from the configuration or the host. IDs such as `constructor`
 * pass the ID pattern, so only own properties count; inherited ones read as absent.
 */
export declare function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined;
/** CSS custom property of a range control, or undefined if the ID cannot form a valid name. */
export declare function controlProperty(id: string): `--morphic-control-${string}` | undefined;
export declare function isMorphicProperty(name: string): boolean;
