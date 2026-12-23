import type { ConfirmationStore } from "./types.ts";
export type SecretCheck = {
    readonly ok: true;
    readonly bytes: Uint8Array;
} | {
    readonly ok: false;
};
/** Validate the host HMAC secret: explicit prefix, at least 32 decoded bytes and 16 distinct byte values. */
export declare function validateConfirmationSecret(secret: unknown): SecretCheck;
/** Everything a confirmation is bound to; the proof only holds while all of it is the same. */
export interface TokenBinding {
    readonly kind: "command" | "leave";
    readonly session: {
        readonly organization: string;
        readonly surface: string;
        readonly actor: string;
        readonly sessionId: string;
    };
    readonly manifest: unknown;
    readonly localRevision: number;
    /** What the actor asked for and was shown. */
    readonly presented: unknown;
}
/** SHA-256 of the canonical JSON (sorted keys) of a binding. */
export declare function bindingHash(binding: TokenBinding): Promise<string>;
export type TokenFailure = "expired" | "stale" | "reused";
export type ChallengeMode = {
    readonly mode: "session";
} | {
    readonly mode: "hmac";
    readonly secret: Uint8Array;
    readonly store: ConfirmationStore;
};
/** A token that belongs to this session and state; redeeming it is the single, atomic use. */
export type TokenCheck = {
    readonly ok: true;
    readonly redeem: (now: number) => Promise<TokenFailure | null>;
} | {
    readonly ok: false;
    readonly failure: TokenFailure;
};
export interface TokenAuthority {
    issue(binding: string, ttlMs: number, now: number): Promise<string>;
    /** Verifies the token without spending it, so the caller can still stop before the proof is consumed. */
    check(token: string, binding: string, now: number): Promise<TokenCheck>;
}
export declare function createTokenAuthority(mode: ChallengeMode): TokenAuthority;
