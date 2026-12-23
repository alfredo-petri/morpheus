import type { ConfirmationStore } from "./types.ts";
export type SecretCheck = {
    readonly ok: true;
    readonly bytes: Uint8Array;
    readonly format: "hex" | "base64url";
} | {
    readonly ok: false;
};
/** Validate the host HMAC secret: explicit prefix, at least 32 decoded bytes and 16 distinct byte values. */
export declare function validateConfirmationSecret(secret: unknown): SecretCheck;
export declare function randomToken(bytes?: number): string;
/** Stable JSON serialization: object keys sorted recursively; arrays keep order. */
export declare function stableStringify(value: unknown): string;
/** Canonical content hash: sorted object keys, stable JSON, SHA-256 base64url. */
export declare function contentHash(value: unknown): Promise<string>;
export declare function bindingHash(parts: {
    readonly kind: "command" | "leave";
    readonly sessionKey: {
        readonly organization: string;
        readonly surface: string;
        readonly actor: string;
        readonly sessionId: string;
    };
    readonly command?: string;
    readonly input?: unknown;
    readonly state: {
        readonly draftVersion: number | null;
        readonly head: number | null;
        readonly config: unknown;
        readonly manifest?: string;
        readonly summary?: string;
        readonly presented?: string;
    };
    readonly localRevision: number;
    readonly intent?: string;
}): Promise<string>;
export interface TokenRecord {
    readonly token: string;
    readonly jti: string;
    readonly bindingHash: string;
    readonly expiresAt: number;
    readonly consumed: boolean;
    readonly expiresAtLabel: string;
}
export type TokenFailure = "expired" | "stale" | "reused";
export type ChallengeMode = {
    readonly mode: "session";
} | {
    readonly mode: "hmac";
    readonly secret: Uint8Array;
    readonly store: ConfirmationStore;
};
export interface TokenAuthority {
    create(mode: ChallengeMode, binding: string, ttlMs: number, now: number): Promise<{
        readonly token: string;
        readonly expiresAt: number;
    }>;
    consume(mode: ChallengeMode, token: string, binding: string, now: number): Promise<{
        readonly ok: true;
    } | {
        readonly ok: false;
        readonly failure: TokenFailure;
    }>;
}
export declare function createTokenAuthority(): TokenAuthority;
