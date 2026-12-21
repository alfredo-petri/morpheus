import type { DesignRepository } from "./types.ts";
export interface ConformanceReport {
    readonly passed: readonly string[];
    readonly failed: readonly {
        readonly name: string;
        readonly message: string;
    }[];
}
/**
 * Runs the repository contract against fresh instances from `create`, one per case. Use it in your
 * own test runner for a host adapter; it needs no test framework and never throws for a violation.
 */
export declare function runDesignRepositoryConformance(create: () => DesignRepository | Promise<DesignRepository>): Promise<ConformanceReport>;
