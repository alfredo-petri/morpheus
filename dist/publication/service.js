import { diffDesign } from "../core/diff.js";
import { applyPreset } from "../core/preset.js";
import { deepFreeze, sameData } from "../core/own.js";
import { resolveDesign } from "../core/resolve.js";
import { configSchema, contextSchema, MAX_PAGE, pageSchema, parse } from "../core/schema.js";
import { checkStoredVersions } from "../core/versions.js";
/** Raised when the repository returns data of another organization or surface. */
class ContextMismatch extends Error {
}
function fail(code, reason = {}, errors) {
    return { ok: false, error: deepFreeze({ code, reason, ...(errors ? { errors: structuredClone(errors) } : {}) }) };
}
function versionFailure(errors) {
    const newer = errors.some(error => error.code === "schema.unsupported-version");
    return fail(newer ? "schema.unsupported-version" : "migration.required", {}, errors);
}
/**
 * Publication service over the host ports. Every call validates the trusted context and asks the
 * policy before reading data; conflicts are explicit and never resolved silently.
 */
export function createDesignPublication(ports) {
    const { repository, policy, clock, events, manifest } = ports;
    const presets = ports.presets ?? { presets: [] };
    const trusted = (context) => ({ organization: context.organization, surface: context.surface });
    const can = async (action, context, actor) => (await policy.authorize({ action, context: trusted(context), actor })).allowed === true;
    /** Validates the context and authorizes; returns a failure or the trusted context. */
    async function begin(action, context, actor) {
        const parsed = parse(contextSchema, context, "context.invalid", ["context"]);
        if (!parsed.ok)
            return fail("publication.invalid", {}, parsed.errors);
        if (!(await can(action, parsed.data, actor)))
            return fail("publication.unauthorized", { action });
        return parsed.data;
    }
    function owned(context, value) {
        if (value && (value.context.organization !== context.organization || value.context.surface !== context.surface)) {
            throw new ContextMismatch();
        }
        return value;
    }
    async function guard(run) {
        try {
            return await run();
        }
        catch (error) {
            if (error instanceof ContextMismatch)
                return fail("publication.context-mismatch");
            throw error;
        }
    }
    async function draftConflict(context, actor, conflict, proposed) {
        const reason = { draftVersion: conflict.draftVersion };
        if (proposed && await can("draft.read", context, actor)) {
            const current = owned(context, await repository.draft(context));
            const changes = current && diffDesign(current.config, proposed);
            if (changes?.ok)
                reason.changes = changes.value;
        }
        return fail("draft.conflict", reason);
    }
    async function publicationConflict(context, actor, expectedHead, conflict) {
        const reason = { head: conflict.head, draftVersion: conflict.draftVersion };
        if (expectedHead !== null && conflict.head !== null && await can("revision.read", context, actor)) {
            if (expectedHead === conflict.head)
                reason.published = [];
            else {
                const before = owned(context, await repository.revision(context, expectedHead));
                const after = owned(context, await repository.revision(context, conflict.head));
                const changes = before && after && diffDesign(before.config, after.config);
                if (changes?.ok)
                    reason.published = changes.value;
            }
        }
        return fail("publication.conflict", reason);
    }
    async function deliver(event) {
        try {
            await events.deliver(structuredClone(event));
            await repository.markDelivered({ organization: event.organization, surface: event.surface, revision: event.revision });
            return "delivered";
        }
        catch {
            return "pending";
        }
    }
    function storedConfig(context, config) {
        const versions = checkStoredVersions(config, manifest);
        if (versions.length > 0)
            return versionFailure(versions);
        const parsed = parse(configSchema, config, "schema.invalid");
        if (!parsed.ok)
            return fail("publication.invalid", {}, parsed.errors);
        const fields = ["organization", "surface"].filter(field => parsed.data.context[field] !== context[field]);
        if (fields.length > 0)
            return fail("publication.invalid", {}, [{ code: "context.mismatch", path: ["context"], reason: { fields } }]);
        return parsed.data;
    }
    /** A preset result computed by the caller passes the same validation as one computed here. */
    function givenResult(context, capabilities, result) {
        const parsed = parse(configSchema, result, "schema.invalid");
        if (!parsed.ok)
            return parsed;
        const resolved = resolveDesign({ context, capabilities, manifest, config: parsed.data });
        return resolved.ok ? { ok: true, value: { config: parsed.data } } : resolved;
    }
    const isFailure = (value) => "ok" in value && value.ok === false;
    return {
        published: request => guard(async () => {
            const context = await begin("published.read", request.context, request.actor);
            if (isFailure(context))
                return context;
            return { ok: true, value: owned(context, await repository.head(context)) };
        }),
        revision: request => guard(async () => {
            const context = await begin("revision.read", request.context, request.actor);
            if (isFailure(context))
                return context;
            const found = owned(context, await repository.revision(context, request.number));
            return found ? { ok: true, value: found } : fail("revision.not-found", { revision: request.number });
        }),
        revisions: request => guard(async () => {
            const context = await begin("revision.list", request.context, request.actor);
            if (isFailure(context))
                return context;
            const valid = parse(pageSchema, { limit: request.limit, ...(request.before === undefined ? {} : { before: request.before }) }, "schema.invalid");
            if (!valid.ok)
                return fail("publication.invalid", {}, valid.errors);
            const page = await repository.revisions(context, valid.data);
            for (const summary of page)
                owned(context, summary);
            return { ok: true, value: page };
        }),
        draft: request => guard(async () => {
            const context = await begin("draft.read", request.context, request.actor);
            if (isFailure(context))
                return context;
            return { ok: true, value: owned(context, await repository.draft(context)) };
        }),
        saveDraft: request => guard(async () => {
            const context = await begin("draft.write", request.context, request.actor);
            if (isFailure(context))
                return context;
            const config = storedConfig(context, request.config);
            if (isFailure(config))
                return config;
            const current = owned(context, await repository.draft(context));
            const head = owned(context, await repository.head(context));
            const open = current?.state === "open";
            const written = await repository.saveDraft(context, {
                config,
                base: open ? current.base : (current?.base ?? head?.number ?? null),
                state: "open",
                origin: request.origin ?? "edit",
                restoredFrom: open ? current.restoredFrom : null,
            }, { draftVersion: request.expectedDraftVersion });
            if (!written.ok)
                return draftConflict(context, request.actor, written.conflict, config);
            return { ok: true, value: owned(context, written.value) };
        }),
        applyPreset: request => guard(async () => {
            const context = await begin("preset.apply", request.context, request.actor);
            if (isFailure(context))
                return context;
            const draft = owned(context, await repository.draft(context));
            const head = owned(context, await repository.head(context));
            const open = draft?.state === "open";
            const start = open ? draft.config : head?.config;
            const versions = start ? checkStoredVersions(start, manifest) : [];
            const applied = start && versions.length === 0
                ? request.result === undefined
                    ? applyPreset({ context, capabilities: request.capabilities, manifest, config: start, presets, preset: request.preset, mode: request.mode })
                    : givenResult(context, request.capabilities, request.result)
                : undefined;
            const current = draft?.draftVersion ?? null;
            if (current !== request.expectedDraftVersion) {
                // What the preset would change on the current state, for an actor who may read the draft.
                return draftConflict(context, request.actor, { head: null, draftVersion: current }, applied?.ok ? applied.value.config : null);
            }
            if (!start)
                return fail("draft.not-found");
            if (versions.length > 0 || !applied)
                return versionFailure(versions);
            if (!applied.ok)
                return fail("publication.invalid", {}, applied.errors);
            const written = await repository.saveDraft(context, {
                config: applied.value.config,
                base: open ? draft.base : (head?.number ?? null),
                state: "open",
                origin: "preset",
                restoredFrom: open ? draft.restoredFrom : null,
            }, { draftVersion: request.expectedDraftVersion });
            if (!written.ok)
                return draftConflict(context, request.actor, written.conflict, applied.value.config);
            return { ok: true, value: owned(context, written.value) };
        }),
        publish: request => guard(async () => {
            const context = await begin("publish", request.context, request.actor);
            if (isFailure(context))
                return context;
            const head = owned(context, await repository.head(context));
            const draft = owned(context, await repository.draft(context));
            const headNumber = head?.number ?? null;
            const draftVersion = draft?.draftVersion ?? null;
            if (headNumber !== request.expectedHead || draftVersion !== request.expectedDraftVersion) {
                return publicationConflict(context, request.actor, request.expectedHead, { head: headNumber, draftVersion });
            }
            if (!draft || draft.state === "closed")
                return fail("draft.not-found");
            if (head && sameData(head.config, draft.config))
                return fail("publication.unchanged", { head: headNumber });
            const versions = checkStoredVersions(draft.config, manifest);
            if (versions.length > 0)
                return versionFailure(versions);
            const resolved = resolveDesign({ context, capabilities: request.capabilities, manifest, config: draft.config });
            if (!resolved.ok)
                return fail("publication.invalid", {}, resolved.errors);
            const publishedAt = clock.now().toISOString();
            const number = (headNumber ?? 0) + 1;
            const event = {
                type: "DesignRevisionPublished",
                organization: context.organization,
                surface: context.surface,
                revision: number,
                previous: headNumber,
                restoredFrom: draft.restoredFrom,
                publishedAt,
            };
            const committed = await repository.commitPublication(context, {
                expectedHead: request.expectedHead,
                expectedDraftVersion: request.expectedDraftVersion,
                revision: { number, previous: headNumber, config: draft.config, publishedAt, actor: request.actor, restoredFrom: draft.restoredFrom },
                event,
            });
            if (!committed.ok)
                return publicationConflict(context, request.actor, request.expectedHead, committed.conflict);
            const revision = owned(context, committed.value);
            return { ok: true, value: { revision, delivery: await deliver(event) } };
        }),
        restore: request => guard(async () => {
            const context = await begin("restore", request.context, request.actor);
            if (isFailure(context))
                return context;
            const source = owned(context, await repository.revision(context, request.revision));
            if (!source)
                return fail("revision.not-found", { revision: request.revision });
            const draft = owned(context, await repository.draft(context));
            const current = draft?.draftVersion ?? null;
            if (current !== request.expectedDraftVersion) {
                return draftConflict(context, request.actor, { head: null, draftVersion: current }, source.config);
            }
            if (draft?.state === "open" && request.replace !== true)
                return fail("draft.exists", { draftVersion: current });
            const versions = checkStoredVersions(source.config, manifest);
            if (versions.length > 0)
                return versionFailure(versions);
            const head = owned(context, await repository.head(context));
            const written = await repository.saveDraft(context, {
                config: source.config,
                base: head?.number ?? null,
                state: "open",
                origin: "restore",
                restoredFrom: source.number,
            }, { draftVersion: request.expectedDraftVersion });
            if (!written.ok)
                return draftConflict(context, request.actor, written.conflict, source.config);
            return { ok: true, value: owned(context, written.value) };
        }),
        compare: request => guard(async () => {
            const context = await begin("compare", request.context, request.actor);
            if (isFailure(context))
                return context;
            const load = async (ref) => {
                if (ref === "draft") {
                    const draft = owned(context, await repository.draft(context));
                    return draft ? draft.config : fail("draft.not-found");
                }
                const revision = ref === "head"
                    ? owned(context, await repository.head(context))
                    : owned(context, await repository.revision(context, ref));
                return revision ? revision.config : fail("revision.not-found", { revision: ref });
            };
            const before = await load(request.from);
            if (isFailure(before))
                return before;
            const after = await load(request.to);
            if (isFailure(after))
                return after;
            // Snapshots written by a newer release are unsupported even when both sides agree.
            const newer = Object.entries({ from: before, to: after }).flatMap(([side, config]) => checkStoredVersions(config, manifest)
                .filter(error => error.code === "schema.unsupported-version")
                .map(error => ({ ...error, reason: { ...error.reason, side } })));
            if (newer.length > 0)
                return versionFailure(newer);
            const changes = diffDesign(before, after, { manifest });
            if (changes.ok)
                return { ok: true, value: changes.value };
            const versioned = changes.errors.some(error => error.code === "migration.required" || error.code === "schema.unsupported-version");
            return versioned ? versionFailure(changes.errors) : fail("publication.invalid", {}, changes.errors);
        }),
        async relayEvents({ limit }) {
            if (!pageSchema.safeParse({ limit }).success)
                throw new RangeError(`limit must be an integer from 1 to ${MAX_PAGE}`);
            const pending = await repository.pendingEvents({ limit });
            let delivered = 0;
            for (const event of pending) {
                if ((await deliver(event)) !== "delivered")
                    break;
                delivered++;
            }
            return { delivered, pending: pending.length - delivered };
        },
    };
}
