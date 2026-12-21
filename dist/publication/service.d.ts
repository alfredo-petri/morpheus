import type { DesignPublication, PublicationPorts } from "./types.ts";
/**
 * Publication service over the host ports. Every call validates the trusted context and asks the
 * policy before reading data; conflicts are explicit and never resolved silently.
 */
export declare function createDesignPublication(ports: PublicationPorts): DesignPublication;
