import { deepFreeze } from "../core/own.js";
/**
 * Reference adapter for tests and examples. Each method checks and writes without awaiting, so the
 * compare-and-set is atomic within one JavaScript realm. Not durable.
 */
export function createInMemoryDesignRepository() {
    const stores = new Map();
    const outbox = [];
    const keyOf = (context) => JSON.stringify([context.organization, context.surface]);
    const store = (context) => {
        const key = keyOf(context);
        const existing = stores.get(key);
        if (existing)
            return existing;
        const created = { revisions: [], draft: null };
        stores.set(key, created);
        return created;
    };
    const copy = (value) => deepFreeze(structuredClone(value));
    const head = (current) => current.revisions.at(-1)?.number ?? null;
    const conflict = (current) => ({ ok: false, conflict: { head: head(current), draftVersion: current.draft?.draftVersion ?? null } });
    const own = (context) => ({ organization: context.organization, surface: context.surface });
    // Page arguments that are not safe integers read as empty pages, as in the PostgreSQL adapter.
    const pageSize = (limit) => (Number.isSafeInteger(limit) ? Math.max(0, limit) : 0);
    const isCursor = (before) => before === undefined || (Number.isSafeInteger(before) && before > 0);
    return {
        async head(context) {
            const last = stores.get(keyOf(context))?.revisions.at(-1);
            return last ? copy(last) : null;
        },
        async revision(context, number) {
            const found = stores.get(keyOf(context))?.revisions.find(revision => revision.number === number);
            return found ? copy(found) : null;
        },
        async revisions(context, { before, limit }) {
            const all = isCursor(before) ? stores.get(keyOf(context))?.revisions ?? [] : [];
            return copy(all
                .filter(revision => before === undefined || revision.number < before)
                .reverse()
                .slice(0, pageSize(limit))
                .map(({ config: _, ...summary }) => summary));
        },
        async draft(context) {
            const draft = stores.get(keyOf(context))?.draft;
            return draft ? copy(draft) : null;
        },
        async saveDraft(context, draft, expected) {
            const current = store(context);
            if ((current.draft?.draftVersion ?? null) !== expected.draftVersion)
                return conflict(current);
            current.draft = { ...structuredClone(draft), context: own(context), draftVersion: (current.draft?.draftVersion ?? 0) + 1 };
            return { ok: true, value: copy(current.draft) };
        },
        async commitPublication(context, { expectedHead, expectedDraftVersion, revision, event }) {
            const current = store(context);
            const stale = head(current) !== expectedHead || current.draft?.draftVersion !== expectedDraftVersion;
            if (stale || !current.draft || revision.number !== (head(current) ?? 0) + 1)
                return conflict(current);
            const stored = { ...structuredClone(revision), context: own(context) };
            current.revisions.push(stored);
            current.draft = {
                ...current.draft,
                config: structuredClone(revision.config),
                base: revision.number,
                state: "closed",
                draftVersion: current.draft.draftVersion + 1,
            };
            outbox.push({ event: structuredClone(event), delivered: false });
            return { ok: true, value: copy(stored) };
        },
        async pendingEvents({ limit }) {
            return copy(outbox.filter(entry => !entry.delivered).slice(0, pageSize(limit)).map(entry => entry.event));
        },
        async markDelivered(key) {
            for (const entry of outbox) {
                const { organization, surface, revision } = entry.event;
                if (organization === key.organization && surface === key.surface && revision === key.revision)
                    entry.delivered = true;
            }
        },
    };
}
