import type { DesignManifest, MigrationLoss, MigrationPlan, MigrationPlanResult, MigrationRegistry, MigrationResult } from "./types.ts";
/**
 * Plans the migration of a stored configuration to the versions registered in `manifest`. Pure:
 * the plan holds a copy of the original, the migrated configuration and every loss to confirm.
 */
export declare function planMigration(input: {
    readonly config: unknown;
    readonly manifest: DesignManifest;
    readonly migrations: MigrationRegistry;
}): MigrationPlanResult;
/** Returns the migrated configuration; a plan with losses needs their exact list as confirmation. */
export declare function applyMigration(plan: MigrationPlan, confirmation?: {
    readonly losses: readonly MigrationLoss[];
}): MigrationResult;
