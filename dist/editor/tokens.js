const encoder = new TextEncoder();
const decoder = new TextDecoder();
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const HEX = /^[0-9a-fA-F]+$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
function encodeBase64Url(bytes) {
    let out = "";
    for (let index = 0; index < bytes.length; index += 3) {
        const a = bytes[index];
        const b = bytes[index + 1];
        const c = bytes[index + 2];
        out += ALPHABET[a >> 2];
        out += ALPHABET[((a & 3) << 4) | (b === undefined ? 0 : b >> 4)];
        if (b !== undefined)
            out += ALPHABET[((b & 15) << 2) | (c === undefined ? 0 : c >> 6)];
        if (c !== undefined)
            out += ALPHABET[c & 63];
    }
    return out;
}
function decodeBase64Url(value) {
    if (!BASE64URL.test(value))
        return null;
    const remainder = value.length % 4;
    if (remainder === 1)
        return null;
    const bytes = [];
    let buffer = 0;
    let bits = 0;
    for (const char of value) {
        const index = ALPHABET.indexOf(char);
        if (index < 0)
            return null;
        buffer = (buffer << 6) | index;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            bytes.push((buffer >> bits) & 0xff);
        }
    }
    if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0)
        return null;
    return Uint8Array.from(bytes);
}
/** Validate the host HMAC secret: explicit prefix, at least 32 decoded bytes and 16 distinct byte values. */
export function validateConfirmationSecret(secret) {
    if (typeof secret !== "string")
        return { ok: false };
    let bytes = null;
    let format;
    if (secret.startsWith("hex:")) {
        const value = secret.slice(4);
        if (value.length < 64 || value.length % 2 !== 0 || !HEX.test(value))
            return { ok: false };
        bytes = new Uint8Array(value.length / 2);
        for (let index = 0; index < value.length; index += 2) {
            bytes[index / 2] = Number.parseInt(value.slice(index, index + 2), 16);
        }
        format = "hex";
    }
    else if (secret.startsWith("base64url:")) {
        const value = secret.slice(10);
        if (value.length < 43 || !BASE64URL.test(value))
            return { ok: false };
        bytes = decodeBase64Url(value);
        if (!bytes)
            return { ok: false };
        // Reject non-canonical encodings so invalid base64url strings are not accepted.
        if (encodeBase64Url(bytes) !== value.replace(/=+$/, ""))
            return { ok: false };
        format = "base64url";
    }
    else {
        return { ok: false };
    }
    if (bytes.length < 32)
        return { ok: false };
    if (new Set(bytes).size < 16)
        return { ok: false };
    return { ok: true, bytes, format };
}
export function randomToken(bytes = 24) {
    const buffer = new Uint8Array(bytes);
    globalThis.crypto.getRandomValues(buffer);
    return encodeBase64Url(buffer);
}
/** Stable JSON serialization: object keys sorted recursively; arrays keep order. */
export function stableStringify(value) {
    if (value === null)
        return "null";
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
        return JSON.stringify(value);
    if (Array.isArray(value))
        return `[${value.map(item => stableStringify(item)).join(",")}]`;
    if (typeof value === "object") {
        const record = value;
        const keys = Object.keys(record).sort();
        return `{${keys.map(key => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
    }
    return "null";
}
async function sha256(value) {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(value));
    return encodeBase64Url(new Uint8Array(digest));
}
/** Canonical content hash: sorted object keys, stable JSON, SHA-256 base64url. */
export async function contentHash(value) {
    return sha256(stableStringify(value));
}
export async function bindingHash(parts) {
    return sha256(stableStringify(parts));
}
function hmacKey(secret) {
    return globalThis.crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function sign(secret, payload) {
    const key = await hmacKey(secret);
    const signature = await globalThis.crypto.subtle.sign("HMAC", key, encoder.encode(payload));
    return encodeBase64Url(new Uint8Array(signature));
}
async function verifySignature(secret, payload, signature) {
    try {
        const key = await hmacKey(secret);
        return await globalThis.crypto.subtle.verify("HMAC", key, signature, encoder.encode(payload));
    }
    catch {
        return false;
    }
}
function createSessionToken(jti, expiresAt) {
    const payload = { v: 1, jti, e: expiresAt, n: randomToken(12) };
    return `s1.${encodeBase64Url(encoder.encode(JSON.stringify(payload)))}`;
}
function decodeSessionToken(token) {
    const parts = token.split(".");
    if (parts.length !== 2 || parts[0] !== "s1")
        return null;
    const bytes = decodeBase64Url(parts[1]);
    if (!bytes)
        return null;
    try {
        const parsed = JSON.parse(decoder.decode(bytes));
        if (parsed.v !== 1 || typeof parsed.jti !== "string" || typeof parsed.e !== "number" || typeof parsed.n !== "string")
            return null;
        return parsed;
    }
    catch {
        return null;
    }
}
async function createSignedToken(secret, jti, binding, expiresAt) {
    const payload = { v: 1, jti, b: binding, e: expiresAt };
    const encoded = encodeBase64Url(encoder.encode(JSON.stringify(payload)));
    return `v1.${encoded}.${await sign(secret, encoded)}`;
}
function decodeSignedPayload(token) {
    const parts = token.split(".");
    if (parts.length !== 3 || parts[0] !== "v1")
        return null;
    const bytes = decodeBase64Url(parts[1]);
    if (!bytes)
        return null;
    try {
        const parsed = JSON.parse(decoder.decode(bytes));
        if (parsed.v !== 1 || typeof parsed.jti !== "string" || typeof parsed.b !== "string" || typeof parsed.e !== "number")
            return null;
        return parsed;
    }
    catch {
        return null;
    }
}
export function createTokenAuthority() {
    const records = new Map();
    const prune = (now) => {
        for (const [token, record] of records) {
            if (now >= record.expiresAt)
                records.delete(token);
        }
    };
    return {
        async create(mode, binding, ttlMs, now) {
            prune(now);
            const jti = randomToken(18);
            const expiresAt = now + ttlMs;
            if (mode.mode === "session") {
                const token = createSessionToken(jti, expiresAt);
                records.set(token, { jti, binding, expiresAt, consumed: false });
                return { token, expiresAt };
            }
            return { token: await createSignedToken(mode.secret, jti, binding, expiresAt), expiresAt };
        },
        async consume(mode, token, binding, now) {
            prune(now);
            if (mode.mode === "session") {
                const payload = decodeSessionToken(token);
                if (!payload)
                    return { ok: false, failure: "stale" };
                if (now >= payload.e)
                    return { ok: false, failure: "expired" };
                const record = records.get(token);
                if (!record)
                    return { ok: false, failure: "stale" };
                if (record.binding !== binding)
                    return { ok: false, failure: "stale" };
                if (record.consumed)
                    return { ok: false, failure: "reused" };
                records.set(token, { ...record, consumed: true });
                return { ok: true };
            }
            const parts = token.split(".");
            if (parts.length !== 3 || parts[0] !== "v1")
                return { ok: false, failure: "stale" };
            const payload = decodeSignedPayload(token);
            if (!payload)
                return { ok: false, failure: "stale" };
            const signature = decodeBase64Url(parts[2]);
            if (!signature || encodeBase64Url(signature) !== parts[2])
                return { ok: false, failure: "stale" };
            if (!await verifySignature(mode.secret, parts[1], signature))
                return { ok: false, failure: "stale" };
            if (payload.b !== binding)
                return { ok: false, failure: "stale" };
            const consumed = await mode.store.consume(payload.jti, { expiresAt: new Date(payload.e), now: new Date(now) });
            if (!consumed) {
                if (now >= payload.e)
                    return { ok: false, failure: "expired" };
                return { ok: false, failure: "reused" };
            }
            if (now >= payload.e)
                return { ok: false, failure: "expired" };
            return { ok: true };
        },
    };
}
