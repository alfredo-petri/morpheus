import type { DesignRepository } from "../publication/types.ts";
/**
 * Minimal SQL access the host implements with its own driver. `query` runs one parameterized
 * statement (`$1`, `$2`, …) and returns rows with `jsonb` as parsed JSON; `transaction` runs `run`
 * on one connection between `BEGIN` and `COMMIT`, rolling back if it throws.
 */
export interface SqlClient {
    query(text: string, values?: readonly unknown[]): Promise<{
        readonly rows: readonly Record<string, unknown>[];
    }>;
    transaction<T>(run: (client: SqlClient) => Promise<T>): Promise<T>;
}
export interface PostgresRepositoryOptions {
    /** Schema holding the tables created by `postgresSchemaSql`. Default `morpheus`. */
    readonly schema?: string;
}
/**
 * Idempotent DDL of schema version 1 for the reference adapter. Apply it with your migration tool
 * before creating the repository; it creates no roles and grants nothing.
 */
export declare function postgresSchemaSql(schema?: string): string;
/**
 * Reference repository over PostgreSQL. Draft writes are single conditional statements; a
 * publication locks the draft row of its organization and surface, so concurrent writers of one
 * context are serialized and the others receive a conflict.
 */
export declare function createPostgresDesignRepository(client: SqlClient, options?: PostgresRepositoryOptions): DesignRepository;
