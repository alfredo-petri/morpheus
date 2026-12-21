import type { DesignError, DesignManifest, MigrationError } from "./types.ts";
/** Negative, zero or positive as `a` is older than, equal to or newer than `b`. Both are exact versions. */
export declare function compareVersions(a: string, b: string): number;
/**
 * Versions of stored data against this library and manifest: older ones need a migration, newer
 * ones are unsupported. Missing or malformed versions are left to schema validation.
 */
export declare function checkStoredVersions(config: unknown, manifest: DesignManifest): (DesignError | MigrationError)[];
/** Versions of two stored configurations against each other, before they can be compared. */
export declare function checkComparableVersions(before: unknown, after: unknown): (DesignError | MigrationError)[];
