import { diffDesign } from "../core/diff.js";
import { deepFreeze, isRecord, own } from "../core/own.js";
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
function addedChanges(value, path, after, active) {
    if (isRecord(value)) {
        return Object.keys(value).sort().flatMap(key => addedChanges(value[key], [...path, key], after, active));
    }
    return [{ path, kind: "added", after: structuredClone(value), effective: addedEffective(path, after, active) }];
}
/** What the actor sees before confirming: the changes, or why they cannot be computed. */
export function changesFor(before, after, manifest) {
    if (before === null) {
        const active = manifest.patterns.find(pattern => pattern.id === after.activePattern);
        return { changes: deepFreeze(addedChanges(after, [], after, active)) };
    }
    const diff = diffDesign(before, after, { manifest });
    if (diff.ok)
        return { changes: diff.value };
    const codes = diff.errors.map(error => error.code);
    const code = ["schema.unsupported-version", "migration.required"].find(candidate => codes.includes(candidate)) ?? "publication.invalid";
    return { changesError: deepFreeze({ code, errors: structuredClone(diff.errors) }) };
}
