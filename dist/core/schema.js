import { z } from "zod";
const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
const finite = z.number().finite();
const version = z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
const controlValue = z.union([id, finite]);
export const SCHEMA_VERSIONS = [1];
/** Largest page `revisions` and `relayEvents` read at once. */
export const MAX_PAGE = 1000;
export const pageSchema = z.strictObject({
    limit: z.number().int().min(1).max(MAX_PAGE),
    before: z.number().int().min(1).optional(),
});
export const contextSchema = z.strictObject({
    organization: z.string().min(1).max(128).regex(/^[^\p{Cc}]+$/u),
    surface: z.enum(["public", "admin"]),
});
export const identitySchema = z.strictObject({
    brand: z.strictObject({
        l: finite.min(0).max(1),
        c: finite.min(0).max(0.5),
        h: finite.min(0).lt(360),
    }),
    contrast: z.enum(["standard", "high"]),
    fonts: id,
    space: finite.min(2).max(16),
    radius: finite.min(0).max(32),
    motion: finite.min(0).max(1000),
});
export const sectionPreferenceSchema = z.strictObject({ variant: id, pattern: id.optional() });
const preferences = z.strictObject({
    controls: z.record(id, controlValue).optional(),
    sections: z.record(id, sectionPreferenceSchema).optional(),
});
export const configSchema = z.strictObject({
    schemaVersion: z.literal(SCHEMA_VERSIONS),
    context: contextSchema,
    identity: identitySchema,
    activePattern: id,
    patterns: z.record(id, version),
    preferences: z.record(id, preferences),
});
export const presetRegistrySchema = z.strictObject({
    presets: z.array(z.strictObject({
        id,
        version,
        pattern: id,
        patternVersion: version,
        activate: z.boolean(),
        controls: z.record(id, controlValue).optional(),
        sections: z.record(id, sectionPreferenceSchema).optional(),
    })),
});
export const migrationRegistrySchema = z.strictObject({
    patterns: z.array(z.strictObject({
        pattern: id,
        from: version,
        to: version,
        steps: z.array(z.discriminatedUnion("op", [
            z.strictObject({ op: z.literal("renameControl"), from: id, to: id }),
            z.strictObject({ op: z.literal("mapControlValue"), control: id, from: controlValue, to: controlValue }),
            z.strictObject({ op: z.literal("mapVariant"), from: id, to: id }),
            z.strictObject({ op: z.literal("dropControl"), control: id }),
            z.strictObject({ op: z.literal("dropVariant"), variant: id }),
        ])),
    })),
});
const control = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("choice"), values: z.array(id), default: id }),
    z.strictObject({
        kind: z.literal("range"),
        min: finite,
        max: finite,
        step: finite.positive(),
        unit: z.enum(["ch", "px"]),
        default: finite,
    }),
]);
const constraint = z.strictObject({
    control: id,
    equals: controlValue,
    target: id,
    allowed: z.array(controlValue),
});
const common = {
    id,
    version,
    controls: z.record(id, control),
    constraints: z.array(constraint),
};
export const manifestSchema = z.strictObject({
    patterns: z.array(z.discriminatedUnion("kind", [
        z.strictObject({
            ...common,
            kind: z.literal("concrete"),
            sections: z.record(id, z.strictObject({ variants: z.array(id), default: id })),
            identity: z.strictObject({ radius: z.strictObject({ max: finite }).optional() }).optional(),
        }),
        z.strictObject({
            ...common,
            kind: z.literal("hybrid"),
            sources: z.array(id),
            sections: z.record(id, z.strictObject({ default: z.strictObject({ pattern: id, variant: id }) })),
        }),
    ])),
});
const fontFamily = z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} -]{0,63}$/u);
export const capabilitiesSchema = z.strictObject({
    sections: z.array(z.strictObject({ id, type: id })),
    renderers: z.record(id, z.array(id)),
    fonts: z.record(id, z.strictObject({
        heading: z.array(fontFamily).min(1),
        body: z.array(fontFamily).min(1),
    })),
});
/** Map schema issues to stable errors without echoing input values. */
export function parse(schema, value, code, prefix = []) {
    const parsed = schema.safeParse(value);
    if (parsed.success)
        return { ok: true, data: parsed.data };
    return {
        ok: false,
        errors: parsed.error.issues.map(issue => ({
            code,
            path: [...prefix, ...issue.path.map(part => (typeof part === "symbol" ? String(part) : part))],
            reason: { issue: issue.code },
        })),
    };
}
