import type { DesignRepository } from "./types.ts";
/**
 * Reference adapter for tests and examples. Each method checks and writes without awaiting, so the
 * compare-and-set is atomic within one JavaScript realm. Not durable.
 */
export declare function createInMemoryDesignRepository(): DesignRepository;
