import { z } from "zod";
import { diffDesign } from "../core/diff.js";
import { deepFreeze, isRecord } from "../core/own.js";
import { resolveDesign } from "../core/resolve.js";
import { configSchema, contextSchema, parse } from "../core/schema.js";
import { checkStoredVersions } from "../core/versions.js";
import { BOOTSTRAP_SLOT, isHttpsOrigin, isNonce, isPreviewPath, LOAD_PARAMETER } from "../internal/preview-paths.js";
import { isPageErrorCode } from "./messages.js";
const MAX_TTL_MS = 30_000;
const LOCALE_SEGMENT = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const CSP_NONCE = /^[A-Za-z0-9+/_-]+={0,2}$/;
const GET_QUERY = new RegExp(`^${LOAD_PARAMETER}=([A-Za-z0-9_-]{22,43})$`);
const target = z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("draft") }), z.strictObject({ kind: z.literal("published") })]);
const theme = z.enum(["light", "dark", "system"]);
const motion = z.enum(["full", "reduced"]);
const routeSchema = z.strictObject({
    path: z.string(),
    method: z.enum(["GET", "POST"]),
    context: contextSchema,
    target,
    needsPublishedBase: z.boolean(),
    compare: z.boolean(),
});
const bodySchema = z.strictObject({
    config: z.unknown().optional(),
    locale: z.string().optional(),
    theme: theme.optional(),
    motion: motion.optional(),
    nonce: z.string().refine(isNonce),
});
const identifier = z.string().min(1);
const sessionSchema = z.object({
    sessionId: identifier,
    actor: identifier,
    context: contextSchema,
    editorOrigin: z.string(),
    locale: identifier,
    availableLocales: z.array(identifier).min(1),
    previewTheme: theme,
    previewMotion: motion,
});
function failure(code, reason) {
    return deepFreeze({ ok: false, error: { code, ...(reason ? { reason } : {}) } });
}
/** Copy of JSON data. Throws for anything JSON cannot carry. */
function copyJson(value) {
    if (value === null || typeof value === "string" || typeof value === "boolean")
        return value;
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    if (Array.isArray(value))
        return Array.from(value, copyJson);
    if (isPlainObject(value))
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyJson(item)]));
    throw new TypeError("Not JSON data");
}
function isPlainObject(value) {
    if (!isRecord(value))
        return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === null || prototype === Object.prototype;
}
/** Isolated, frozen copy of a structural body, or undefined when it is not one. */
function readBody(body) {
    try {
        if (!isPlainObject(body))
            return undefined;
        const { config, ...fields } = body;
        const parsed = bodySchema.safeParse(fields);
        if (!parsed.success)
            return undefined;
        const { nonce, locale, theme: chosenTheme, motion: chosenMotion } = parsed.data;
        if (config !== undefined && !isPlainObject(config))
            return undefined;
        return deepFreeze({
            ...(config === undefined ? {} : { config: copyJson(config) }),
            ...(locale === undefined ? {} : { locale }),
            ...(chosenTheme === undefined ? {} : { theme: chosenTheme }),
            ...(chosenMotion === undefined ? {} : { motion: chosenMotion }),
            nonce,
        });
    }
    catch {
        // Not JSON data, circular or nested beyond the stack.
        return undefined;
    }
}
/** Path of the raw URL, decoded once, or undefined when the URL is malformed. */
function readRawUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !/^\/(?!\/)[^\s\p{Cc}\\#]*$/u.test(rawUrl))
        return undefined;
    const [rawPath = "", ...query] = rawUrl.split("?");
    try {
        return { path: decodeURIComponent(rawPath), query: query.length === 0 ? undefined : query.join("?") };
    }
    catch {
        return undefined;
    }
}
/** Asks a host port for a decision; anything but an explicit `true`, including a failure, is a refusal. */
async function decide(ask) {
    try {
        return (await ask()) === true;
    }
    catch {
        return false;
    }
}
const allowed = (port, request) => decide(async () => (await port.authorize(request)).allowed);
const publicationRequest = (action, session) => ({ action, context: session.context, actor: session.actor });
const renderRequest = (session, plan) => ({ action: "preview.render", session, target: plan.target, reads: plan.reads, compare: plan.compare });
function invalidDeps(field) {
    throw new TypeError(`Invalid preview server configuration: ${field}`);
}
/** The registrable domain must be declared by the host; no public suffix list is consulted. */
function checkOrigins(deps) {
    const { previewOrigin, allowedEditorOrigins, registrableDomain: domain } = deps;
    if (!isHttpsOrigin(previewOrigin))
        invalidDeps("previewOrigin");
    if (!Array.isArray(allowedEditorOrigins) || allowedEditorOrigins.length === 0 || !allowedEditorOrigins.every(isHttpsOrigin))
        invalidDeps("allowedEditorOrigins");
    if (typeof domain !== "string" || !URL.canParse(`https://${domain}`) || new URL(`https://${domain}`).host !== domain)
        invalidDeps("registrableDomain");
    const labels = domain.split(".");
    // The URL parser reads a numeric last label as an IPv4 address and brackets as IPv6.
    if (labels.length < 2 || labels.includes("") || /^\d+$/.test(labels.at(-1)) || domain.startsWith("["))
        invalidDeps("registrableDomain");
    if (labels.at(-1) === "localhost" && deps.development !== true)
        invalidDeps("registrableDomain");
    const hosts = [previewOrigin, ...allowedEditorOrigins].map(origin => new URL(origin).hostname);
    if (new Set(hosts).size !== hosts.length)
        invalidDeps("allowedEditorOrigins");
    if (!hosts.every(host => host === domain || host.endsWith(`.${domain}`)))
        invalidDeps("registrableDomain");
}
function checkRoutes(routes, previewOrigin) {
    const parsed = z.array(routeSchema).min(1).safeParse(routes);
    if (!parsed.success)
        invalidDeps("routes");
    const keys = parsed.data.map(route => `${route.method} ${route.path}`);
    if (new Set(keys).size !== keys.length)
        invalidDeps("routes");
    for (const route of parsed.data) {
        if (!isPreviewPath(route.path, previewOrigin))
            invalidDeps("routes.path");
        if (route.target.kind === "published" && route.needsPublishedBase)
            invalidDeps("routes.needsPublishedBase");
        if (route.compare && planPreviewReads(route).reads.length !== 2)
            invalidDeps("routes.compare");
    }
    return deepFreeze(parsed.data);
}
/** Reads a trusted route needs. No client data chooses, adds or removes one. */
export function planPreviewReads(route) {
    const reads = route.compare || (route.target.kind === "draft" && route.needsPublishedBase)
        ? ["draft", "published"]
        : [route.target.kind];
    return deepFreeze({ target: { kind: route.target.kind }, reads, compare: route.compare });
}
/** Locale of a POST, checked against the catalogs of the session. */
export function validatePreviewLocale(input) {
    const locale = input.locale ?? input.session.locale;
    return input.session.availableLocales.includes(locale) ? { ok: true, locale } : failure("preview.locale-unavailable");
}
/** Resolves a candidate configuration against the verified context. */
export function validatePreviewConfig(input) {
    const result = resolveDesign(input);
    return result.ok ? result : failure("preview.config-invalid", { errors: structuredClone(result.errors) });
}
// Two marks this module instance alone can give: a private brand and membership. A copy, a clone or
// an authorization of another bundle has neither.
const brand = Symbol("preview authorization");
const issued = new WeakSet();
const lives = new WeakMap();
/** Marks an authorization as used and tells whether it was still good. */
function consume(auth, clock) {
    if (typeof auth !== "object" || auth === null || !issued.has(auth) || !Object.hasOwn(auth, brand))
        return false;
    const life = lives.get(auth);
    if (!life || life.consumed)
        return false;
    life.consumed = true;
    return clock.now().getTime() < life.expiresAt;
}
/**
 * Validates the host configuration and returns the authorizer of preview requests. It never reads
 * designs: pass its result to `loadPreview`.
 */
