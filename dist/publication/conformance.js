import { sameData } from "../core/own.js";
class Violation extends Error {
}
function check(condition, message) {
    if (!condition)
        throw new Violation(message);
}
const same = sameData;
const CONTEXTS = [
    { organization: "conformance-a", surface: "public" },
    { organization: "conformance-a", surface: "admin" },
    { organization: "conformance-b", surface: "public" },
    { organization: "conformance-b", surface: "admin" },
];
const [MAIN] = CONTEXTS;
const AT = "2026-01-01T00:00:00.000Z";
function config(context, radius = 4) {
    return {
        schemaVersion: 1,
        context,
        identity: { brand: { l: 0.55, c: 0.15, h: 220 }, contrast: "standard", fonts: "sample", space: 4, radius, motion: 200 },
        activePattern: "editorial",
        patterns: { editorial: "1.0.0" },
        preferences: {},
    };
}
function draft(context, radius = 4) {
    return { config: config(context, radius), base: null, state: "open", origin: "edit", restoredFrom: null };
}
function publication(context, number, expectedHead, expectedDraftVersion, radius = 4) {
    const revision = { number, previous: expectedHead, config: config(context, radius), publishedAt: AT, actor: "conformance", restoredFrom: null };
    const event = {
        type: "DesignRevisionPublished", ...context, revision: number, previous: expectedHead, restoredFrom: null, publishedAt: AT,
    };
    return { expectedHead, expectedDraftVersion, revision, event };
}
const CASES = [
    ["an empty context reads as empty", async (repository) => {
            check((await repository.head(MAIN)) === null, "head of an empty context is not null");
            check((await repository.draft(MAIN)) === null, "draft of an empty context is not null");
            check((await repository.revisions(MAIN, { limit: 10 })).length === 0, "an empty context lists revisions");
            check((await repository.pendingEvents({ limit: 10 })).length === 0, "an empty repository has pending events");
        }],
    ["first draft writes are compare-and-set", async (repository) => {
            const results = await Promise.all([1, 2].map(radius => repository.saveDraft(MAIN, draft(MAIN, radius), { draftVersion: null })));
            check(results.filter(result => result.ok).length === 1, "two concurrent first writes both succeeded or both failed");
            const loser = results.find(result => !result.ok);
            check(loser && !loser.ok && loser.conflict.draftVersion === 1, "the losing first write does not report draft version 1");
        }],
    ["a stale draft write is rejected", async (repository) => {
            const first = await repository.saveDraft(MAIN, draft(MAIN), { draftVersion: null });
            check(first.ok && first.value.draftVersion === 1 && same(first.value.context, MAIN), "the first write is not version 1 of its context");
            const stale = await repository.saveDraft(MAIN, draft(MAIN, 8), { draftVersion: null });
            check(!stale.ok && stale.conflict.draftVersion === 1, "a write expecting no draft overwrote version 1");
            const next = await repository.saveDraft(MAIN, draft(MAIN, 8), { draftVersion: 1 });
            check(next.ok && next.value.draftVersion === 2, "a write expecting version 1 did not produce version 2");
            const parallel = await Promise.all([3, 4].map(radius => repository.saveDraft(MAIN, draft(MAIN, radius), { draftVersion: 2 })));
            check(parallel.filter(result => result.ok).length === 1, "two concurrent writes on version 2 did not produce exactly one winner");
        }],
    ["a publication appends, closes the draft and stores the event", async (repository) => {
            await repository.saveDraft(MAIN, draft(MAIN), { draftVersion: null });
            const committed = await repository.commitPublication(MAIN, publication(MAIN, 1, null, 1));
            check(committed.ok && committed.value.number === 1 && same(committed.value.context, MAIN), "the first revision is not number 1 of its context");
            const closed = await repository.draft(MAIN);
            check(closed?.state === "closed" && closed.base === 1 && closed.draftVersion === 2, "the draft is not closed at version 2 with base 1");
            check(same(closed.config, config(MAIN)), "the closed draft does not hold the published configuration");
            check(same((await repository.head(MAIN))?.number, 1), "the head is not revision 1");
            const pending = await repository.pendingEvents({ limit: 10 });
            check(pending.length === 1 && pending[0]?.revision === 1, "the event of revision 1 is not pending");
        }],
    ["first publications are compare-and-set", async (repository) => {
            await repository.saveDraft(MAIN, draft(MAIN), { draftVersion: null });
            const results = await Promise.all([1, 2].map(radius => repository.commitPublication(MAIN, publication(MAIN, 1, null, 1, radius))));
            check(results.filter(result => result.ok).length === 1, "two concurrent first publications did not produce exactly one winner");
            check((await repository.revisions(MAIN, { limit: 10 })).length === 1, "more than one revision was appended");
            check((await repository.pendingEvents({ limit: 10 })).length === 1, "a failed publication left an event");
        }],
    ["stale publications are rejected without writing", async (repository) => {
            await repository.saveDraft(MAIN, draft(MAIN), { draftVersion: null });
            await repository.commitPublication(MAIN, publication(MAIN, 1, null, 1));
            await repository.saveDraft(MAIN, draft(MAIN, 8), { draftVersion: 2 });
            for (const [label, attempt] of [
                ["stale head", publication(MAIN, 2, null, 3)],
                ["stale draft version", publication(MAIN, 2, 1, 2)],
                ["existing number", publication(MAIN, 1, 1, 3)],
                ["gap in numbers", publication(MAIN, 3, 1, 3)],
            ]) {
                const result = await repository.commitPublication(MAIN, attempt);
                check(!result.ok && result.conflict.head === 1 && result.conflict.draftVersion === 3, `a publication with a ${label} was not a conflict`);
            }
            check((await repository.revisions(MAIN, { limit: 10 })).length === 1, "a rejected publication appended a revision");
            check((await repository.pendingEvents({ limit: 10 })).length === 1, "a rejected publication stored an event");
            check((await repository.draft(MAIN))?.state === "open", "a rejected publication closed the draft");
        }],
    ["revisions are listed newest first", async (repository) => {
            let version = 0;
            for (const number of [1, 2, 3]) {
                const saved = await repository.saveDraft(MAIN, draft(MAIN, number), { draftVersion: version === 0 ? null : version });
                check(saved.ok, "a draft write failed");
                const committed = await repository.commitPublication(MAIN, publication(MAIN, number, number === 1 ? null : number - 1, saved.value.draftVersion, number));
                check(committed.ok, `revision ${number} was not appended`);
                version = saved.value.draftVersion + 1;
            }
            check(same((await repository.revisions(MAIN, { limit: 10 })).map(item => item.number), [3, 2, 1]), "revisions are not newest first");
            check(same((await repository.revisions(MAIN, { before: 3, limit: 1 })).map(item => item.number), [2]), "before and limit are not applied");
            check(!("config" in ((await repository.revisions(MAIN, { limit: 1 }))[0] ?? {})), "a summary carries the configuration");
            check((await repository.revision(MAIN, 2))?.config.identity.radius === 2, "revision 2 does not hold its configuration");
        }],
    ["organizations and surfaces are isolated", async (repository) => {
            for (const [index, context] of CONTEXTS.entries()) {
                const saved = await repository.saveDraft(context, draft(context, index), { draftVersion: null });
                check(saved.ok && saved.value.draftVersion === 1, `the first draft of context ${index} is not version 1`);
                const committed = await repository.commitPublication(context, publication(context, 1, null, 1, index));
                check(committed.ok, `context ${index} could not publish revision 1`);
            }
            for (const [index, context] of CONTEXTS.entries()) {
                const head = await repository.head(context);
                check(head && same(head.context, context) && head.config.identity.radius === index, `context ${index} reads another head`);
                const own = await repository.draft(context);
                check(own && same(own.context, context) && own.config.identity.radius === index, `context ${index} reads another draft`);
            }
            const keys = (await repository.pendingEvents({ limit: 10 })).map(event => `${event.organization}/${event.surface}/${event.revision}`);
            check(same(keys.sort(), CONTEXTS.map(context => `${context.organization}/${context.surface}/1`).sort()), "pending events lost their keys");
        }],
    ["returned values are copies", async (repository) => {
            const saved = await repository.saveDraft(MAIN, draft(MAIN), { draftVersion: null });
            check(saved.ok, "the draft write failed");
            try {
                saved.value.config.identity.radius = 30;
            }
            catch {
                // Frozen values are fine.
            }
            check((await repository.draft(MAIN))?.config.identity.radius === 4, "changing a returned draft changed the stored one");
            await repository.commitPublication(MAIN, publication(MAIN, 1, null, 1));
            const head = await repository.head(MAIN);
            try {
                (head?.config.identity).radius = 30;
            }
            catch {
                // Frozen values are fine.
            }
            check((await repository.revision(MAIN, 1))?.config.identity.radius === 4, "changing a returned revision changed the stored one");
        }],
    ["numbers that are not positive safe integers read as absent and write as conflicts", async (repository) => {
            await repository.saveDraft(MAIN, draft(MAIN), { draftVersion: null });
            await repository.commitPublication(MAIN, publication(MAIN, 1, null, 1));
            for (const odd of [1.5, Number.NaN, 1e19, Number.POSITIVE_INFINITY, -1, 0]) {
                check((await repository.revision(MAIN, odd)) === null, `revision ${odd} is not absent`);
                const saved = await repository.saveDraft(MAIN, draft(MAIN, 8), { draftVersion: odd });
                check(!saved.ok && saved.conflict.draftVersion === 2, `a draft write expecting version ${odd} is not a conflict`);
                for (const [label, attempt] of [["head", publication(MAIN, 2, odd, 2)], ["draft version", publication(MAIN, 2, 1, odd)]]) {
                    const result = await repository.commitPublication(MAIN, attempt);
                    check(!result.ok && result.conflict.head === 1 && result.conflict.draftVersion === 2, `a publication expecting ${label} ${odd} is not a conflict`);
                }
                await repository.markDelivered({ ...MAIN, revision: odd });
            }
            check((await repository.pendingEvents({ limit: 10 })).length === 1, "an odd number changed the outbox");
        }],
    ["safe integers beyond 32 bits never match", async (repository) => {
            await repository.saveDraft(MAIN, draft(MAIN), { draftVersion: null });
            await repository.commitPublication(MAIN, publication(MAIN, 1, null, 1));
            for (const large of [2147483648, Number.MAX_SAFE_INTEGER]) {
                check((await repository.revision(MAIN, large)) === null, `revision ${large} is not absent`);
                check(same((await repository.revisions(MAIN, { before: large, limit: 10 })).map(item => item.number), [1]), `before ${large} does not list revision 1`);
                const saved = await repository.saveDraft(MAIN, draft(MAIN, 8), { draftVersion: large });
                check(!saved.ok && saved.conflict.draftVersion === 2, `a draft write expecting version ${large} is not a conflict`);
                for (const [label, attempt] of [["head", publication(MAIN, 2, large, 2)], ["draft version", publication(MAIN, 2, 1, large)]]) {
                    const result = await repository.commitPublication(MAIN, attempt);
                    check(!result.ok && result.conflict.head === 1 && result.conflict.draftVersion === 2, `a publication expecting ${label} ${large} is not a conflict`);
                }
                await repository.markDelivered({ ...MAIN, revision: large });
            }
            check((await repository.pendingEvents({ limit: 10 })).length === 1, "a large number changed the outbox");
        }],
    ["page arguments that are not safe integers read as empty pages", async (repository) => {
            for (const [number, radius] of [[1, 4], [2, 8]]) {
                const saved = await repository.saveDraft(MAIN, draft(MAIN, radius), { draftVersion: number === 1 ? null : 2 });
                check(saved.ok, "a draft write failed");
                check((await repository.commitPublication(MAIN, publication(MAIN, number, number === 1 ? null : 1, saved.value.draftVersion, radius))).ok, `revision ${number} was not appended`);
            }
            for (const before of [1.5, 2.5, Number.NaN, Number.POSITIVE_INFINITY, 1e19, 0, -1]) {
                check((await repository.revisions(MAIN, { before, limit: 10 })).length === 0, `before ${before} does not read as an empty page`);
            }
            for (const limit of [1.5, Number.NaN, Number.POSITIVE_INFINITY, -1]) {
                check((await repository.revisions(MAIN, { limit })).length === 0, `limit ${limit} does not read as an empty page of revisions`);
                check((await repository.pendingEvents({ limit })).length === 0, `limit ${limit} does not read as an empty page of events`);
            }
        }],
    ["delivery marks are idempotent and per key", async (repository) => {
            for (const context of CONTEXTS.slice(0, 2)) {
                await repository.saveDraft(context, draft(context), { draftVersion: null });
                await repository.commitPublication(context, publication(context, 1, null, 1));
            }
            const [first, second] = CONTEXTS;
            await repository.markDelivered({ ...first, revision: 1 });
            await repository.markDelivered({ ...first, revision: 1 });
            const pending = await repository.pendingEvents({ limit: 10 });
            check(pending.length === 1 && same([pending[0]?.organization, pending[0]?.surface], [second.organization, second.surface]), "marking one key delivered affected another or was not idempotent");
            check((await repository.pendingEvents({ limit: 0 })).length === 0, "the limit is not applied");
        }],
];
/**
 * Runs the repository contract against fresh instances from `create`, one per case. Use it in your
 * own test runner for a host adapter; it needs no test framework and never throws for a violation.
 */
export async function runDesignRepositoryConformance(create) {
    const passed = [];
    const failed = [];
    for (const [name, run] of CASES) {
        try {
            await run(await create());
            passed.push(name);
        }
        catch (error) {
            failed.push({ name, message: error instanceof Error ? error.message : String(error) });
        }
    }
    return { passed, failed };
}
