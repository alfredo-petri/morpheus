import { identitySchema } from "../../core/schema.js";
/** Reads the numeric bounds from a pinned Zod schema without duplicating the limits in the UI. */
function schemaBounds(schema) {
    const checks = schema._zod?.def?.checks ?? [];
    let min = Number.NEGATIVE_INFINITY;
    let max = Number.POSITIVE_INFINITY;
    let exclusiveMax = false;
    for (const check of checks) {
        const definition = check._zod?.def
            ?? check;
        if (typeof definition?.value !== "number")
            continue;
        if (definition.check === "greater_than")
            min = definition.value;
        if (definition.check === "less_than") {
            max = definition.value;
            exclusiveMax = definition.inclusive === false;
        }
    }
    return { min, max, exclusiveMax };
}
function maxForStep(bounds, step) {
    if (!bounds.exclusiveMax || !Number.isFinite(bounds.max))
        return bounds.max;
    const steps = Math.ceil((bounds.max - bounds.min) / step - 1e-12) - 1;
    return Number((bounds.min + Math.max(0, steps) * step).toFixed(10));
}
function limit(schema, step) {
    const bounds = schemaBounds(schema);
    return { min: bounds.min, max: maxForStep(bounds, step), step };
}
/** Bounds derived from the core identity schema and the active pattern (identity radius max). */
export function identityLimits(manifest, activePattern) {
    const identity = identitySchema.shape;
    const brand = identity.brand.shape;
    const radiusSchema = limit(identity.radius, 1);
    const active = manifest?.patterns.find(pattern => pattern.id === activePattern);
    let radiusMax = radiusSchema.max;
    if (active?.kind === "concrete" && active.identity?.radius?.max !== undefined) {
        radiusMax = Math.min(radiusMax, active.identity.radius.max);
    }
    return {
        brand: {
            l: limit(brand.l, 0.001),
            c: limit(brand.c, 0.001),
            h: limit(brand.h, 0.5),
        },
        space: limit(identity.space, 1),
        radius: { ...radiusSchema, max: radiusMax },
        motion: limit(identity.motion, 10),
    };
}
