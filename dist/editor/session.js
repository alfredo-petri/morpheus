import { applyMigration, planMigration } from "../core/migrate.js";
import { deepFreeze, isRecord, sameData } from "../core/own.js";
import { applyPreset } from "../core/preset.js";
import { resolveDesign } from "../core/resolve.js";
import { capabilitiesSchema, configSchema, contextSchema, manifestSchema, parse } from "../core/schema.js";
import { checkStoredVersions } from "../core/versions.js";
import { changesFor } from "./changes.js";
import { buildToolCatalog, commandDefinition, DESIGN_TOOL_NAMES, ENVELOPE_SCHEMA, isEditorCommand, isSensitiveVariant, variantConfigured, variantForInput, } from "./commands.js";
import { editCandidate } from "./edits.js";
import { designOptions } from "./options.js";
import { initialUserLayer, parseUserPatch, resolveEditorPreferences } from "./preferences.js";
import { bindingHash, createTokenAuthority, validateConfirmationSecret } from "./tokens.js";
/** Stops a command with a typed answer. */
class Refusal {
    result;
    constructor(result) { this.result = result; }
}
const DISCARD_COMMANDS = new Set(["design.reload", "design.applyPreset", "design.restore", "design.migrate"]);
const LEAVE_INTENTS = ["navigate", "reload", "switch-session", "close", "dispose"];
const FORCED_REASONS = ["logout", "revocation", "shutdown"];
const TOKEN_ERRORS = {
    expired: "editor.confirmation-expired",
    reused: "editor.confirmation-reused",
    stale: "editor.confirmation-stale",
};
function initError(code, reason) {
    return deepFreeze({ code, reason });
}
function copyData(value) {
    if (Array.isArray(value))
        return Array.from(value, copyData);
    if (isRecord(value))
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyData(item)]));
    return value;
}
/** Frozen copy of host data: a later change by the host only reaches a new session. */
function capture(field, value) {
    try {
        return deepFreeze(copyData(value));
    }
    catch {
        throw initError("editor.config-invalid", { field });
    }
}
const frozenCopy = (value) => deepFreeze(structuredClone(value));
/** Checks every port before anything is read and captures the data the session works with. */
function openPorts(ports) {
    const invalid = (field) => initError("editor.config-invalid", { field });
    if (!isRecord(ports))
        throw invalid("ports");
    const context = parse(contextSchema, ports.context, "context.invalid", ["context"]);
    if (!context.ok)
        throw invalid("context");
    const manifest = parse(manifestSchema, ports.manifest, "manifest.invalid", ["manifest"]);
    if (!manifest.ok)
        throw invalid("manifest");
    const capabilities = parse(capabilitiesSchema, ports.capabilities, "capabilities.invalid", ["capabilities"]);
    if (!capabilities.ok)
        throw invalid("capabilities");
    if (typeof ports.actor !== "string" || ports.actor.length === 0)
        throw invalid("actor");
    if (typeof ports.sessionId !== "string" || ports.sessionId.length === 0)
        throw invalid("sessionId");
    if (!ports.publication || typeof ports.publication !== "object")
        throw invalid("publication");
    if (typeof ports.policy?.authorize !== "function")
        throw invalid("policy");
    if (typeof ports.clock?.now !== "function")
        throw invalid("clock");
    if (ports.migrations !== undefined && (!isRecord(ports.migrations) || !Array.isArray(ports.migrations.patterns)))
        throw invalid("migrations");
    if (ports.presets !== undefined && (!isRecord(ports.presets) || !Array.isArray(ports.presets.presets)))
        throw invalid("presets");
    checkTools(ports.tools, invalid);
    const { mode, ttlMs } = openConfirmation(ports.confirmation, invalid);
    const { persistUser, systemReducedMotion, inheritedTheme, ...layers } = ports.preferences ?? {};
    const { host, organization, user, lockedOptions, catalogs } = capture("preferences", layers);
    const preferenceSources = { host, organization, lockedOptions, catalogs, labels: capture("labels", ports.labels) };
    const resolved = resolveEditorPreferences({ ...preferenceSources, user, systemReducedMotion, inheritedTheme });
    if (!resolved.ok) {
        const option = "option" in resolved.error ? resolved.error.option : undefined;
        throw initError("editor.preferences-invalid", { layer: "host", ...(option ? { option } : {}) });
    }
    const preferences = {
        user: deepFreeze(initialUserLayer(user, resolved.value)), systemReducedMotion, inheritedTheme, resolved: resolved.value,
    };
    return {
        context: deepFreeze(context.data),
        manifest: capture("manifest", manifest.data),
        capabilities: capture("capabilities", capabilities.data),
        presets: capture("presets", ports.presets ?? { presets: [] }),
        migrations: capture("migrations", ports.migrations ?? { patterns: [] }),
        initialConfig: capture("initialConfig", ports.initialConfig),
        actor: ports.actor,
        sessionId: ports.sessionId,
        publication: ports.publication,
        policy: ports.policy,
        clock: ports.clock,
        telemetry: ports.telemetry,
        persistUser,
        preferenceSources,
        preferences,
        tools: deepFreeze(buildToolCatalog(ports.tools)),
        tokens: createTokenAuthority(mode),
        ttlMs,
    };
}
function checkTools(tools, invalid) {
    if (tools === undefined)
        return;
    if (!isRecord(tools))
        throw invalid("tools");
    const { enabled, sensitive } = tools;
    if (enabled !== undefined && (!Array.isArray(enabled) || enabled.some(name => !DESIGN_TOOL_NAMES.includes(name))))
        throw invalid("tools");
    if (sensitive === undefined)
        return;
    if (!isRecord(sensitive))
        throw invalid("tools");
    const known = ["publish", "restoreReplace", "migrationLosses", "presetReplace"];
    if (Object.entries(sensitive).some(([key, value]) => !known.includes(key) || typeof value !== "boolean"))
        throw invalid("tools");
}
function openConfirmation(options, invalid) {
    if (options === undefined)
        return { mode: { mode: "session" }, ttlMs: 120_000 };
    if (!isRecord(options) || (options.mode !== "session" && options.mode !== "hmac"))
        throw invalid("confirmation");
    const { ttlMs = 120_000, store } = options;
    if (typeof ttlMs !== "number" || !Number.isInteger(ttlMs) || ttlMs <= 0)
        throw invalid("confirmation");
    if (options.mode === "session")
        return { mode: { mode: "session" }, ttlMs };
    const secret = validateConfirmationSecret(options.secret);
    if (!secret.ok || typeof store?.consume !== "function")
        throw invalid("confirmation");
    return { mode: { mode: "hmac", secret: secret.bytes, store }, ttlMs };
}
function failure(command, code, reason, extra = {}) {
    const { errors, ...confirmation } = extra;
    const error = { code, ...(reason === undefined ? {} : { reason: structuredClone(reason) }), ...(errors === undefined ? {} : { errors: structuredClone(errors) }), ...confirmation };
    return deepFreeze({ ok: false, command, error });
}
const success = (command, value) => deepFreeze({ ok: true, command, value });
function schemaFailure(command, issues) {
    const errors = issues.map((issue) => ({
        code: "schema.invalid",
        path: (issue.path ?? []).map(part => typeof part === "number" ? part : String(part)),
        reason: { issue: issue.code ?? "invalid" },
    }));
    if (errors.length === 0)
        errors.push({ code: "schema.invalid", path: [], reason: { issue: "invalid" } });
    return failure(command, "schema.invalid", errors[0].reason, { errors });
}
const expiredCommand = (command, writeDelivered) => failure(command, "editor.session-expired", { writeDelivered });
const expiredPreferences = (writeDelivered) => deepFreeze({ ok: false, error: { code: "editor.session-expired", reason: { writeDelivered } } });
const expiredLeave = (writeDelivered) => deepFreeze({ status: "expired", reason: { writeDelivered } });
const unresolved = (resolution) => Array.isArray(resolution);
function isDirty({ config, baseline }) {
    return config !== null && (baseline === null || !sameData(config, baseline));
}
function snapshotOf(working) {
    const { origin, head, draft, config, baseline, resolution, published, localRevision, undo, redo } = working;
    return deepFreeze({
        loaded: true, origin, head, draft, config, baseline, resolution, published,
        dirty: isDirty(working), localRevision, canUndo: undo.length > 0, canRedo: redo.length > 0,
    });
}
export async function createEditorSession(ports) {
    const opened = openPorts(ports);
    const { context, manifest, capabilities, presets, migrations, actor, publication, policy, clock, telemetry, persistUser, tools, tokens, ttlMs } = opened;
    const request = { context, actor };
    const sessionKey = { organization: context.organization, surface: context.surface, actor, sessionId: opened.sessionId };
    let closed = "none";
    function resolve(config) {
        const resolved = resolveDesign({ context, capabilities, manifest, config });
        return frozenCopy(resolved.ok ? resolved.value : resolved.errors);
    }
    /** Asks for every action at the same moment, so no answer is older than another. Failures and denials follow the given order. */
    async function decide(actions) {
        const decisions = await Promise.allSettled(actions.map(async (action) => closed === "none" && (await policy.authorize({ action, context, actor }))?.allowed === true));
        const index = decisions.findIndex(decision => decision.status === "rejected" || !decision.value);
        return index < 0 ? null : { action: actions[index], failed: decisions[index].status === "rejected" };
    }
    // Load: authorize, read and authorize again after each read; whatever was read is dropped on a denial.
    const LOAD_ACTIONS = ["draft.read", "published.read"];
    async function authorizeLoad(rounds) {
        for (const actions of rounds) {
            const denied = await decide(actions);
            if (denied)
                throw denied.failed ? initError("editor.load-failed", { stage: "policy" }) : initError("publication.unauthorized", { action: denied.action });
        }
    }
    async function load(stage, read) {
        let result;
        try {
            result = await read();
            if (!isRecord(result))
                throw new TypeError("Malformed answer");
        }
        catch {
            throw initError("editor.load-failed", { stage, cause: "repository" });
        }
        await authorizeLoad([LOAD_ACTIONS]);
        if (result.ok)
            return result.value;
        const { code, reason } = result.error;
        if (code === "publication.unauthorized")
            throw initError(code, { action: typeof reason.action === "string" ? reason.action : `${stage}.read` });
        if (code === "publication.invalid")
            throw initError("editor.config-invalid", { field: "publication" });
        throw initError("editor.load-failed", { stage, cause: code });
    }
    await authorizeLoad(LOAD_ACTIONS.map(action => [action]));
    const loadedDraft = await load("draft", () => publication.draft(request));
    const loadedHead = await load("published", () => publication.published(request));
    for (const [side, stored] of [["draft", loadedDraft], ["published", loadedHead]]) {
        if (stored && isUnsupported(stored.config))
            throw initError("schema.unsupported-version", { side });
    }
    const initial = !loadedDraft && !loadedHead && opened.initialConfig !== undefined ? openInitialConfig(opened.initialConfig) : null;
    function isUnsupported(config) {
        return checkStoredVersions(config, manifest).some(error => error.code === "schema.unsupported-version");
    }
    function openInitialConfig(config) {
        const resolved = resolveDesign({ context, capabilities, manifest, config });
        const parsed = parse(configSchema, config, "schema.invalid");
        if (!resolved.ok || !parsed.ok) {
            const errors = !resolved.ok ? resolved.errors : parsed.ok ? [] : parsed.errors;
            throw initError("editor.config-invalid", { field: "initialConfig", errors: structuredClone(errors) });
        }
        return { config: frozenCopy(parsed.data), resolution: frozenCopy(resolved.value) };
    }
    /** The state of a session that has just read the repository, without local work. */
    function fromStored(draft, head, localRevision) {
        const open = draft?.state === "open";
        const stored = open ? draft.config : (head ?? draft)?.config;
        const config = stored ? frozenCopy(stored) : null;
        const resolution = config && resolve(config);
        return {
            origin: open ? "draft" : config ? "head" : "empty",
            head: head?.number ?? null,
            draft: draft ? { draftVersion: draft.draftVersion, open } : null,
            config: config ?? initial?.config ?? null,
            resolution: resolution ?? initial?.resolution ?? null,
            baseline: config,
            baselineResolution: resolution,
            published: head ? publishedOf(head) : null,
            localRevision,
            undo: [],
            redo: [],
        };
    }
    function publishedOf(revision) {
        const config = frozenCopy(revision.config);
        return { revision: revision.number, config, resolution: resolve(config) };
    }
    let working = fromStored(loadedDraft, loadedHead, 0);
    let state = snapshotOf(working);
    let preferences = opened.preferences;
    // Lifecycle and queue.
    const queue = [];
    let current = null;
    const subscriptions = new Set();
    const startedAt = telemetryTime();
    function telemetryTime() {
        if (!telemetry)
            return null;
        try {
            return clock.now().getTime();
        }
        catch {
            return null;
        }
    }
    function report(command, event, since) {
        const now = telemetryTime();
        if (!telemetry || since === null || now === null)
            return;
        try {
            void Promise.resolve(telemetry(deepFreeze({ command, ...event, durationMs: Math.max(0, now - since) }))).catch(() => { });
        }
        catch {
            // Telemetry is best effort, including rejected promises.
        }
    }
    function enqueue(name, expired, run) {
        if (closed !== "none")
            return Promise.resolve(expired(false));
        return new Promise((resolve, reject) => {
            const operation = { ...(name === undefined ? {} : { name }), run, expired, resolve, reject, settled: false, writeDelivered: false, startedAt: null };
            queue.push(operation);
            if (!current)
                void pump();
        });
    }
    async function pump() {
        while (closed === "none" && (current = queue.shift() ?? null)) {
            const operation = current;
            try {
                operation.startedAt = operation.name === undefined ? null : telemetryTime();
                complete(operation, await operation.run(operation));
            }
            catch (error) {
                if (!operation.settled) {
                    operation.settled = true;
                    operation.reject(error);
                }
            }
        }
        current = null;
    }
    /**
     * The only place that changes the session. In this order: apply the change, answer the caller, and
     * only then tell the host. Whatever a callback does, an applied change is never reported as expired.
     */
    function complete(operation, { value, change, event }) {
        // A forced dispose already answered: its operation changes nothing.
        if (closed !== "none")
            return;
        const before = { state, resolved: preferences.resolved };
        if (change?.preferences) {
            preferences = change.preferences;
            working = trimHistory(working);
        }
        if (change?.working)
            working = change.working;
        if (change?.state)
            state = change.state;
        const abandoned = change?.close ? close("graceful") : [];
        answer(operation, value);
        for (const pending of abandoned)
            answer(pending, pending.expired(false));
        if (operation.name !== undefined && event)
            report(operation.name, event, operation.startedAt);
        if (state !== before.state || preferences.resolved !== before.resolved)
            notify();
    }
    function answer(operation, value) {
        operation.settled = true;
        operation.resolve(value);
    }
    function notify() {
        const event = deepFreeze({ state, preferences: preferences.resolved });
        for (const subscription of [...subscriptions]) {
            // Closing clears the subscriptions, so nobody else hears about a session a listener closed.
            if (!subscriptions.has(subscription))
                continue;
            try {
                void Promise.resolve(subscription.listener(event)).catch(() => { });
            }
            catch {
                // A host listener failure, including a rejected promise, must not break the queue.
            }
        }
    }
    /** Closes the session and returns the operations that will never start. */
    function close(how) {
        closed = how;
        subscriptions.clear();
        return queue.splice(0);
    }
    /**
     * Every wait of an operation goes through here, so nothing else starts once the session closes.
     * The caller already has the expired answer by then, and `complete` ignores how the operation ends.
     */
    async function step(call) {
        if (closed !== "none")
            throw new Error("The session is closed");
        return call();
    }
    // Local history.
    function trimHistory(next) {
        const depth = preferences.resolved.values.historyDepth;
        return { ...next, undo: next.undo.slice(-depth), redo: next.redo.slice(-depth) };
    }
    const entryOf = (from) => ({ config: from.config, resolution: from.resolution });
    function edited(entry) {
        return trimHistory({ ...working, ...entry, localRevision: working.localRevision + 1, undo: [...working.undo, entryOf(working)], redo: [] });
    }
    /** State after the repository accepted a new draft that replaces the working configuration. */
    function persisted(draft) {
        const config = frozenCopy(draft.config);
        const resolution = resolve(config);
        return {
            ...working, origin: "draft", draft: { draftVersion: draft.draftVersion, open: true },
            config, resolution, baseline: config, baselineResolution: resolution,
            localRevision: working.localRevision + 1, undo: [], redo: [],
        };
    }
    async function runCommand(operation, command, input, envelope) {
        const { actions } = commandDefinition(command);
        const refuse = (...args) => {
            throw new Refusal(failure(command, ...args));
        };
        const done = (value) => ({ value: success(command, value), event: { outcome: "ok" } });
        const changed = (next) => {
            const nextState = snapshotOf(next);
            return { ...done(nextState), change: { working: next, state: nextState } };
        };
        async function guarded(source, phase, call) {
            try {
                return await step(call);
            }
            catch {
                return refuse("editor.infrastructure-failed", { source, phase });
            }
        }
        async function authorize(asked) {
            const denied = await guarded("policy", "authorize", () => decide(asked));
            if (denied?.failed)
                refuse("editor.infrastructure-failed", { source: "policy", phase: "authorize" });
            if (denied)
                refuse("publication.unauthorized", { action: denied.action });
        }
        async function port(phase, call) {
            const result = await guarded("publication", phase, call);
            return result.ok ? result.value : refuse(result.error.code, result.error.reason, { errors: result.error.errors });
        }
        const read = (call) => port("read", call);
        const write = (call) => {
            operation.writeDelivered = true;
            return port("write", call);
        };
        async function readStored() {
            const draft = await read(() => publication.draft(request));
            const head = await read(() => publication.published(request));
            return { draft, head, draftVersion: draft?.draftVersion ?? null, start: draft?.state === "open" ? draft.config : head?.config };
        }
        const expectedDraftVersion = working.draft?.draftVersion ?? null;
        const summaryOf = (detail) => deepFreeze({ command, draftVersion: expectedDraftVersion, head: working.head, ...detail });
        const refuseUnsaved = () => refuse("editor.unsaved-changes", { draftVersion: expectedDraftVersion });
        const refuseVersions = (config) => {
            const errors = checkStoredVersions(config, manifest);
            if (errors.length > 0)
                refuse(errors.some(error => error.code === "schema.unsupported-version") ? "schema.unsupported-version" : "migration.required", {}, { errors });
        };
        const refuseVariant = (variant) => {
            if (!variantConfigured(tools, command, variant))
                refuse("editor.action-disabled");
            if (envelope.confirmation !== undefined && !isSensitiveVariant(variant))
                refuse("editor.invalid-command", { reason: "confirmation-not-allowed" });
        };
        const invalidConfig = (errors) => refuse("editor.config-invalid", errors[0]?.reason ?? {}, { errors });
        /** Refusals that need neither the policy nor the repository. */
        function checkPreconditions() {
            if (envelope.discard !== undefined && !DISCARD_COMMANDS.has(command))
                refuse("editor.invalid-command", { reason: "discard-not-allowed" });
            const persists = command === "design.save" || command === "design.publish";
            if (working.config === null && (persists || command.startsWith("design.set")))
                invalidConfig([]);
            if (persists && unresolved(working.resolution))
                invalidConfig(working.resolution);
            if (command !== "design.migrate")
                refuseVariant(variantForInput(command, input));
            else if (!variantConfigured(tools, command, "lossless") && !variantConfigured(tools, command, "withLosses"))
                refuse("editor.action-disabled");
            if (isDirty(working)) {
                // A publish that carries a token goes on, so that a local edit is reported as confirmation-stale.
                if (command === "design.publish" && envelope.confirmation === undefined)
                    refuseUnsaved();
                if (DISCARD_COMMANDS.has(command) && envelope.discard !== true)
                    refuseUnsaved();
            }
            if (command === "design.publish" && !working.draft?.open)
                refuse("draft.not-found", {});
        }
        async function prepare() {
            switch (command) {
                case "design.state":
                    return { perform: () => done(state) };
                case "design.options": {
                    if (working.config === null)
                        return invalidConfig([]);
                    if (unresolved(working.resolution))
                        return invalidConfig(working.resolution);
                    const options = designOptions({ context, capabilities, manifest, config: working.config });
                    return options.ok ? { perform: () => done(options.value) } : invalidConfig(options.error.errors);
                }
                case "design.compare": {
                    const value = await read(() => publication.compare({ ...request, ...input }));
                    return { perform: () => done(value) };
                }
                case "design.revisions": {
                    const value = await read(() => publication.revisions({ ...request, ...input }));
                    return { perform: () => done(value) };
                }
                case "design.revision": {
                    const value = await read(() => publication.revision({ ...request, ...input }));
                    return { perform: () => done(value) };
                }
                case "design.setIdentity":
                case "design.setPattern":
                case "design.setControl":
                case "design.setSection": {
                    const candidate = editCandidate(working.config, { command, input }, manifest);
                    if (!candidate.ok)
                        return refuse(candidate.error.code, candidate.error.reason, { errors: [candidate.error] });
                    const resolved = resolveDesign({ context, capabilities, manifest, config: candidate.config });
                    if (!resolved.ok)
                        return refuse(resolved.errors[0].code, resolved.errors[0].reason, { errors: resolved.errors });
                    const next = edited({ config: frozenCopy(candidate.config), resolution: frozenCopy(resolved.value) });
                    return { perform: () => changed(next) };
                }
                case "design.reset": {
                    const { config, baseline, baselineResolution } = working;
                    const target = baseline ? { config: baseline, resolution: baselineResolution } : initial;
                    if (!config || !target || sameData(config, target.config))
                        return { perform: () => done(state) };
                    return { perform: () => changed(edited(target)) };
                }
                case "design.undo": {
                    const entry = working.undo.at(-1);
                    if (!entry)
                        return refuse("editor.nothing-to-undo");
                    const next = trimHistory({ ...working, ...entry, localRevision: working.localRevision + 1, undo: working.undo.slice(0, -1), redo: [...working.redo, entryOf(working)] });
                    return { perform: () => changed(next) };
                }
                case "design.redo": {
                    const entry = working.redo.at(-1);
                    if (!entry)
                        return refuse("editor.nothing-to-redo");
                    const next = trimHistory({ ...working, ...entry, localRevision: working.localRevision + 1, undo: [...working.undo, entryOf(working)], redo: working.redo.slice(0, -1) });
                    return { perform: () => changed(next) };
                }
                case "design.reload": {
                    const { draft, head } = await readStored();
                    for (const stored of [draft, head])
                        if (stored && isUnsupported(stored.config))
                            refuseVersions(stored.config);
                    return { perform: () => changed(fromStored(draft, head, working.localRevision + 1)) };
                }
                case "design.save": {
                    const { config, resolution } = working;
                    return {
                        perform: async () => {
                            const saved = await write(() => publication.saveDraft({ ...request, config, expectedDraftVersion }));
                            const kept = preferences.resolved.values.undoAfterSave === "keep";
                            return changed({
                                ...working, origin: "draft", draft: { draftVersion: saved.draftVersion, open: true },
                                baseline: frozenCopy(saved.config), baselineResolution: resolution,
                                ...(kept ? {} : { undo: [], redo: [] }),
                            });
                        },
                    };
                }
                case "design.publish": {
                    const { draft, head, draftVersion } = await readStored();
                    const headNumber = head?.number ?? null;
                    // The session's own versions decide: a stale session conflicts before any token exists.
                    if (draftVersion !== expectedDraftVersion || headNumber !== working.head)
                        refuse("publication.conflict", { head: headNumber, draftVersion });
                    if (draft?.state !== "open")
                        return refuse("draft.not-found", {});
                    if (head && sameData(head.config, draft.config))
                        refuse("publication.unchanged", { head: headNumber });
                    const expected = { expectedHead: headNumber, expectedDraftVersion: draft.draftVersion };
                    return {
                        confirm: { summary: summaryOf(changesFor(head?.config ?? null, draft.config, manifest)), bound: { before: head?.config ?? null, after: draft.config } },
                        perform: async () => {
                            const { revision } = await write(() => publication.publish({ ...request, capabilities, ...expected }));
                            const published = publishedOf(revision);
                            const { config, resolution } = published;
                            return changed({
                                ...working, origin: "head", head: revision.number, draft: { draftVersion: expected.expectedDraftVersion + 1, open: false },
                                config, resolution, baseline: config, baselineResolution: resolution, published, undo: [], redo: [],
                            });
                        },
                    };
                }
                case "design.applyPreset": {
                    const { preset, mode } = input;
                    const { start, draftVersion } = await readStored();
                    const applied = start && checkStoredVersions(start, manifest).length === 0
                        ? applyPreset({ context, capabilities, manifest, config: start, presets, preset, mode })
                        : undefined;
                    if (draftVersion !== expectedDraftVersion)
                        refuse("draft.conflict", { draftVersion, ...(applied?.ok ? { changes: applied.value.changes } : {}) });
                    if (!start)
                        return refuse("draft.not-found", {});
                    refuseVersions(start);
                    if (!applied?.ok)
                        return refuse("publication.invalid", {}, { errors: applied?.errors });
                    const result = applied.value.config;
                    return {
                        ...(mode === "replace" ? { confirm: { summary: summaryOf(changesFor(start, result, manifest)), bound: { start, result, working: working.config } } } : {}),
                        perform: async () => {
                            // The service applies its own registry, which may have changed since: it only writes the expected
                            // result. A host wrapper may drop the expectation, so what was stored is compared as well.
                            const saved = await write(async () => {
                                const answer = await publication.applyPreset({ ...request, capabilities, preset, mode, expectedDraftVersion, expected: result });
                                const unexpected = !answer.ok && answer.error.reason.issue === "unexpected-result";
                                return unexpected && mode === "replace" ? { ok: true, value: "unexpected" } : answer;
                            });
                            if (saved !== "unexpected") {
                                if (sameData(saved.config, result))
                                    return changed(persisted(saved));
                                if (mode === "merge")
                                    refuse("draft.conflict", { draftVersion: saved.draftVersion, issue: "unexpected-result" });
                            }
                            return refuse("editor.confirmation-stale");
                        },
                    };
                }
                case "design.restore": {
                    const { revision, replace } = input;
                    if (replace !== true) {
                        return { perform: async () => changed(persisted(await write(() => publication.restore({ ...request, revision, expectedDraftVersion })))) };
                    }
                    const source = await read(() => publication.revision({ ...request, number: revision }));
                    const { start = null, draftVersion } = await readStored();
                    if (draftVersion !== expectedDraftVersion)
                        refuse("draft.conflict", { draftVersion });
                    refuseVersions(source.config);
                    return {
                        confirm: { summary: summaryOf(changesFor(start, source.config, manifest)), bound: { start, result: source.config, working: working.config } },
                        perform: async () => changed(persisted(await write(() => publication.restore({ ...request, revision, expectedDraftVersion, replace })))),
                    };
                }
                case "design.migrate": {
                    const { start, draftVersion } = await readStored();
                    if (!start)
                        return refuse("draft.not-found", {});
                    const planned = planMigration({ config: start, manifest, migrations });
                    if (!planned.ok)
                        return refuse(planned.errors[0].code, planned.errors[0].reason, { errors: planned.errors });
                    const { losses, steps, config } = planned.value;
                    const sensitive = losses.length > 0;
                    if (!variantConfigured(tools, command, sensitive ? "withLosses" : "lossless"))
                        refuse("editor.action-disabled");
                    // A plan over data this session did not load is a conflict, whatever it would lose or confirm.
                    if (draftVersion !== expectedDraftVersion)
                        refuse("draft.conflict", { draftVersion });
                    refuseVariant(sensitive ? "withLosses" : "lossless");
                    if (steps.length === 0)
                        return { perform: () => done(state) };
                    const migrated = applyMigration(planned.value, { losses });
                    if (!migrated.ok)
                        return refuse(migrated.errors[0].code, migrated.errors[0].reason, { errors: migrated.errors });
                    return {
                        ...(sensitive ? { confirm: { summary: summaryOf({ losses }), bound: { start, result: config, steps, working: working.config } } } : {}),
                        perform: async () => changed(persisted(await write(() => publication.saveDraft({ ...request, config: migrated.value.config, expectedDraftVersion, origin: "migration" })))),
                    };
                }
            }
        }
        /** Answers with a challenge, or returns how to redeem the token the actor sent. */
        async function verify({ summary, bound }) {
            const confirming = (call) => guarded("confirmation", "authorize", call);
            const now = () => confirming(() => clock.now().getTime());
            const binding = await confirming(() => bindingHash({
                kind: "command", session: sessionKey, manifest, localRevision: working.localRevision,
                presented: { input, discard: envelope.discard === true, summary, bound },
            }));
            if (envelope.confirmation === undefined) {
                const at = await now();
                const confirmation = await confirming(() => tokens.issue(binding, ttlMs, at));
                return refuse("editor.confirmation-required", undefined, { confirmation, summary });
            }
            const token = envelope.confirmation;
            const checkedAt = await now();
            const checked = await confirming(() => tokens.check(token, binding, checkedAt));
            if (!checked.ok)
                return refuse(TOKEN_ERRORS[checked.failure]);
            return async () => {
                const redeemedAt = await now();
                return confirming(() => checked.redeem(redeemedAt));
            };
        }
        try {
            checkPreconditions();
            for (const action of actions)
                await authorize([action]);
            // From here on every answer may carry something that was read, refusals included, so the
            // policy is asked again last: right before the proof is spent, the write or the answer.
            const ready = await (async () => {
                const plan = await prepare();
                return { plan, redeem: plan.confirm && await verify(plan.confirm) };
            })().catch((error) => {
                if (error instanceof Refusal)
                    return error;
                throw error;
            });
            await authorize(actions);
            if (ready instanceof Refusal)
                throw ready;
            if (ready.redeem) {
                const spent = await ready.redeem();
                if (spent)
                    refuse(TOKEN_ERRORS[spent]);
                // A token replayed on a session created again must not discard work it never showed.
                if (isDirty(working) && envelope.discard !== true)
                    refuseUnsaved();
                await authorize(actions);
            }
            return await ready.plan.perform();
        }
        catch (error) {
            // Anything else unexpected comes from a malformed port answer; its message stays here.
            const { result } = error instanceof Refusal ? error : new Refusal(failure(command, "editor.infrastructure-failed", {
                source: "publication", phase: operation.writeDelivered ? "write" : "read",
            }));
            return { value: result, event: { outcome: "error", ...(result.ok ? {} : { reason: result.error.code }) } };
        }
    }
    async function runLeave(request, closes) {
        if (!isRecord(request) || !LEAVE_INTENTS.includes(request.intent))
            throw new TypeError("Invalid leave intent");
        const { intent, decision } = request;
        if (decision !== undefined && decision !== "cancel" && !(isRecord(decision) && typeof decision.confirmation === "string"))
            throw new TypeError("Invalid leave decision");
        if (decision === "cancel")
            return { value: deepFreeze({ status: "cancelled" }), event: { outcome: "cancelled" } };
        const dirty = isDirty(working);
        const allowed = {
            value: deepFreeze({ status: "allowed" }), event: { outcome: "allowed", discardedDirty: dirty }, ...(closes ? { change: { close: true } } : {}),
        };
        if (decision === undefined && !dirty && preferences.resolved.values.leaveWithUnsaved === "confirm")
            return allowed;
        // The host's own message stays here.
        const guarded = async (message, call) => {
            try {
                return await step(call);
            }
            catch {
                throw new TypeError(message);
            }
        };
        const now = () => guarded("Clock failure", () => clock.now().getTime());
        const confirming = (call) => guarded("Confirmation store failure", call);
        const changes = working.config === null ? [] : changesFor(working.baseline, working.config, manifest).changes ?? [];
        const leaving = deepFreeze({ intent, dirty, draftVersion: working.draft?.draftVersion ?? null, changes });
        const binding = await confirming(() => bindingHash({
            kind: "leave", session: sessionKey, manifest, localRevision: working.localRevision,
            presented: { leaving, head: working.head, config: working.config },
        }));
        if (decision === undefined) {
            const at = await now();
            const confirmation = await confirming(() => tokens.issue(binding, ttlMs, at));
            return { value: deepFreeze({ status: "confirmation-required", confirmation, state: leaving }), event: { outcome: "confirmation-required" } };
        }
        const at = await now();
        const checked = await confirming(() => tokens.check(decision.confirmation, binding, at));
        if (checked.ok) {
            const redeemedAt = await now();
            if (await confirming(() => checked.redeem(redeemedAt)) === null)
                return allowed;
        }
        return { value: deepFreeze({ status: "stale" }), event: { outcome: "stale" } };
    }
    function leave(name, request, closes) {
        // Disposing a session that already closed gracefully is what was asked for, also from the queue.
        const expired = (writeDelivered) => closes && closed === "graceful" ? deepFreeze({ status: "allowed" }) : expiredLeave(writeDelivered);
        return enqueue(name, expired, () => runLeave(request, closes));
    }
    /** Resolves the next preferences; only equal inputs keep the same snapshot and diagnostics without notifying. */
    function nextPreferences(next) {
        const merged = { ...preferences, ...next };
        const { user, systemReducedMotion, inheritedTheme } = merged;
        // Without a signal nothing is reduced, exactly as with `false`.
        const inputs = (from) => ({ user: from.user, reduced: from.systemReducedMotion === true, inheritedTheme: from.inheritedTheme });
        const unchanged = sameData(inputs(merged), inputs(preferences));
        if (unchanged) {
            return { value: deepFreeze({ ok: true, value: preferences.resolved, diagnostics: preferences.resolved.diagnostics }) };
        }
        const result = resolveEditorPreferences({ ...opened.preferenceSources, user, systemReducedMotion, inheritedTheme });
        if (!result.ok)
            return { value: result };
        const resolved = sameData(result.value, preferences.resolved) ? preferences.resolved : result.value;
        return { value: deepFreeze({ ok: true, value: resolved, diagnostics: resolved.diagnostics }), change: { preferences: { ...merged, resolved } } };
    }
    function dispose(options) {
        if (options?.forced === true) {
            const { reason } = options;
            if (reason === undefined || !FORCED_REASONS.includes(reason))
                throw new TypeError("Invalid forced dispose reason");
            if (closed !== "none")
                return;
            const running = current && !current.settled ? [current] : [];
            const interrupted = [...running, ...close("forced")];
            for (const operation of interrupted)
                answer(operation, operation.expired(operation.writeDelivered));
            for (const { name, startedAt: since } of interrupted) {
                if (name?.startsWith("session."))
                    report(name, { outcome: "expired" }, since ?? telemetryTime());
            }
            report("session.dispose", { outcome: "forced-dispose", reason, discardedDirty: isDirty(working) }, startedAt);
            return;
        }
        const confirmation = typeof options?.confirmation === "string" ? options.confirmation : undefined;
        return leave("session.dispose", { intent: "dispose", ...(confirmation === undefined ? {} : { decision: { confirmation } }) }, true);
    }
    return {
        manifest,
        async execute(command, input, envelope) {
            if (!isEditorCommand(command)) {
                return deepFreeze({ ok: false, command, error: { code: "editor.invalid-command", reason: { reason: "unknown-command" } } });
            }
            // Parsed now: the caller may change its objects while the command waits in the queue.
            const parsedEnvelope = ENVELOPE_SCHEMA.safeParse(envelope === undefined ? {} : envelope);
            const parsedInput = commandDefinition(command).input.safeParse(input);
            return enqueue(command, writeDelivered => expiredCommand(command, writeDelivered), async (operation) => {
                if (parsedEnvelope.success && parsedInput.success)
                    return runCommand(operation, command, parsedInput.data, parsedEnvelope.data);
                const { issues = [] } = (parsedEnvelope.error ?? (parsedInput.success ? {} : parsedInput.error));
                return { value: schemaFailure(command, issues), event: { outcome: "error", reason: "schema.invalid" } };
            });
        },
        state: () => state,
        preferences: () => preferences.resolved,
        toolCatalog: () => tools,
        async updatePreferences(patch) {
            const given = isRecord(patch) ? { ...patch } : patch;
            return enqueue(undefined, expiredPreferences, async (operation) => {
                const parsed = parseUserPatch(given, preferences.resolved.lockedOptions);
                if (!parsed.ok) {
                    const { option, reason } = parsed;
                    return { value: deepFreeze({ ok: false, error: { code: "editor.preferences-invalid", ...(option ? { option } : {}), reason } }) };
                }
                const user = deepFreeze({ ...preferences.user, ...parsed.patch });
                const completion = nextPreferences({ user });
                if (completion.value.ok && persistUser) {
                    await step(() => {
                        operation.writeDelivered = true;
                        return persistUser(user);
                    });
                }
                return completion;
            });
        },
        async updateSystemReducedMotion(reduced) {
            return enqueue(undefined, expiredPreferences, async () => {
                if (typeof reduced !== "boolean")
                    throw new TypeError("reduced must be a boolean");
                return nextPreferences({ systemReducedMotion: reduced });
            });
        },
        async updateInheritedTheme(theme) {
            return enqueue(undefined, expiredPreferences, async () => {
                if (theme !== null && theme !== "light" && theme !== "dark")
                    throw new TypeError("theme must be light, dark or null");
                return nextPreferences({ inheritedTheme: theme ?? undefined });
            });
        },
        async requestLeave(request) {
            return leave("session.requestLeave", isRecord(request) ? { ...request, ...(isRecord(request.decision) ? { decision: { ...request.decision } } : {}) } : request, false);
        },
        dispose: dispose,
        subscribe(listener) {
            if (closed !== "none")
                return () => { };
            const subscription = { listener };
            subscriptions.add(subscription);
            return () => { subscriptions.delete(subscription); };
        },
    };
}
