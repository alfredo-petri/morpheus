import { own } from "./own.js";
import { checkContrast, deriveTokens } from "./tokens.js";
import { effectiveControls, validate } from "./validate.js";
/** Pure projection of a validated configuration. Never mutates the input. */
export function resolveDesign(input) {
    const validation = validate(input);
    if (!validation.ok)
        return { ok: false, errors: validation.errors };
    const valid = validation.value;
    const { config, active } = valid;
    const tokens = deriveTokens(config.identity, valid.fonts);
    const { checks, failures } = checkContrast(tokens);
    if (failures.length > 0) {
        return {
            ok: false,
            errors: failures.map(({ theme, foreground, background, use, minimum, ratio }) => ({
                code: "contrast.insufficient",
                path: ["identity", "brand"],
                reason: { theme, foreground, background, use, minimum, ratio },
            })),
        };
    }
    return {
        ok: true,
        value: {
            context: { ...config.context },
            pattern: { id: active.id, version: active.version },
            identity: structuredClone(config.identity),
            tokens,
            contrast: checks,
            sections: resolveSections(valid),
            controls: resolveControls(active, config),
            suspended: suspended(config),
        },
    };
}
function resolveSections({ capabilities, active, config }) {
    const preferences = own(config.preferences, active.id)?.sections;
    return capabilities.sections.map(({ id, type }) => {
        const preference = own(preferences, id);
        const fallback = own(active.sections, type);
        if (!fallback)
            throw new Error(`Invariant: ${active.id} has no ${type} section after validation`);
        const choice = "variants" in fallback ? { pattern: active.id, variant: fallback.default } : fallback.default;
        return { id, type, pattern: preference?.pattern ?? choice.pattern, variant: preference?.variant ?? choice.variant };
    });
}
function resolveControls(pattern, config) {
    const preferences = own(config.preferences, pattern.id)?.controls ?? {};
    const effective = effectiveControls(pattern, preferences);
    const controls = {};
    for (const [id, definition] of Object.entries(pattern.controls)) {
        const value = effective.get(id);
        const source = Object.hasOwn(preferences, id) ? "preference" : "default";
        if (definition.kind === "choice" && typeof value === "string") {
            const values = definition.values.filter(option => allowedBy(pattern, effective, id, option));
            controls[id] = { kind: "choice", value, values, source };
        }
        else if (definition.kind === "range" && typeof value === "number") {
            const { min, max, step, unit } = definition;
            controls[id] = { kind: "range", value, min, max, step, unit, source };
        }
    }
    return controls;
}
/** Applicable values only: options excluded by an active constraint are hidden. */
function allowedBy(pattern, effective, id, option) {
    return pattern.constraints.every(constraint => constraint.target !== id || effective.get(constraint.control) !== constraint.equals || constraint.allowed.includes(option));
}
function suspended(config) {
    const result = [];
    for (const [pattern, preferences] of Object.entries(config.preferences)) {
        if (pattern === config.activePattern)
            continue;
        for (const id of Object.keys(preferences.controls ?? {}))
            result.push({ pattern, kind: "control", id });
        for (const id of Object.keys(preferences.sections ?? {}))
            result.push({ pattern, kind: "section", id });
    }
    return result;
}
