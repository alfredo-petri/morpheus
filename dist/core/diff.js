import { deepFreeze, isRecord } from "./own.js";
import { configSchema, parse } from "./schema.js";
import { checkComparableVersions } from "./versions.js";
/**
 * Structural differences from `before` to `after`, two stored configurations of the same context,
 * schema and pattern versions. Pure; the result is frozen and sorted by path.
 */
export function diffDesign(before, after) {
    const versions = checkComparableVersions(before, after);
    if (versions.length > 0)
        return { ok: false, errors: versions };
    const errors = [];
    const sides = [];
    for (const [side, value] of [["before", before], ["after", after]]) {
        const parsed = parse(configSchema, value, "schema.invalid");
        if (parsed.ok)
            sides.push(parsed.data);
        else
            errors.push(...parsed.errors.map(error => ({ ...error, reason: { ...error.reason, side } })));
    }
    const [left, right] = sides;
    if (errors.length > 0 || !left || !right)
        return { ok: false, errors };
    const fields = ["organization", "surface"].filter(field => left.context[field] !== right.context[field]);
    if (fields.length > 0)
        return { ok: false, errors: [{ code: "context.mismatch", path: ["context"], reason: { fields } }] };
    const changes = [];
    walk(left, right, [], (path, kind, from, to) => {
        changes.push({
            path,
            kind,
            ...(from === undefined ? {} : { before: structuredClone(from) }),
            ...(to === undefined ? {} : { after: structuredClone(to) }),
            effective: effective(path, right),
        });
    });
    changes.sort((a, b) => comparePaths(a.path, b.path));
    return { ok: true, value: deepFreeze(changes) };
}
function walk(before, after, path, emit) {
    if (isRecord(before) && isRecord(after)) {
        const left = before;
        const right = after;
        for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
            const inLeft = Object.hasOwn(left, key);
            const inRight = Object.hasOwn(right, key);
            if (inLeft && inRight)
                walk(left[key], right[key], [...path, key], emit);
            else if (inLeft)
                emit([...path, key], "removed", left[key]);
            else
                emit([...path, key], "added", undefined, right[key]);
        }
        return;
    }
    if (!equal(before, after))
        emit(path, "changed", before, after);
}
function equal(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}
function effective(path, after) {
    const [root, profile] = path;
    if (root === "preferences")
        return profile === undefined || profile === after.activePattern;
    return root === "identity" || root === "activePattern" || root === "patterns";
}
function comparePaths(a, b) {
    for (let index = 0; index < Math.min(a.length, b.length); index++) {
        const left = String(a[index]);
        const right = String(b[index]);
        if (left !== right)
            return left < right ? -1 : 1;
    }
    return a.length - b.length;
}