export function createPreviewServer(deps) {
    if (!isRecord(deps))
        invalidDeps("deps");
    checkOrigins(deps);
    const { previewOrigin, clock, csrf, policy, publicationPolicy } = deps;
    const ttl = deps.authorizationTtlMs ?? MAX_TTL_MS;
    if (!Number.isInteger(ttl) || ttl < 1 || ttl > MAX_TTL_MS)
        invalidDeps("authorizationTtlMs");
    if (typeof clock?.now !== "function")
        invalidDeps("clock");
    if (typeof deps.verifySession !== "function")
        invalidDeps("verifySession");
    if (typeof csrf?.verify !== "function")
        invalidDeps("csrf");
    if (typeof policy?.authorize !== "function")
        invalidDeps("policy");
    if (typeof publicationPolicy?.authorize !== "function")
        invalidDeps("publicationPolicy");
    if (!Array.isArray(deps.localePathPrefixes) || !deps.localePathPrefixes.every(prefix => typeof prefix === "string" && LOCALE_SEGMENT.test(prefix)))
        invalidDeps("localePathPrefixes");
    const locales = new Set(deps.localePathPrefixes.map(prefix => prefix.toLowerCase()));
    const editors = [...deps.allowedEditorOrigins];
    const routes = checkRoutes(deps.routes, previewOrigin);
    const verifySession = deps.verifySession.bind(deps);
    // Without a session only the configuration can name the editor, and only when there is one.
    const fallbackOrigin = editors.length === 1 ? editors[0] : null;
    async function readSession(request, context) {
        try {
            const resolution = await verifySession({ ...request, expectedContext: context });
            if (resolution?.status !== "valid")
                return undefined;
            const parsed = sessionSchema.safeParse(resolution.session);
            if (!parsed.success)
                return undefined;
            const session = parsed.data;
            if (session.context.organization !== context.organization || session.context.surface !== context.surface)
                return undefined;
            if (!editors.includes(session.editorOrigin) || !session.availableLocales.includes(session.locale))
                return undefined;
            return deepFreeze(session);
        }
        catch {
            return undefined;
        }
    }
    return {
        async authorize(request) {
            let resultNonce = null;
            let embedOrigin = fallbackOrigin;
            const refuse = (code, reason) => Object.freeze({ ...failure(code, reason), resultNonce, embedOrigin });
            if (!isRecord(request))
                return refuse("preview.config-invalid", { field: "request" });
            const { method, origin, path, rawUrl, body: rawBody, csrfToken, credential } = request;
            // 0. Raw URL, before the route, the session and every port.
            if (method === "POST" && isRecord(rawBody) && isNonce(rawBody.nonce))
                resultNonce = rawBody.nonce;
            const url = readRawUrl(rawUrl);
            if (!url)
                return refuse("preview.config-invalid", { field: "rawUrl" });
            if (method === "GET") {
                resultNonce = GET_QUERY.exec(url.query ?? "")?.[1] ?? null;
                if (resultNonce === null)
                    return refuse("preview.config-invalid", { field: LOAD_PARAMETER });
            }
            else if (url.query !== undefined)
                return refuse("preview.config-invalid", { field: "rawUrl" });
            if (url.path !== path)
                return refuse("preview.config-invalid", { field: "path" });
            if (url.path.split("/").some(segment => locales.has(segment.toLowerCase())))
                return refuse("preview.config-invalid", { field: "locale" });
            // 1. Trusted route, body structure and membership of the Origin.
            const route = routes.find(candidate => candidate.method === method && candidate.path === path);
            if (!route)
                return refuse("preview.origin-rejected", { field: "route" });
            const body = method === "POST" ? readBody(rawBody) : undefined;
            if (method === "POST" ? !body : rawBody !== undefined)
                return refuse("preview.config-invalid", { field: "body" });
            if (body?.config !== undefined && route.target.kind === "published")
                return refuse("preview.config-invalid", { field: "config" });
            const known = method === "POST" ? editors : [previewOrigin, ...editors];
            if (origin === undefined ? method === "POST" : !known.includes(origin))
                return refuse("preview.origin-rejected", { field: "origin" });
            // 2. Session of this route's context, then the exact Origin.
            const session = await readSession({
                method, path, rawUrl,
                ...(origin === undefined ? {} : { origin }),
                ...(body === undefined ? {} : { body }),
                ...(csrfToken === undefined ? {} : { csrfToken }),
                ...(credential === undefined ? {} : { credential }),
            }, route.context);
            if (!session)
                return refuse("preview.session-invalid");
            embedOrigin = session.editorOrigin;
            if (origin !== undefined && origin !== session.editorOrigin && (method === "POST" || origin !== previewOrigin)) {
                return refuse("preview.origin-rejected", { field: "origin" });
            }
            // 3 and 4. CSRF token and locale, only in a POST.
            if (method === "POST" && !(isNonce(csrfToken) && await decide(() => csrf.verify({ token: csrfToken, session }))))
                return refuse("preview.csrf-invalid");
            const locale = validatePreviewLocale({ session, ...(body?.locale === undefined ? {} : { locale: body.locale }) });
            if (!locale.ok)
                return refuse(locale.error.code);
            // 5 to 8. Plan of the route and every policy, before any read.
            const plan = planPreviewReads(route);
            if (!(await allowed(policy, renderRequest(session, plan))))
                return refuse("preview.unauthorized");
            if (plan.compare && !(await allowed(publicationPolicy, publicationRequest("compare", session))))
                return refuse("preview.compare-denied");
            for (const read of plan.reads) {
                if (!(await allowed(publicationPolicy, publicationRequest(`${read}.read`, session))))
                    return refuse("preview.read-denied", { read });
            }
            const auth = {
                ok: true,
                session,
                method,
                ...plan,
                embedOrigin: session.editorOrigin,
                locale: locale.locale,
                explicitLocale: body?.locale !== undefined,
                theme: body?.theme ?? session.previewTheme,
                motion: body?.motion ?? session.previewMotion,
                resultNonce: resultNonce,
                body,
            };
            Object.defineProperty(auth, brand, { value: true });
            lives.set(auth, { expiresAt: clock.now().getTime() + ttl, consumed: false });
            issued.add(auth);
            return Object.freeze(auth);
        },
    };
}
/** Same as `createPreviewServer(deps).authorize(request)`. */
export async function authorizePreviewRequest(deps, request) {
    return createPreviewServer(deps).authorize(request);
}
/**
 * Compares two snapshots already read, published to draft, as `compare` of the publication service
 * does. One exception: with both missing it reports the draft, while the service reports the head.
 */
