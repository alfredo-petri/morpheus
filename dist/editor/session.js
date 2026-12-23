import { diffDesign } from "../core/diff.js";
import { applyMigration, planMigration } from "../core/migrate.js";
import { deepFreeze, isRecord, own, sameData } from "../core/own.js";
import { applyPreset } from "../core/preset.js";
import { resolveDesign } from "../core/resolve.js";
import { capabilitiesSchema, configSchema, contextSchema, manifestSchema, parse } from "../core/schema.js";
import { checkStoredVersions } from "../core/versions.js";
import { ENVELOPE_SCHEMA, buildToolCatalog, commandDefinition, isEditorCommand, isSensitiveVariant, toolNameOf, variantConfigured, variantForInput, } from "./commands.js";
import { designOptions } from "./options.js";
import { extractValidUserLayer, resolveEditorPreferences, validateUserPatch } from "./preferences.js";
import { bindingHash, contentHash, createTokenAuthority, stableStringify, validateConfirmationSecret } from "./tokens.js";
const USER_EDITABLE_KEYS = [
    "locale", "theme", "motion", "editorDensity", "editorPanel", "previewTheme", "previewMotion",
    "previewDefaultWidth", "previewCompare", "historyDepth", "undoAfterSave", "leaveWithUnsaved",
];
const DISPLAY = {
    "design.options": "design_options",
    "design.state": "design_state",
    "design.compare": "design_compare",
    "design.revisions": "design_revisions",
    "design.revision": "design_revision",
    "design.setIdentity": "design_set_identity",
    "design.setPattern": "design_set_pattern",
    "design.setControl": "design_set_control",
    "design.setSection": "design_set_section",
    "design.reset": "design_reset",
    "design.undo": "design_undo",
    "design.redo": "design_redo",
    "design.reload": "design_reload",
    "design.save": "design_save",
    "design.applyPreset": "design_apply_preset",
    "design.publish": "design_publish",
    "design.restore": "design_restore",
    "design.migrate": "design_migrate",
};
function initError(code, reason) {
    return deepFreeze({ code, reason });
}
function expiredCommand(command, writeDelivered) {
    return deepFreeze({
        ok: false,
        command,
        error: { code: "editor.session-expired", reason: { writeDelivered } },
    });
}
function expiredPreferences(writeDelivered) {
    return deepFreeze({
        ok: false,
        error: { code: "editor.session-expired", reason: { writeDelivered } },
    });
}
function expiredLeave(writeDelivered) {
    return deepFreeze({ status: "expired", reason: { writeDelivered } });
}
function hybridUsedSources(active, config) {
    const used = new Set();
    for (const section of Object.values(active.sections))
        used.add(section.default.pattern);
    const chosen = own(config.preferences, active.id)?.sections;
    if (chosen)
        for (const choice of Object.values(chosen))
            if (choice.pattern !== undefined)
                used.add(choice.pattern);
    return used;
}
function addedEffective(path, after, active) {
    const root = path[0];
    if (root !== "preferences")
        return root === "identity" || root === "activePattern" || root === "patterns";
    const profile = path[1];
    if (profile === undefined || profile === after.activePattern || typeof profile !== "string")
        return true;
    if (active?.kind !== "hybrid" || !hybridUsedSources(active, after).has(profile))
        return false;
    if (path[2] !== "controls")
        return true;
    const controlId = path[3];
    if (controlId === undefined)
        return true;
    return !Object.hasOwn(active.controls, String(controlId));
}
function addedChanges(value, path = [], after, active) {
    if (isRecord(value)) {
        return Object.keys(value).sort().flatMap(key => addedChanges(value[key], [...path, key], after, active));
    }
    return [{
            path,
            kind: "added",
            after: structuredClone(value),
            effective: addedEffective(path, after, active),
        }];
}
function changesFor(before, after, manifest) {
    if (before === null) {
        const active = manifest.patterns.find(pattern => pattern.id === after.activePattern);
        return { changes: deepFreeze(addedChanges(after, [], after, active)) };
    }
    const diff = diffDesign(before, after, { manifest });
    if (diff.ok)
        return { changes: diff.value };
    const codes = diff.errors.map(error => error.code);
    const code = codes.includes("schema.unsupported-version")
        ? "schema.unsupported-version"
        : codes.includes("migration.required")
            ? "migration.required"
            : "publication.invalid";
    return { changesError: deepFreeze({ code, errors: structuredClone(diff.errors) }) };
}
export async function createEditorSession(ports) {
    // 1. Validate ports and static configuration before any port read.
    if (!isRecord(ports))
        throw initError("editor.config-invalid", { field: "ports" });
    const contextParsed = parse(contextSchema, ports.context, "context.invalid", ["context"]);
    if (!contextParsed.ok)
        throw initError("editor.config-invalid", { field: "context" });
    const manifestParsed = parse(manifestSchema, ports.manifest, "manifest.invalid", ["manifest"]);
    if (!manifestParsed.ok)
        throw initError("editor.config-invalid", { field: "manifest" });
    const capabilitiesParsed = parse(capabilitiesSchema, ports.capabilities, "capabilities.invalid", ["capabilities"]);
    if (!capabilitiesParsed.ok)
        throw initError("editor.config-invalid", { field: "capabilities" });
    if (typeof ports.actor !== "string" || ports.actor.length === 0)
        throw initError("editor.config-invalid", { field: "actor" });
    if (typeof ports.sessionId !== "string" || ports.sessionId.length === 0)
        throw initError("editor.config-invalid", { field: "sessionId" });
    if (!ports.publication || typeof ports.publication !== "object")
        throw initError("editor.config-invalid", { field: "publication" });
    if (!ports.policy || typeof ports.policy.authorize !== "function")
        throw initError("editor.config-invalid", { field: "policy" });
    if (!ports.clock || typeof ports.clock.now !== "function")
        throw initError("editor.config-invalid", { field: "clock" });
    if (ports.migrations !== undefined && (!isRecord(ports.migrations) || !Array.isArray(ports.migrations.patterns))) {
        throw initError("editor.config-invalid", { field: "migrations" });
    }
    if (ports.presets !== undefined && (!isRecord(ports.presets) || !Array.isArray(ports.presets.presets))) {
        throw initError("editor.config-invalid", { field: "presets" });
    }
    const trustedContext = deepFreeze({
        organization: contextParsed.data.organization,
        surface: contextParsed.data.surface,
    });
    const capabilities = deepFreeze(structuredClone(capabilitiesParsed.data));
    const manifest = ports.manifest;
    const actor = ports.actor;
    const sessionId = ports.sessionId;
    const sessionKey = { organization: trustedContext.organization, surface: trustedContext.surface, actor, sessionId };
    const publication = ports.publication;
    const policy = ports.policy;
    const clock = ports.clock;
    const presets = ports.presets ?? { presets: [] };
    const migrations = ports.migrations ?? { patterns: [] };
    // tools validation
    const knownTools = new Set(Object.values(DISPLAY));
    if (ports.tools !== undefined) {
        if (!isRecord(ports.tools))
            throw initError("editor.config-invalid", { field: "tools" });
        if (ports.tools.enabled !== undefined) {
            if (!Array.isArray(ports.tools.enabled) || ports.tools.enabled.some(name => typeof name !== "string" || !knownTools.has(name))) {
                throw initError("editor.config-invalid", { field: "tools" });
            }
        }
        if (ports.tools.sensitive !== undefined) {
            if (!isRecord(ports.tools.sensitive))
                throw initError("editor.config-invalid", { field: "tools" });
            const keys = new Set(["publish", "restoreReplace", "migrationLosses", "presetReplace"]);
            for (const [key, value] of Object.entries(ports.tools.sensitive)) {
                if (!keys.has(key) || typeof value !== "boolean")
                    throw initError("editor.config-invalid", { field: "tools" });
            }
        }
    }
    // confirmation validation
    let challengeMode = { mode: "session" };
    let ttlMs = 120_000;
    if (ports.confirmation !== undefined) {
        if (!isRecord(ports.confirmation))
            throw initError("editor.config-invalid", { field: "confirmation" });
        if (ports.confirmation.mode !== "session" && ports.confirmation.mode !== "hmac") {
            throw initError("editor.config-invalid", { field: "confirmation" });
        }
        if (ports.confirmation.ttlMs !== undefined) {
            if (typeof ports.confirmation.ttlMs !== "number" || !Number.isFinite(ports.confirmation.ttlMs) || !Number.isInteger(ports.confirmation.ttlMs) || ports.confirmation.ttlMs <= 0) {
                throw initError("editor.config-invalid", { field: "confirmation" });
            }
            ttlMs = ports.confirmation.ttlMs;
        }
        if (ports.confirmation.mode === "hmac") {
            const secret = validateConfirmationSecret(ports.confirmation.secret);
            const store = ports.confirmation.store;
            if (!secret.ok || !store || typeof store.consume !== "function") {
                throw initError("editor.config-invalid", { field: "confirmation" });
            }
            challengeMode = { mode: "hmac", secret: secret.bytes, store };
        }
    }
    // 2. Preferences (host layer invalid rejects the session).
    const preferenceInput = ports.preferences;
    const initialPreferences = resolveEditorPreferences({
        host: preferenceInput?.host,
        ...(preferenceInput?.organization === undefined ? {} : { organization: preferenceInput.organization }),
        ...(preferenceInput?.user === undefined ? {} : { user: preferenceInput.user }),
        ...(preferenceInput?.lockedOptions === undefined ? {} : { lockedOptions: preferenceInput.lockedOptions }),
        ...(preferenceInput?.catalogs === undefined ? {} : { catalogs: preferenceInput.catalogs }),
        ...(preferenceInput?.systemReducedMotion === undefined ? {} : { systemReducedMotion: preferenceInput.systemReducedMotion }),
        ...(preferenceInput?.inheritedTheme === undefined ? {} : { inheritedTheme: preferenceInput.inheritedTheme }),
        ...(ports.labels === undefined ? {} : { labels: ports.labels }),
    });
    if (!initialPreferences.ok) {
        if (initialPreferences.error.code === "editor.session-expired")
            throw initError("editor.preferences-invalid", { layer: "host" });
        throw initError("editor.preferences-invalid", {
            layer: "host",
            ...(initialPreferences.error.option ? { option: initialPreferences.error.option } : {}),
        });
    }
    let preferencesSnapshot = initialPreferences.value;
    const lockedPreferenceKeys = new Set(initialPreferences.value.lockedOptions);
    const validUser = extractValidUserLayer(preferenceInput?.user, initialPreferences.value.lockedOptions);
    const userLayerRecord = {};
    for (const key of USER_EDITABLE_KEYS) {
        if (lockedPreferenceKeys.has(key))
            continue;
        userLayerRecord[key] = initialPreferences.value.values[key];
    }
    for (const [key, value] of Object.entries(validUser)) {
        if (lockedPreferenceKeys.has(key))
            continue;
        userLayerRecord[key] = value;
    }
    let userLayer = deepFreeze(structuredClone(userLayerRecord));
    let systemReducedMotion = preferenceInput?.systemReducedMotion;
    let inheritedTheme = preferenceInput?.inheritedTheme;
    function recomputePreferences() {
        const result = resolveEditorPreferences({
            host: preferenceInput?.host,
            ...(preferenceInput?.organization === undefined ? {} : { organization: preferenceInput.organization }),
            user: userLayer,
            ...(preferenceInput?.lockedOptions === undefined ? {} : { lockedOptions: preferenceInput.lockedOptions }),
            ...(preferenceInput?.catalogs === undefined ? {} : { catalogs: preferenceInput.catalogs }),
            ...(systemReducedMotion === undefined ? {} : { systemReducedMotion }),
            ...(inheritedTheme === undefined ? {} : { inheritedTheme }),
            ...(ports.labels === undefined ? {} : { labels: ports.labels }),
        });
        if (result.ok)
            preferencesSnapshot = result.value;
        return result;
    }
    // 3. Static load authorization before any repository read.
    async function requireLoadPolicy(action) {
        let decision;
        try {
            decision = await policy.authorize({ action, context: trustedContext, actor });
        }
        catch {
            throw initError("editor.load-failed", { stage: "policy" });
        }
        if (decision?.allowed !== true)
            throw initError("publication.unauthorized", { action });
    }
    await requireLoadPolicy("draft.read");
    await requireLoadPolicy("published.read");
    async function loadRead(kind) {
        let result;
        try {
            result = kind === "draft"
                ? await publication.draft({ context: trustedContext, actor })
                : await publication.published({ context: trustedContext, actor });
        }
        catch {
            throw initError("editor.load-failed", { stage: kind, cause: "repository" });
        }
        if (!result.ok) {
            if (result.error.code === "publication.unauthorized") {
                const action = typeof result.error.reason.action === "string" ? result.error.reason.action : kind === "draft" ? "draft.read" : "published.read";
                throw initError("publication.unauthorized", { action });
            }
            if (result.error.code === "publication.context-mismatch") {
                throw initError("editor.load-failed", { stage: kind, cause: "publication.context-mismatch" });
            }
            if (result.error.code === "publication.invalid")
                throw initError("editor.config-invalid", { field: "publication" });
            throw initError("editor.load-failed", { stage: kind, cause: result.error.code });
        }
        return result.value;
    }
    const draftRead = await loadRead("draft");
    // Re-evaluate the load policy after the in-flight read; a revoked policy discards what was read.
    await requireLoadPolicy("draft.read");
    await requireLoadPolicy("published.read");
    const publishedRead = await loadRead("published");
    await requireLoadPolicy("draft.read");
    await requireLoadPolicy("published.read");
    const draftValue = draftRead;
    const headRevision = publishedRead;
    for (const [side, config] of [["draft", draftValue?.config], ["published", headRevision?.config]]) {
        if (config === undefined)
            continue;
        const versions = checkStoredVersions(config, manifest);
        if (versions.some(error => error.code === "schema.unsupported-version")) {
            throw initError("schema.unsupported-version", { side });
        }
    }
    function computeResolution(config) {
        const resolved = resolveDesign({ context: trustedContext, capabilities, manifest, config });
        return resolved.ok
            ? deepFreeze(structuredClone(resolved.value))
            : deepFreeze(structuredClone(resolved.errors));
    }
    function computePublished(revision) {
        return deepFreeze({
            revision: revision.number,
            config: deepFreeze(structuredClone(revision.config)),
            resolution: computeResolution(revision.config),
        });
    }
    // 4. Build the loaded state.
    let origin;
    let head = headRevision?.number ?? null;
    let draftDesc = null;
    let config;
    let baseline;
    let resolution;
    let published;
    let initialConfigValue = null;
    let initialResolution = null;
    if (draftValue?.state === "open") {
        origin = "draft";
        draftDesc = { draftVersion: draftValue.draftVersion, open: true };
        config = deepFreeze(structuredClone(draftValue.config));
        baseline = config;
        resolution = computeResolution(config);
        published = headRevision ? computePublished(headRevision) : null;
    }
    else if (headRevision) {
        origin = "head";
        draftDesc = draftValue ? { draftVersion: draftValue.draftVersion, open: false } : null;
        config = deepFreeze(structuredClone(headRevision.config));
        baseline = config;
        resolution = computeResolution(config);
        published = computePublished(headRevision);
    }
    else if (draftValue) {
        origin = "head";
        draftDesc = { draftVersion: draftValue.draftVersion, open: false };
        config = deepFreeze(structuredClone(draftValue.config));
        baseline = config;
        resolution = computeResolution(config);
        published = null;
    }
    else {
        origin = "empty";
        draftDesc = null;
        published = null;
        head = null;
        if (ports.initialConfig !== undefined) {
            const resolved = resolveDesign({ context: trustedContext, capabilities, manifest, config: ports.initialConfig });
            if (!resolved.ok) {
                throw initError("editor.config-invalid", { field: "initialConfig", errors: deepFreeze(structuredClone(resolved.errors)) });
            }
            const parsed = parse(configSchema, ports.initialConfig, "schema.invalid");
            if (!parsed.ok) {
                throw initError("editor.config-invalid", { field: "initialConfig", errors: deepFreeze(structuredClone(parsed.errors)) });
            }
            initialConfigValue = deepFreeze(structuredClone(parsed.data));
            initialResolution = deepFreeze(structuredClone(resolved.value));
            config = initialConfigValue;
            baseline = null;
            resolution = initialResolution;
        }
        else {
            config = null;
            baseline = null;
            resolution = null;
        }
    }
    let baselineResolution = baseline !== null ? resolution : null;
    const undoStack = [];
    const redoStack = [];
    let localRevision = 0;
    let manifestSerialized = stableStringify(manifest);
    function dirtyNow() {
        if (config === null)
            return false;
        if (baseline === null)
            return true;
        return !sameData(config, baseline);
    }
    let stateSnapshot;
    function buildStateSnapshot(notify) {
        stateSnapshot = deepFreeze({
            loaded: true,
            origin,
            head,
            draft: draftDesc ? { draftVersion: draftDesc.draftVersion, open: draftDesc.open } : null,
            config,
            baseline,
            resolution,
            published,
            dirty: dirtyNow(),
            localRevision,
            canUndo: undoStack.length > 0,
            canRedo: redoStack.length > 0,
        });
        if (notify)
            notifyListeners();
        return stateSnapshot;
    }
    buildStateSnapshot(false);
    function syncManifest() {
        const serialized = stableStringify(manifest);
        if (serialized === manifestSerialized)
            return false;
        manifestSerialized = serialized;
        if (config === null)
            return false;
        resolution = computeResolution(config);
        if (baseline !== null)
            baselineResolution = computeResolution(baseline);
        if (published !== null) {
            published = deepFreeze({
                revision: published.revision,
                config: published.config,
                resolution: computeResolution(published.config),
            });
        }
        if (initialConfigValue !== null)
            initialResolution = computeResolution(initialConfigValue);
        for (const entry of undoStack)
            entry.resolution = computeResolution(entry.config);
        for (const entry of redoStack)
            entry.resolution = computeResolution(entry.config);
        buildStateSnapshot(false);
        return true;
    }
    function refreshManifest() {
        if (syncManifest() && isLive())
            notifyListeners();
    }
    const toolCatalogSnapshot = deepFreeze(buildToolCatalog(ports.tools));
    // Session lifecycle and queue.
    let closed = "none";
    const listeners = new Set();
    const queue = [];
    let currentTask = null;
    let pumping = false;
    const tokenAuthority = createTokenAuthority();
    const startTime = readClockTime(clock, ports.telemetry !== undefined);
    function isLive() {
        return closed === "none";
    }
    function readClockTime(source, enabled) {
        if (!enabled)
            return null;
        try {
            return source.now().getTime();
        }
        catch {
            return null;
        }
    }
    function notifyListeners() {
        if (closed !== "none")
            return;
        const event = deepFreeze({ state: stateSnapshot, preferences: preferencesSnapshot });
        for (const listener of [...listeners]) {
            try {
                listener(event);
            }
            catch {
                // A host listener failure must not break the session queue.
            }
        }
    }
    function emitTelemetry(event, startedAt) {
        if (!ports.telemetry || startedAt === null)
            return;
        try {
            const now = clock.now().getTime();
            const durationMs = Math.max(0, now - startedAt);
            ports.telemetry(deepFreeze({
                command: event.command,
                outcome: event.outcome,
                durationMs,
                ...(event.reason === undefined ? {} : { reason: event.reason }),
                ...(event.discardedDirty === undefined ? {} : { discardedDirty: event.discardedDirty }),
            }));
        }
        catch {
            // Telemetry is best effort, including its clock and host callback.
        }
    }
    function settleValue(task, value) {
        if (task.settled)
            return;
        task.settled = true;
        task.resolve(value);
    }
    function settleError(task, error) {
        if (task.settled)
            return;
        task.settled = true;
        task.reject(error);
    }
    function closeGracefully(remaining = []) {
        closed = "graceful";
        listeners.clear();
        queue.length = 0;
        for (const task of remaining)
            settleValue(task, task.makeExpired(false));
    }
    async function pump() {
        if (pumping)
            return;
        pumping = true;
        try {
            while (closed === "none" && queue.length > 0) {
                const task = queue.shift();
                currentTask = task;
                try {
                    const result = await task.run(task);
                    if (!task.settled) {
                        if (closed === "none") {
                            settleValue(task, result);
                            if (task.closeGraceful) {
                                const remaining = [...queue];
                                queue.length = 0;
                                closeGracefully(remaining);
                            }
                        }
                        else {
                            settleValue(task, task.makeExpired(task.writeDelivered));
                        }
                    }
                }
                catch (error) {
                    if (!task.settled) {
                        if (closed === "none")
                            settleError(task, error);
                        else
                            settleValue(task, task.makeExpired(task.writeDelivered));
                    }
                }
                currentTask = null;
            }
        }
        finally {
            pumping = false;
        }
    }
    function enqueue(makeExpired, run) {
        if (closed !== "none")
            return Promise.resolve(makeExpired(false));
        return new Promise((resolve, reject) => {
            const task = {
                run: run,
                makeExpired: makeExpired,
                resolve: resolve,
                reject,
                settled: false,
                writeDelivered: false,
            };
            queue.push(task);
            void pump();
        });
    }
    function authorizeActions(command, actions, task) {
        return (async () => {
            for (const action of actions) {
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                let decision;
                try {
                    decision = await policy.authorize({ action, context: trustedContext, actor });
                }
                catch {
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    return commandFailure(command, "editor.infrastructure-failed", { source: "policy", phase: "authorize" });
                }
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (decision?.allowed !== true)
                    return commandFailure(command, "publication.unauthorized", { action });
            }
            return null;
        })();
    }
    function commandFailure(command, code, reason, extra) {
        const error = { code };
        if (reason !== undefined)
            error.reason = reason;
        if (extra?.errors !== undefined)
            error.errors = deepFreeze(structuredClone(extra.errors));
        if (extra?.confirmation !== undefined)
            error.confirmation = extra.confirmation;
        if (extra?.summary !== undefined)
            error.summary = extra.summary;
        return deepFreeze({ ok: false, command, error });
    }
    function commandSuccess(command, value) {
        return deepFreeze({ ok: true, command, value });
    }
    function schemaFailure(command, issues) {
        const errors = issues.map(issue => ({
            code: "schema.invalid",
            path: (issue.path ?? []).map(part => (typeof part === "symbol" ? String(part) : typeof part === "number" ? part : String(part))),
            reason: { issue: issue.code ?? "invalid" },
        }));
        if (errors.length === 0)
            errors.push({ code: "schema.invalid", path: [], reason: { issue: "invalid" } });
        return commandFailure(command, "schema.invalid", errors[0].reason, { errors });
    }
    function invalidCommand(command, why) {
        return commandFailure(command, "editor.invalid-command", { reason: why });
    }
    async function checkConfirmation(command, input, bindingState, summary, envelope, task, presented) {
        const manifestDigest = await contentHash(manifest);
        const summaryDigest = await contentHash(summary);
        const presentedDigest = presented === undefined ? undefined : await contentHash(presented);
        const binding = await bindingHash({
            kind: "command",
            sessionKey,
            command,
            input: { input, discard: envelope.discard === true },
            state: {
                ...bindingState,
                manifest: manifestDigest,
                summary: summaryDigest,
                ...(presentedDigest === undefined ? {} : { presented: presentedDigest }),
            },
            localRevision,
        });
        if (!isLive())
            return { kind: "result", result: expiredCommand(command, task.writeDelivered) };
        if (envelope.confirmation === undefined) {
            try {
                const now = clock.now().getTime();
                const challenge = await tokenAuthority.create(challengeMode, binding, ttlMs, now);
                if (!isLive())
                    return { kind: "result", result: expiredCommand(command, task.writeDelivered) };
                return {
                    kind: "result",
                    result: commandFailure(command, "editor.confirmation-required", undefined, { confirmation: challenge.token, summary }),
                };
            }
            catch {
                return { kind: "result", result: commandFailure(command, "editor.infrastructure-failed", { source: "confirmation", phase: "authorize" }) };
            }
        }
        if (!isLive())
            return { kind: "result", result: expiredCommand(command, task.writeDelivered) };
        let consumed;
        try {
            const now = clock.now().getTime();
            consumed = await tokenAuthority.consume(challengeMode, envelope.confirmation, binding, now);
        }
        catch {
            return { kind: "result", result: commandFailure(command, "editor.infrastructure-failed", { source: "confirmation", phase: "authorize" }) };
        }
        if (!isLive())
            return { kind: "result", result: expiredCommand(command, task.writeDelivered) };
        if (!consumed.ok) {
            const code = consumed.failure === "expired"
                ? "editor.confirmation-expired"
                : consumed.failure === "reused"
                    ? "editor.confirmation-reused"
                    : "editor.confirmation-stale";
            return { kind: "result", result: commandFailure(command, code) };
        }
        return { kind: "proceed" };
    }
    async function publicationCall(command, task, phase, call) {
        if (!isLive())
            return { kind: "closed" };
        if (phase === "write")
            task.writeDelivered = true;
        try {
            const value = await call();
            if (!isLive())
                return { kind: "closed" };
            return { kind: "value", value };
        }
        catch {
            if (!isLive())
                return { kind: "closed" };
            return { kind: "failure", result: commandFailure(command, "editor.infrastructure-failed", { source: "publication", phase }) };
        }
    }
    function publicationFailure(command, error) {
        return commandFailure(command, error.code, error.reason, error.errors ? { errors: error.errors } : undefined);
    }
    function commitLocal(nextConfig, nextResolution) {
        const depth = preferencesSnapshot.values.historyDepth;
        undoStack.push({ config: config, resolution: resolution });
        if (undoStack.length > depth)
            undoStack.splice(0, undoStack.length - depth);
        redoStack.length = 0;
        config = nextConfig;
        resolution = nextResolution;
        localRevision++;
        return buildStateSnapshot(true);
    }
    function updatePersistedState(draft, options) {
        const nextConfig = deepFreeze(structuredClone(draft.config));
        const nextResolution = computeResolution(nextConfig);
        origin = "draft";
        draftDesc = { draftVersion: draft.draftVersion, open: true };
        config = nextConfig;
        baseline = nextConfig;
        baselineResolution = nextResolution;
        resolution = nextResolution;
        if (options.discardHistory) {
            undoStack.length = 0;
            redoStack.length = 0;
        }
        if (options.increment)
            localRevision++;
        return buildStateSnapshot(true);
    }
    async function issueSummary(command, loaded, before, after, extra) {
        const diff = changesFor(before, after, manifest);
        return deepFreeze({
            command,
            draftVersion: loaded.draftVersion,
            head: loaded.head,
            ...(extra?.losses ? { losses: structuredClone(extra.losses) } : diff.changes !== undefined ? { changes: diff.changes } : {}),
            ...(extra?.losses ? {} : diff.changesError ? { changesError: diff.changesError } : {}),
        });
    }
    async function executeTask(task, command, rawInput, rawEnvelope) {
        refreshManifest();
        const startedAt = readClockTime(clock, ports.telemetry !== undefined);
        const finish = (result) => {
            if (!isLive())
                return expiredCommand(command, task.writeDelivered);
            if (result.ok)
                emitTelemetry({ command, outcome: "ok" }, startedAt);
            else
                emitTelemetry({ command, outcome: "error", reason: result.error.code }, startedAt);
            return result;
        };
        if (!isLive())
            return expiredCommand(command, task.writeDelivered);
        const definition = commandDefinition(command);
        let envelope = {};
        if (rawEnvelope !== undefined) {
            const parsedEnvelope = ENVELOPE_SCHEMA.safeParse(rawEnvelope);
            if (!parsedEnvelope.success)
                return finish(schemaFailure(command, parsedEnvelope.error.issues));
            envelope = parsedEnvelope.data;
        }
        const parsedInput = definition.input.safeParse(rawInput);
        if (!parsedInput.success) {
            const issues = parsedInput.error.issues ?? [];
            return finish(schemaFailure(command, issues));
        }
        const input = parsedInput.data;
        const discardCommands = new Set(["design.reload", "design.applyPreset", "design.restore", "design.migrate"]);
        if (envelope.discard !== undefined && !discardCommands.has(command)) {
            return finish(invalidCommand(command, "discard-not-allowed"));
        }
        const missingConfig = () => commandFailure(command, "editor.config-invalid", {}, { errors: [] });
        const needsConfig = command === "design.setIdentity" || command === "design.setPattern"
            || command === "design.setControl" || command === "design.setSection"
            || command === "design.save" || command === "design.publish";
        if (needsConfig && config === null)
            return finish(missingConfig());
        if ((command === "design.save" || command === "design.publish") && config !== null && Array.isArray(resolution)) {
            return finish(commandFailure(command, "editor.config-invalid", resolution[0]?.reason ?? {}, { errors: resolution }));
        }
        // Static tool availability precedes unsaved-changes and draft-existence guards.
        if (command !== "design.migrate") {
            const variant = variantForInput(command, input);
            if (!variantConfigured(toolCatalogSnapshot, command, variant)) {
                return finish(commandFailure(command, "editor.action-disabled"));
            }
            if (envelope.confirmation !== undefined && !isSensitiveVariant(command, variant)) {
                return finish(invalidCommand(command, "confirmation-not-allowed"));
            }
        }
        // Unsaved-changes guards happen without reading or writing. A publish carrying a
        // confirmation token must reach token validation so a local edit reports confirmation-stale.
        if (command === "design.publish" && dirtyNow() && envelope.confirmation === undefined) {
            return finish(commandFailure(command, "editor.unsaved-changes", { draftVersion: draftDesc?.draftVersion ?? null }));
        }
        if (discardCommands.has(command) && dirtyNow() && envelope.discard !== true) {
            return finish(commandFailure(command, "editor.unsaved-changes", { draftVersion: draftDesc?.draftVersion ?? null }));
        }
        if (command === "design.publish" && (!draftDesc || !draftDesc.open)) {
            return finish(commandFailure(command, "draft.not-found", {}));
        }
        if (command === "design.migrate") {
            const entry = toolCatalogSnapshot.entries.find(candidate => candidate.name === toolNameOf(command));
            if (!entry || entry.variants.every(variant => !variant.configured)) {
                return finish(commandFailure(command, "editor.action-disabled"));
            }
        }
        // Preauthorize every static action before any port read or effect.
        const denied = await authorizeActions(command, definition.actions, task);
        if (denied)
            return finish(denied);
        if (!isLive())
            return expiredCommand(command, task.writeDelivered);
        switch (command) {
            case "design.state":
                return finish(commandSuccess(command, stateSnapshot));
            case "design.options": {
                if (config === null)
                    return finish(missingConfig());
                if (Array.isArray(resolution)) {
                    return finish(commandFailure(command, "editor.config-invalid", resolution[0]?.reason ?? {}, { errors: resolution }));
                }
                const projected = designOptions({ context: trustedContext, capabilities, manifest, config });
                if (!projected.ok) {
                    return finish(commandFailure(command, "editor.config-invalid", projected.error.reason ?? {}, { errors: projected.error.errors }));
                }
                return finish(commandSuccess(command, projected.value));
            }
            case "design.reload": {
                const reconsult = await authorizeActions(command, definition.actions, task);
                if (reconsult)
                    return finish(reconsult);
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                const draftCall = await publicationCall(command, task, "read", () => publication.draft({ context: trustedContext, actor }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (draftCall.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (draftCall.kind === "failure")
                    return finish(draftCall.result);
                const draftResult = draftCall.value;
                if (!draftResult.ok)
                    return finish(publicationFailure(command, draftResult.error));
                const headCall = await publicationCall(command, task, "read", () => publication.published({ context: trustedContext, actor }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (headCall.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (headCall.kind === "failure")
                    return finish(headCall.result);
                const headResult = headCall.value;
                if (!headResult.ok)
                    return finish(publicationFailure(command, headResult.error));
                const nextDraft = draftResult.value;
                const nextHead = headResult.value;
                for (const [side, stored] of [["draft", nextDraft?.config], ["published", nextHead?.config]]) {
                    if (stored === undefined)
                        continue;
                    const versions = checkStoredVersions(stored, manifest);
                    if (versions.some(error => error.code === "schema.unsupported-version")) {
                        return finish(commandFailure(command, "schema.unsupported-version", {}, { errors: versions }));
                    }
                }
                if (nextDraft?.state === "open") {
                    origin = "draft";
                    draftDesc = { draftVersion: nextDraft.draftVersion, open: true };
                    config = deepFreeze(structuredClone(nextDraft.config));
                    baseline = config;
                    resolution = computeResolution(config);
                    baselineResolution = resolution;
                }
                else if (nextHead) {
                    origin = "head";
                    draftDesc = nextDraft ? { draftVersion: nextDraft.draftVersion, open: false } : null;
                    config = deepFreeze(structuredClone(nextHead.config));
                    baseline = config;
                    resolution = computeResolution(config);
                    baselineResolution = resolution;
                }
                else if (nextDraft) {
                    origin = "head";
                    draftDesc = { draftVersion: nextDraft.draftVersion, open: false };
                    config = deepFreeze(structuredClone(nextDraft.config));
                    baseline = config;
                    resolution = computeResolution(config);
                    baselineResolution = resolution;
                }
                else if (initialConfigValue !== null) {
                    origin = "empty";
                    draftDesc = null;
                    config = initialConfigValue;
                    baseline = null;
                    resolution = initialResolution;
                    baselineResolution = null;
                }
                else {
                    origin = "empty";
                    draftDesc = null;
                    config = null;
                    baseline = null;
                    resolution = null;
                    baselineResolution = null;
                }
                head = nextHead?.number ?? null;
                published = nextHead ? computePublished(nextHead) : null;
                undoStack.length = 0;
                redoStack.length = 0;
                localRevision++;
                return finish(commandSuccess(command, buildStateSnapshot(true)));
            }
            case "design.compare": {
                const reconsult = await authorizeActions(command, definition.actions, task);
                if (reconsult)
                    return finish(reconsult);
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                const compareInput = input;
                const call = await publicationCall(command, task, "read", () => publication.compare({ context: trustedContext, actor, from: compareInput.from, to: compareInput.to }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "failure")
                    return finish(call.result);
                if (!call.value.ok)
                    return finish(publicationFailure(command, call.value.error));
                return finish(commandSuccess(command, call.value.value));
            }
            case "design.revisions": {
                const reconsult = await authorizeActions(command, definition.actions, task);
                if (reconsult)
                    return finish(reconsult);
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                const pageInput = input;
                const call = await publicationCall(command, task, "read", () => publication.revisions({
                    context: trustedContext,
                    actor,
                    limit: pageInput.limit,
                    ...(pageInput.before === undefined ? {} : { before: pageInput.before }),
                }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "failure")
                    return finish(call.result);
                if (!call.value.ok)
                    return finish(publicationFailure(command, call.value.error));
                return finish(commandSuccess(command, call.value.value));
            }
            case "design.revision": {
                const reconsult = await authorizeActions(command, definition.actions, task);
                if (reconsult)
                    return finish(reconsult);
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                const revisionInput = input;
                const call = await publicationCall(command, task, "read", () => publication.revision({ context: trustedContext, actor, number: revisionInput.number }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "failure")
                    return finish(call.result);
                if (!call.value.ok)
                    return finish(publicationFailure(command, call.value.error));
                return finish(commandSuccess(command, call.value.value));
            }
            case "design.setIdentity":
            case "design.setPattern":
            case "design.setControl":
            case "design.setSection": {
                if (config === null)
                    return finish(missingConfig());
                const base = config;
                let candidate;
                if (command === "design.setIdentity") {
                    const setInput = input;
                    candidate = { ...structuredClone(base), identity: structuredClone(setInput.identity) };
                }
                else if (command === "design.setPattern") {
                    const setInput = input;
                    const targetPattern = manifest.patterns.find(pattern => pattern.id === setInput.pattern);
                    const registeredVersion = targetPattern?.version;
                    const storedVersion = own(base.patterns, setInput.pattern);
                    if (storedVersion !== undefined && storedVersion !== setInput.version && setInput.version === registeredVersion) {
                        const reason = { expected: registeredVersion, stored: storedVersion, issue: "migration-required" };
                        const error = { code: "pattern.version-mismatch", path: ["patterns", setInput.pattern], reason };
                        return finish(commandFailure(command, "pattern.version-mismatch", reason, { errors: [error] }));
                    }
                    const patterns = { ...base.patterns, [setInput.pattern]: setInput.version };
                    if (targetPattern?.kind === "hybrid") {
                        for (const sourceId of targetPattern.sources) {
                            if (own(patterns, sourceId) !== undefined)
                                continue;
                            const source = manifest.patterns.find(pattern => pattern.id === sourceId);
                            if (source)
                                patterns[sourceId] = source.version;
                        }
                    }
                    candidate = { ...structuredClone(base), activePattern: setInput.pattern, patterns };
                }
                else if (command === "design.setControl") {
                    const setInput = input;
                    candidate = structuredClone(base);
                    const preferences = { ...candidate.preferences };
                    const profile = { ...(own(preferences, base.activePattern) ?? {}) };
                    profile.controls = { ...(profile.controls ?? {}), [setInput.control]: setInput.value };
                    preferences[base.activePattern] = profile;
                    candidate = { ...candidate, preferences };
                }
                else {
                    const setInput = input;
                    candidate = structuredClone(base);
                    const preferences = { ...candidate.preferences };
                    const profile = { ...(own(preferences, base.activePattern) ?? {}) };
                    profile.sections = {
                        ...(profile.sections ?? {}),
                        [setInput.section]: {
                            variant: setInput.variant,
                            ...(setInput.pattern === undefined ? {} : { pattern: setInput.pattern }),
                        },
                    };
                    preferences[base.activePattern] = profile;
                    candidate = { ...candidate, preferences };
                }
                const resolved = resolveDesign({ context: trustedContext, capabilities, manifest, config: candidate });
                if (!resolved.ok) {
                    return finish(commandFailure(command, resolved.errors[0].code, resolved.errors[0].reason, { errors: resolved.errors }));
                }
                const nextConfig = deepFreeze(structuredClone(candidate));
                const nextResolution = deepFreeze(structuredClone(resolved.value));
                return finish(commandSuccess(command, commitLocal(nextConfig, nextResolution)));
            }
            case "design.reset": {
                const target = baseline !== null ? baseline : initialConfigValue;
                if (target === null)
                    return finish(commandSuccess(command, stateSnapshot));
                if (config !== null && sameData(config, target))
                    return finish(commandSuccess(command, stateSnapshot));
                if (config === null)
                    return finish(commandSuccess(command, stateSnapshot));
                const targetResolution = baseline !== null ? baselineResolution : initialResolution;
                if (targetResolution === null)
                    return finish(commandSuccess(command, stateSnapshot));
                const depth = preferencesSnapshot.values.historyDepth;
                undoStack.push({ config: config, resolution: resolution });
                if (undoStack.length > depth)
                    undoStack.splice(0, undoStack.length - depth);
                redoStack.length = 0;
                config = target;
                resolution = targetResolution;
                localRevision++;
                return finish(commandSuccess(command, buildStateSnapshot(true)));
            }
            case "design.undo":
            case "design.redo": {
                const source = command === "design.undo" ? undoStack : redoStack;
                const target = command === "design.undo" ? redoStack : undoStack;
                if (source.length === 0) {
                    return finish(commandFailure(command, command === "design.undo" ? "editor.nothing-to-undo" : "editor.nothing-to-redo"));
                }
                const entry = source.pop();
                target.push({ config: config, resolution: resolution });
                const depth = preferencesSnapshot.values.historyDepth;
                if (target.length > depth)
                    target.splice(0, target.length - depth);
                config = entry.config;
                resolution = entry.resolution;
                localRevision++;
                return finish(commandSuccess(command, buildStateSnapshot(true)));
            }
            case "design.save": {
                if (config === null)
                    return finish(missingConfig());
                if (Array.isArray(resolution)) {
                    return finish(commandFailure(command, "editor.config-invalid", resolution[0]?.reason ?? {}, { errors: resolution }));
                }
                const reconsult = await authorizeActions(command, definition.actions, task);
                if (reconsult)
                    return finish(reconsult);
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                const call = await publicationCall(command, task, "write", () => publication.saveDraft({
                    context: trustedContext,
                    actor,
                    config,
                    expectedDraftVersion: draftDesc?.draftVersion ?? null,
                }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "failure")
                    return finish(call.result);
                if (!call.value.ok)
                    return finish(publicationFailure(command, call.value.error));
                const saved = call.value.value;
                draftDesc = { draftVersion: saved.draftVersion, open: true };
                origin = "draft";
                baseline = deepFreeze(structuredClone(saved.config));
                baselineResolution = resolution;
                if (preferencesSnapshot.values.undoAfterSave === "clear") {
                    undoStack.length = 0;
                    redoStack.length = 0;
                }
                return finish(commandSuccess(command, buildStateSnapshot(true)));
            }
            case "design.publish": {
                if (config === null)
                    return finish(missingConfig());
                if (Array.isArray(resolution)) {
                    return finish(commandFailure(command, "editor.config-invalid", resolution[0]?.reason ?? {}, { errors: resolution }));
                }
                if (!draftDesc || !draftDesc.open)
                    return finish(commandFailure(command, "draft.not-found", {}));
                const expectedDraftVersion = draftDesc.draftVersion;
                const expectedHead = head;
                // Read the current persisted state; a stale session conflicts before a token is issued.
                const currentDraftCall = await publicationCall(command, task, "read", () => publication.draft({ context: trustedContext, actor }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (currentDraftCall.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (currentDraftCall.kind === "failure")
                    return finish(currentDraftCall.result);
                if (!currentDraftCall.value.ok)
                    return finish(publicationFailure(command, currentDraftCall.value.error));
                const currentDraft = currentDraftCall.value.value;
                const currentHeadCall = await publicationCall(command, task, "read", () => publication.published({ context: trustedContext, actor }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (currentHeadCall.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (currentHeadCall.kind === "failure")
                    return finish(currentHeadCall.result);
                if (!currentHeadCall.value.ok)
                    return finish(publicationFailure(command, currentHeadCall.value.error));
                const currentHead = currentHeadCall.value.value;
                const currentDraftVersion = currentDraft?.draftVersion ?? null;
                const currentHeadNumber = currentHead?.number ?? null;
                if (currentDraftVersion !== expectedDraftVersion || currentHeadNumber !== expectedHead) {
                    return finish(commandFailure(command, "publication.conflict", {
                        head: currentHeadNumber,
                        draftVersion: currentDraftVersion,
                    }));
                }
                if (!currentDraft || currentDraft.state !== "open")
                    return finish(commandFailure(command, "draft.not-found", {}));
                const beforeConfig = currentHead ? deepFreeze(structuredClone(currentHead.config)) : null;
                const afterConfig = deepFreeze(structuredClone(currentDraft.config));
                const summary = await issueSummary(command, { draftVersion: expectedDraftVersion, head: expectedHead }, beforeConfig, afterConfig);
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                const gate = await checkConfirmation(command, input, { draftVersion: expectedDraftVersion, head: expectedHead, config: baseline ?? config }, summary, envelope, task);
                if (gate.kind === "result")
                    return finish(gate.result);
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                // Re-check dirty state after consuming the token: a recreated dirty session with the
                // same sessionId and localRevision must never publish and erase local work.
                if (dirtyNow()) {
                    return finish(commandFailure(command, "editor.unsaved-changes", { draftVersion: draftDesc?.draftVersion ?? null }));
                }
                const reconsult = await authorizeActions(command, definition.actions, task);
                if (reconsult)
                    return finish(reconsult);
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                const call = await publicationCall(command, task, "write", () => publication.publish({
                    context: trustedContext,
                    actor,
                    capabilities,
                    expectedHead,
                    expectedDraftVersion,
                }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "failure")
                    return finish(call.result);
                if (!call.value.ok)
                    return finish(publicationFailure(command, call.value.error));
                const revision = call.value.value.revision;
                const publishedConfig = deepFreeze(structuredClone(revision.config));
                const publishedResolution = computeResolution(publishedConfig);
                origin = "head";
                head = revision.number;
                draftDesc = { draftVersion: expectedDraftVersion + 1, open: false };
                config = publishedConfig;
                baseline = publishedConfig;
                baselineResolution = publishedResolution;
                resolution = publishedResolution;
                published = deepFreeze({
                    revision: revision.number,
                    config: publishedConfig,
                    resolution: publishedResolution,
                });
                undoStack.length = 0;
                redoStack.length = 0;
                return finish(commandSuccess(command, buildStateSnapshot(true)));
            }
            case "design.applyPreset": {
                const presetInput = input;
                const variant = presetInput.mode === "replace" ? "replace" : "merge";
                const sensitive = variant === "replace";
                if (sensitive) {
                    const draftCall = await publicationCall(command, task, "read", () => publication.draft({ context: trustedContext, actor }));
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    if (draftCall.kind === "closed")
                        return expiredCommand(command, task.writeDelivered);
                    if (draftCall.kind === "failure")
                        return finish(draftCall.result);
                    if (!draftCall.value.ok)
                        return finish(publicationFailure(command, draftCall.value.error));
                    const currentDraft = draftCall.value.value;
                    const headCall = await publicationCall(command, task, "read", () => publication.published({ context: trustedContext, actor }));
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    if (headCall.kind === "closed")
                        return expiredCommand(command, task.writeDelivered);
                    if (headCall.kind === "failure")
                        return finish(headCall.result);
                    if (!headCall.value.ok)
                        return finish(publicationFailure(command, headCall.value.error));
                    const currentHead = headCall.value.value;
                    const expectedDraftVersion = draftDesc?.draftVersion ?? null;
                    const currentDraftVersion = currentDraft?.draftVersion ?? null;
                    if (currentDraftVersion !== expectedDraftVersion) {
                        return finish(commandFailure(command, "draft.conflict", { draftVersion: currentDraftVersion }));
                    }
                    const startConfig = currentDraft?.state === "open" ? currentDraft.config : currentHead?.config;
                    if (!startConfig)
                        return finish(commandFailure(command, "draft.not-found", {}));
                    const versions = checkStoredVersions(startConfig, manifest);
                    if (versions.length > 0) {
                        const newer = versions.some(error => error.code === "schema.unsupported-version");
                        return finish(commandFailure(command, newer ? "schema.unsupported-version" : "migration.required", {}, { errors: versions }));
                    }
                    const applied = applyPreset({
                        context: trustedContext,
                        capabilities,
                        manifest,
                        config: startConfig,
                        presets,
                        preset: presetInput.preset,
                        mode: presetInput.mode,
                    });
                    if (!applied.ok)
                        return finish(commandFailure(command, "publication.invalid", {}, { errors: applied.errors }));
                    const startFrozen = deepFreeze(structuredClone(startConfig));
                    const candidate = deepFreeze(structuredClone(applied.value.config));
                    const summary = await issueSummary(command, { draftVersion: expectedDraftVersion, head }, startFrozen, candidate);
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    const gate = await checkConfirmation(command, input, { draftVersion: expectedDraftVersion, head, config: { persisted: startFrozen, working: config } }, summary, envelope, task);
                    if (gate.kind === "result")
                        return finish(gate.result);
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    if (dirtyNow() && envelope.discard !== true) {
                        return finish(commandFailure(command, "editor.unsaved-changes", { draftVersion: draftDesc?.draftVersion ?? null }));
                    }
                    const reconsult = await authorizeActions(command, definition.actions, task);
                    if (reconsult)
                        return finish(reconsult);
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    const call = await publicationCall(command, task, "write", () => publication.applyPreset({
                        context: trustedContext,
                        actor,
                        capabilities,
                        preset: presetInput.preset,
                        mode: presetInput.mode,
                        expectedDraftVersion,
                    }));
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    if (call.kind === "closed")
                        return expiredCommand(command, task.writeDelivered);
                    if (call.kind === "failure")
                        return finish(call.result);
                    if (!call.value.ok)
                        return finish(publicationFailure(command, call.value.error));
                    return finish(commandSuccess(command, updatePersistedState(call.value.value, { discardHistory: true, increment: true })));
                }
                const reconsult = await authorizeActions(command, definition.actions, task);
                if (reconsult)
                    return finish(reconsult);
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                const call = await publicationCall(command, task, "write", () => publication.applyPreset({
                    context: trustedContext,
                    actor,
                    capabilities,
                    preset: presetInput.preset,
                    mode: presetInput.mode,
                    expectedDraftVersion: draftDesc?.draftVersion ?? null,
                }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "failure")
                    return finish(call.result);
                if (!call.value.ok)
                    return finish(publicationFailure(command, call.value.error));
                return finish(commandSuccess(command, updatePersistedState(call.value.value, { discardHistory: true, increment: true })));
            }
            case "design.restore": {
                const restoreInput = input;
                const replace = restoreInput.replace === true;
                if (replace) {
                    const revisionCall = await publicationCall(command, task, "read", () => publication.revision({ context: trustedContext, actor, number: restoreInput.revision }));
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    if (revisionCall.kind === "closed")
                        return expiredCommand(command, task.writeDelivered);
                    if (revisionCall.kind === "failure")
                        return finish(revisionCall.result);
                    if (!revisionCall.value.ok)
                        return finish(publicationFailure(command, revisionCall.value.error));
                    const revision = revisionCall.value.value;
                    const draftCall = await publicationCall(command, task, "read", () => publication.draft({ context: trustedContext, actor }));
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    if (draftCall.kind === "closed")
                        return expiredCommand(command, task.writeDelivered);
                    if (draftCall.kind === "failure")
                        return finish(draftCall.result);
                    if (!draftCall.value.ok)
                        return finish(publicationFailure(command, draftCall.value.error));
                    const currentDraft = draftCall.value.value;
                    const headCall = await publicationCall(command, task, "read", () => publication.published({ context: trustedContext, actor }));
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    if (headCall.kind === "closed")
                        return expiredCommand(command, task.writeDelivered);
                    if (headCall.kind === "failure")
                        return finish(headCall.result);
                    if (!headCall.value.ok)
                        return finish(publicationFailure(command, headCall.value.error));
                    const currentHead = headCall.value.value;
                    const expectedDraftVersion = draftDesc?.draftVersion ?? null;
                    const currentDraftVersion = currentDraft?.draftVersion ?? null;
                    if (currentDraftVersion !== expectedDraftVersion) {
                        return finish(commandFailure(command, "draft.conflict", { draftVersion: currentDraftVersion }));
                    }
                    const startConfig = currentDraft?.state === "open" ? currentDraft.config : currentHead?.config ?? null;
                    const startFrozen = startConfig ? deepFreeze(structuredClone(startConfig)) : null;
                    const sourceFrozen = deepFreeze(structuredClone(revision.config));
                    const summary = await issueSummary(command, { draftVersion: expectedDraftVersion, head }, startFrozen, sourceFrozen);
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    const gate = await checkConfirmation(command, input, { draftVersion: expectedDraftVersion, head, config: { persisted: startFrozen, working: config } }, summary, envelope, task);
                    if (gate.kind === "result")
                        return finish(gate.result);
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    if (dirtyNow() && envelope.discard !== true) {
                        return finish(commandFailure(command, "editor.unsaved-changes", { draftVersion: draftDesc?.draftVersion ?? null }));
                    }
                    const reconsult = await authorizeActions(command, definition.actions, task);
                    if (reconsult)
                        return finish(reconsult);
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    const call = await publicationCall(command, task, "write", () => publication.restore({
                        context: trustedContext,
                        actor,
                        revision: restoreInput.revision,
                        expectedDraftVersion,
                        replace: true,
                    }));
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    if (call.kind === "closed")
                        return expiredCommand(command, task.writeDelivered);
                    if (call.kind === "failure")
                        return finish(call.result);
                    if (!call.value.ok)
                        return finish(publicationFailure(command, call.value.error));
                    return finish(commandSuccess(command, updatePersistedState(call.value.value, { discardHistory: true, increment: true })));
                }
                const reconsult = await authorizeActions(command, definition.actions, task);
                if (reconsult)
                    return finish(reconsult);
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                const call = await publicationCall(command, task, "write", () => publication.restore({
                    context: trustedContext,
                    actor,
                    revision: restoreInput.revision,
                    expectedDraftVersion: draftDesc?.draftVersion ?? null,
                }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "failure")
                    return finish(call.result);
                if (!call.value.ok)
                    return finish(publicationFailure(command, call.value.error));
                return finish(commandSuccess(command, updatePersistedState(call.value.value, { discardHistory: true, increment: true })));
            }
            case "design.migrate": {
                const draftCall = await publicationCall(command, task, "read", () => publication.draft({ context: trustedContext, actor }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (draftCall.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (draftCall.kind === "failure")
                    return finish(draftCall.result);
                if (!draftCall.value.ok)
                    return finish(publicationFailure(command, draftCall.value.error));
                const currentDraft = draftCall.value.value;
                const headCall = await publicationCall(command, task, "read", () => publication.published({ context: trustedContext, actor }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (headCall.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (headCall.kind === "failure")
                    return finish(headCall.result);
                if (!headCall.value.ok)
                    return finish(publicationFailure(command, headCall.value.error));
                const currentHead = headCall.value.value;
                const startConfig = currentDraft?.state === "open" ? currentDraft.config : currentHead?.config;
                if (!startConfig)
                    return finish(commandFailure(command, "draft.not-found", {}));
                const startFrozen = deepFreeze(structuredClone(startConfig));
                const planned = planMigration({ config: startConfig, manifest, migrations });
                if (!planned.ok) {
                    const first = planned.errors[0];
                    return finish(commandFailure(command, first.code, first.reason, { errors: planned.errors }));
                }
                const losses = planned.value.losses;
                const sensitive = losses.length > 0;
                const variant = sensitive ? "withLosses" : "lossless";
                if (!variantConfigured(toolCatalogSnapshot, command, variant)) {
                    return finish(commandFailure(command, "editor.action-disabled"));
                }
                if (!sensitive && envelope.confirmation !== undefined) {
                    return finish(invalidCommand(command, "confirmation-not-allowed"));
                }
                if (planned.value.steps.length === 0) {
                    return finish(commandSuccess(command, stateSnapshot));
                }
                const expectedDraftVersion = draftDesc?.draftVersion ?? null;
                const currentDraftVersion = currentDraft?.draftVersion ?? null;
                if (sensitive && currentDraftVersion !== expectedDraftVersion) {
                    return finish(commandFailure(command, "draft.conflict", { draftVersion: currentDraftVersion }));
                }
                const migrated = applyMigration(planned.value, { losses });
                if (!migrated.ok) {
                    const first = migrated.errors[0];
                    return finish(commandFailure(command, first.code, first.reason, { errors: migrated.errors }));
                }
                if (sensitive) {
                    const summary = await issueSummary(command, { draftVersion: expectedDraftVersion, head }, startFrozen, migrated.value.config, { losses });
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    const gate = await checkConfirmation(command, input, { draftVersion: expectedDraftVersion, head, config: { persisted: startFrozen, working: config } }, summary, envelope, task, {
                        plan: planned.value.steps,
                        destination: migrated.value.config,
                        losses,
                    });
                    if (gate.kind === "result")
                        return finish(gate.result);
                    if (!isLive())
                        return expiredCommand(command, task.writeDelivered);
                    if (dirtyNow() && envelope.discard !== true) {
                        return finish(commandFailure(command, "editor.unsaved-changes", { draftVersion: draftDesc?.draftVersion ?? null }));
                    }
                }
                const reconsult = await authorizeActions(command, definition.actions, task);
                if (reconsult)
                    return finish(reconsult);
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                const call = await publicationCall(command, task, "write", () => publication.saveDraft({
                    context: trustedContext,
                    actor,
                    config: migrated.value.config,
                    expectedDraftVersion,
                    origin: "migration",
                }));
                if (!isLive())
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "closed")
                    return expiredCommand(command, task.writeDelivered);
                if (call.kind === "failure")
                    return finish(call.result);
                if (!call.value.ok)
                    return finish(publicationFailure(command, call.value.error));
                return finish(commandSuccess(command, updatePersistedState(call.value.value, { discardHistory: true, increment: true })));
            }
        }
        return finish(invalidCommand(command, "unknown-command"));
    }
    async function executeKnown(command, input, envelope) {
        return enqueue(writeDelivered => expiredCommand(command, writeDelivered), task => executeTask(task, command, input, envelope));
    }
    function leaveClockNow() {
        try {
            return clock.now().getTime();
        }
        catch {
            throw new TypeError("Clock failure");
        }
    }
    async function leaveOperation(task, request, kind) {
        refreshManifest();
        const startedAt = readClockTime(clock, ports.telemetry !== undefined);
        if (!isLive())
            return expiredLeave(task.writeDelivered);
        if (!isRecord(request) || !["navigate", "reload", "switch-session", "close", "dispose"].includes(request.intent)) {
            throw new TypeError("Invalid leave intent");
        }
        if (request.decision !== undefined && request.decision !== "cancel" && !(isRecord(request.decision) && typeof request.decision.confirmation === "string")) {
            throw new TypeError("Invalid leave decision");
        }
        const pref = preferencesSnapshot.values.leaveWithUnsaved;
        const dirty = dirtyNow();
        const needsConfirmation = pref === "always-confirm" || dirty;
        const record = (outcome, discardedDirty) => {
            if (isLive() || task.closeGraceful)
                emitTelemetry({ command: kind === "dispose" ? "session.dispose" : "session.requestLeave", outcome, ...(discardedDirty === undefined ? {} : { discardedDirty }) }, startedAt);
        };
        if (request.decision === "cancel") {
            record("cancelled");
            return deepFreeze({ status: "cancelled" });
        }
        const leaveChanges = config === null ? [] : changesFor(baseline, config, manifest).changes ?? [];
        const stateForLeave = {
            intent: request.intent,
            dirty,
            draftVersion: draftDesc?.draftVersion ?? null,
            changes: leaveChanges,
        };
        const leaveManifestDigest = await contentHash(manifest);
        const leaveSummaryDigest = await contentHash(stateForLeave);
        const binding = await bindingHash({
            kind: "leave",
            sessionKey,
            intent: request.intent,
            state: {
                draftVersion: stateForLeave.draftVersion,
                head,
                config,
                manifest: leaveManifestDigest,
                summary: leaveSummaryDigest,
            },
            localRevision,
        });
        if (!isLive())
            return expiredLeave(task.writeDelivered);
        if (isRecord(request.decision) && typeof request.decision.confirmation === "string") {
            const now = leaveClockNow();
            let consumed;
            try {
                consumed = await tokenAuthority.consume(challengeMode, request.decision.confirmation, binding, now);
            }
            catch {
                throw new TypeError("Confirmation store failure");
            }
            if (!isLive())
                return expiredLeave(task.writeDelivered);
            if (!consumed.ok) {
                record("stale");
                return deepFreeze({ status: "stale" });
            }
            record("allowed", dirty);
            if (kind === "dispose")
                task.closeGraceful = true;
            return deepFreeze({ status: "allowed" });
        }
        if (!needsConfirmation) {
            record("allowed", false);
            if (kind === "dispose")
                task.closeGraceful = true;
            return deepFreeze({ status: "allowed" });
        }
        const now = leaveClockNow();
        let challenge;
        try {
            challenge = await tokenAuthority.create(challengeMode, binding, ttlMs, now);
        }
        catch {
            throw new TypeError("Confirmation store failure");
        }
        if (!isLive())
            return expiredLeave(task.writeDelivered);
        record("confirmation-required");
        return deepFreeze({
            status: "confirmation-required",
            confirmation: challenge.token,
            state: stateForLeave,
        });
    }
    const disposeImpl = (options) => {
        if (isRecord(options) && options.forced === true) {
            const forcedOptions = options;
            if (!["logout", "revocation", "shutdown"].includes(forcedOptions.reason))
                throw new TypeError("Invalid forced dispose reason");
            if (closed !== "none")
                return;
            closed = "forced";
            const pending = [...queue];
            queue.length = 0;
            if (currentTask && !currentTask.settled)
                pending.push(currentTask);
            for (const task of pending)
                settleValue(task, task.makeExpired(task.writeDelivered));
            listeners.clear();
            emitTelemetry({ command: "session.dispose", outcome: "forced-dispose", reason: forcedOptions.reason, discardedDirty: dirtyNow() }, startTime);
            return;
        }
        if (closed === "graceful")
            return Promise.resolve(deepFreeze({ status: "allowed" }));
        if (closed === "forced")
            return Promise.resolve(expiredLeave(false));
        const confirmation = isRecord(options) && typeof options.confirmation === "string" ? options.confirmation : undefined;
        const request = {
            intent: "dispose",
            ...(confirmation === undefined ? {} : { decision: { confirmation } }),
        };
        return enqueue(writeDelivered => expiredLeave(writeDelivered), task => leaveOperation(task, request, "dispose"));
    };
    const session = {
        async execute(command, input, envelope) {
            if (!isEditorCommand(command)) {
                return deepFreeze({
                    ok: false,
                    command,
                    error: { code: "editor.invalid-command", reason: { reason: "unknown-command" } },
                });
            }
            return executeKnown(command, input, envelope);
        },
        state() {
            if (closed === "none")
                syncManifest();
            return stateSnapshot;
        },
        preferences() {
            return preferencesSnapshot;
        },
        async updatePreferences(patch) {
            return enqueue(writeDelivered => expiredPreferences(writeDelivered), async (task) => {
                if (!isLive())
                    return expiredPreferences(task.writeDelivered);
                refreshManifest();
                const validation = validateUserPatch(patch, {
                    host: preferenceInput?.host,
                    ...(preferenceInput?.organization === undefined ? {} : { organization: preferenceInput.organization }),
                    user: userLayer,
                    ...(preferenceInput?.lockedOptions === undefined ? {} : { lockedOptions: preferenceInput.lockedOptions }),
                    ...(preferenceInput?.catalogs === undefined ? {} : { catalogs: preferenceInput.catalogs }),
                    ...(systemReducedMotion === undefined ? {} : { systemReducedMotion }),
                    ...(inheritedTheme === undefined ? {} : { inheritedTheme }),
                    ...(ports.labels === undefined ? {} : { labels: ports.labels }),
                });
                if (!validation.ok) {
                    return deepFreeze({
                        ok: false,
                        error: {
                            code: "editor.preferences-invalid",
                            ...(validation.option ? { option: validation.option } : {}),
                            reason: validation.reason,
                        },
                    });
                }
                const persistUser = preferenceInput?.persistUser;
                if (persistUser) {
                    if (!isLive())
                        return expiredPreferences(task.writeDelivered);
                    task.writeDelivered = true;
                    try {
                        await persistUser(validation.user);
                    }
                    catch (error) {
                        if (!isLive())
                            return expiredPreferences(task.writeDelivered);
                        throw error;
                    }
                    if (!isLive())
                        return expiredPreferences(task.writeDelivered);
                }
                userLayer = validation.user;
                const resolved = recomputePreferences();
                if (!resolved.ok) {
                    if (resolved.error.code === "editor.session-expired")
                        return deepFreeze({ ok: false, error: resolved.error });
                    return deepFreeze({
                        ok: false,
                        error: { code: "editor.preferences-invalid", ...(resolved.error.option ? { option: resolved.error.option } : {}), reason: resolved.error.reason },
                    });
                }
                notifyListeners();
                return deepFreeze({ ok: true, value: resolved.value, diagnostics: resolved.diagnostics });
            });
        },
        async updateSystemReducedMotion(reduced) {
            return enqueue(writeDelivered => expiredPreferences(writeDelivered), async (task) => {
                if (!isLive())
                    return expiredPreferences(task.writeDelivered);
                refreshManifest();
                if (typeof reduced !== "boolean")
                    throw new TypeError("reduced must be a boolean");
                systemReducedMotion = reduced;
                const resolved = recomputePreferences();
                if (!resolved.ok) {
                    if (resolved.error.code === "editor.session-expired")
                        return deepFreeze({ ok: false, error: resolved.error });
                    return deepFreeze({ ok: false, error: { code: "editor.preferences-invalid", ...(resolved.error.option ? { option: resolved.error.option } : {}), reason: resolved.error.reason } });
                }
                notifyListeners();
                return deepFreeze({ ok: true, value: resolved.value, diagnostics: resolved.diagnostics });
            });
        },
        async updateInheritedTheme(theme) {
            return enqueue(writeDelivered => expiredPreferences(writeDelivered), async (task) => {
                if (!isLive())
                    return expiredPreferences(task.writeDelivered);
                refreshManifest();
                if (theme !== null && theme !== "light" && theme !== "dark")
                    throw new TypeError("theme must be light, dark or null");
                inheritedTheme = theme ?? undefined;
                const resolved = recomputePreferences();
                if (!resolved.ok) {
                    if (resolved.error.code === "editor.session-expired")
                        return deepFreeze({ ok: false, error: resolved.error });
                    return deepFreeze({ ok: false, error: { code: "editor.preferences-invalid", ...(resolved.error.option ? { option: resolved.error.option } : {}), reason: resolved.error.reason } });
                }
                notifyListeners();
                return deepFreeze({ ok: true, value: resolved.value, diagnostics: resolved.diagnostics });
            });
        },
        toolCatalog() {
            return toolCatalogSnapshot;
        },
        async requestLeave(request) {
            return enqueue(writeDelivered => expiredLeave(writeDelivered), task => leaveOperation(task, request, "leave"));
        },
        dispose: disposeImpl,
        subscribe(listener) {
            if (closed !== "none")
                return () => { };
            listeners.add(listener);
            let active = true;
            return () => {
                if (!active)
                    return;
                active = false;
                listeners.delete(listener);
            };
        },
    };
    return session;
}