export function compareLoadedPreviewConfigs(input) {
    const { working, published, context, manifest } = input;
    const fail = (code, errors) => deepFreeze({ ok: false, error: { code, ...(errors ? { errors: structuredClone(errors) } : {}) } });
    if (working === null)
        return fail("draft.not-found");
    if (published === null)
        return fail("revision.not-found");
    const newer = Object.entries({ from: published, to: working }).flatMap(([side, config]) => checkStoredVersions(config, manifest)
        .filter(error => error.code === "schema.unsupported-version")
        .map(error => ({ ...error, reason: { ...error.reason, side } })));
    if (newer.length > 0)
        return fail("schema.unsupported-version", newer);
    const changes = diffDesign(published, working, { manifest });
    if (!changes.ok) {
        const has = (code) => changes.errors.some(error => error.code === code);
        const code = has("schema.unsupported-version") ? "schema.unsupported-version" : has("migration.required") ? "migration.required" : "publication.invalid";
        return fail(code, changes.errors);
    }
    const fields = ["organization", "surface"].filter(field => working.context[field] !== context[field]);
    if (fields.length > 0)
        return fail("publication.invalid", [{ code: "context.mismatch", path: ["context"], reason: { fields } }]);
    return Object.freeze({ ok: true, changes: changes.value });
}
/**
 * Consumes an authorization, asks the policies again, reads exactly its plan once and returns the
 * validated design to render. It never saves or publishes; only an explicit locale is stored.
 */
export async function loadPreview(auth, deps) {
    if (!consume(auth, deps.clock))
        return failure("preview.invalid-authorization");
    const { session, target: { kind }, reads, compare, body } = auth;
    const { context, actor, sessionId } = session;
    if (!(await allowed(deps.policy, renderRequest(session, auth))))
        return failure("preview.unauthorized");
    if (compare && !(await allowed(deps.publicationPolicy, publicationRequest("compare", session))))
        return failure("preview.compare-denied");
    const snapshots = { draft: null, published: null };
    for (const read of reads) {
        try {
            const result = await deps.publication[read]({ context, actor });
            if (!result.ok) {
                return result.error.code === "publication.unauthorized"
                    ? failure("preview.read-denied", { read })
                    : failure("preview.snapshot-invalid", { read, cause: result.error.code });
            }
            snapshots[read] = result.value?.config ?? null;
        }
        catch {
            return failure("preview.snapshot-invalid", { read, issue: "unavailable" });
        }
    }
    const config = body?.config ?? snapshots[kind];
    if (config === null)
        return failure(`preview.${kind}-not-found`);
    const resolution = validatePreviewConfig({ context, capabilities: deps.capabilities, manifest: deps.manifest, config });
    if (!resolution.ok)
        return resolution;
    const parsed = parse(configSchema, config, "schema.invalid");
    if (!parsed.ok)
        return failure("preview.config-invalid", { errors: parsed.errors });
    // Without a comparison to report it in, a missing base is an error of the page itself.
    if (!compare && reads.includes("published") && snapshots.published === null)
        return failure("preview.published-not-found");
    const comparison = compare
        ? compareLoadedPreviewConfigs({ working: snapshots.draft, published: snapshots.published, context, manifest: deps.manifest })
        : null;
    if (auth.method === "POST" && auth.explicitLocale) {
        await deps.localeStore.saveLocale({ key: { organization: context.organization, surface: context.surface, actor, sessionId }, locale: auth.locale });
    }
    return Object.freeze({
        ok: true,
        value: Object.freeze({
            target: auth.target,
            reads,
            compare,
            comparison,
            locale: auth.locale,
            theme: auth.theme,
            motion: auth.motion,
            config: deepFreeze(parsed.data),
            resolution: resolution.value,
        }),
    });
}
/**
 * The inline script that hands the correlation and the status to `connectPreview`. Put it in the
 * page before the client script; it is the only place of the document with the correlation.
 */
export function renderPreviewBootstrap(input) {
    const { resultNonce, status, cspNonce } = input;
    if (!isNonce(resultNonce))
        throw new TypeError("Invalid resultNonce");
    if (typeof cspNonce !== "string" || !CSP_NONCE.test(cspNonce))
        throw new TypeError("Invalid cspNonce");
    const code = isRecord(status) && isRecord(status.error) ? status.error.code : undefined;
    if (status !== "ready" && !isPageErrorCode(code))
        throw new TypeError("Invalid status");
    // Both values come from closed grammars, so nothing here can end the script.
    const value = status === "ready" ? '"ready"' : `Object.freeze({error:Object.freeze({code:"${code}"})})`;
    return `<script nonce="${cspNonce}">globalThis[Symbol.for("${BOOTSTRAP_SLOT}")]=Object.freeze({resultNonce:"${resultNonce}",status:${value}})</script>`;
}
