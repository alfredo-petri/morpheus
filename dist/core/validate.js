import { controlProperty, own } from "./own.js";
import { capabilitiesSchema, configSchema, contextSchema, manifestSchema, parse, SCHEMA_VERSIONS } from "./schema.js";
class Errors {
    list = [];
    add(code, path, reason = {}) {
        this.list.push({ code, path, reason });
    }
}
export function validate(input) {
    const context = parse(contextSchema, input.context, "context.invalid", ["context"]);
    if (!context.ok)
        return context;
    const manifest = parse(manifestSchema, input.manifest, "manifest.invalid", ["manifest"]);
    const capabilities = parse(capabilitiesSchema, input.capabilities, "capabilities.invalid", ["capabilities"]);
    if (!manifest.ok || !capabilities.ok) {
        return { ok: false, errors: [...(manifest.ok ? [] : manifest.errors), ...(capabilities.ok ? [] : capabilities.errors)] };
    }
    const errors = new Errors();
    const patterns = checkManifest(manifest.data.patterns, errors);
    checkCapabilities(capabilities.data, patterns, errors);
    if (errors.list.length > 0)
        return { ok: false, errors: errors.list };
    const version = isRecord(input.config) ? input.config.schemaVersion : undefined;
    if (typeof version === "number" && !SCHEMA_VERSIONS.some(supported => supported === version)) {
        return { ok: false, errors: [{ code: "schema.unsupported-version", path: ["schemaVersion"], reason: { supported: [...SCHEMA_VERSIONS] } }] };
    }
    const parsed = parse(configSchema, input.config, "schema.invalid");
    if (!parsed.ok)
        return parsed;
    const config = parsed.data;
    const fields = ["organization", "surface"].filter(field => config.context[field] !== context.data[field]);
    if (fields.length > 0)
        return { ok: false, errors: [{ code: "context.mismatch", path: ["context"], reason: { fields } }] };
    checkConfig(config, capabilities.data, patterns, errors);
    const active = patterns.get(config.activePattern);
    const fonts = own(capabilities.data.fonts, config.identity.fonts);
    if (errors.list.length > 0 || !active || !fonts)
        return { ok: false, errors: errors.list };
    return { ok: true, value: { config, capabilities: capabilities.data, patterns, active, fonts } };
}
function checkManifest(list, errors) {
    const patterns = new Map();
    list.forEach((pattern, index) => {
        if (patterns.has(pattern.id))
            errors.add("manifest.invalid", ["manifest", "patterns", index, "id"], { duplicate: pattern.id });
        else
            patterns.set(pattern.id, pattern);
    });
    list.forEach((pattern, index) => {
        const at = ["manifest", "patterns", index];
        const names = new Set();
        for (const [id, definition] of Object.entries(pattern.controls)) {
            checkDefinition(definition, [...at, "controls", id], errors);
            if (definition.kind !== "range")
                continue;
            const name = controlProperty(id);
            if (!name || names.has(name))
                errors.add("manifest.invalid", [...at, "controls", id], { issue: "css-name" });
            else
                names.add(name);
        }
        pattern.constraints.forEach((constraint, position) => checkConstraint(pattern, constraint, [...at, "constraints", position], errors));
        if (pattern.kind === "concrete") {
            for (const [type, section] of Object.entries(pattern.sections)) {
                if (section.variants.length === 0)
                    errors.add("manifest.invalid", [...at, "sections", type, "variants"], { issue: "empty" });
                else if (!section.variants.includes(section.default)) {
                    errors.add("manifest.invalid", [...at, "sections", type, "default"], { allowed: [...section.variants] });
                }
            }
            return;
        }
        pattern.sources.forEach((source, position) => {
            const target = patterns.get(source);
            if (target?.kind === "hybrid")
                errors.add("hybrid.cycle", [...at, "sources", position], { pattern: source });
            else if (!target)
                errors.add("manifest.invalid", [...at, "sources", position], { issue: "unknown-pattern" });
        });
        for (const [type, { default: choice }] of Object.entries(pattern.sections)) {
            const path = [...at, "sections", type, "default"];
            const source = patterns.get(choice.pattern);
            if (!pattern.sources.includes(choice.pattern) || source?.kind !== "concrete") {
                errors.add(source?.kind === "hybrid" ? "hybrid.cycle" : "manifest.invalid", [...path, "pattern"], { sources: [...pattern.sources] });
            }
            else if (!own(source.sections, type)?.variants.includes(choice.variant)) {
                errors.add("manifest.invalid", [...path, "variant"], { allowed: [...(own(source.sections, type)?.variants ?? [])] });
            }
        }
    });
    return patterns;
}
function checkDefinition(definition, path, errors) {
    if (definition.kind === "choice") {
        if (definition.values.length === 0 || new Set(definition.values).size !== definition.values.length) {
            errors.add("manifest.invalid", [...path, "values"], { issue: "empty-or-duplicate" });
        }
        else if (!definition.values.includes(definition.default)) {
            errors.add("manifest.invalid", [...path, "default"], { allowed: [...definition.values] });
        }
        return;
    }
    if (definition.min > definition.max)
        errors.add("manifest.invalid", [...path, "max"], { issue: "empty-range" });
    else if (!inDomain(definition, definition.default))
        errors.add("manifest.invalid", [...path, "default"], domain(definition));
}
function checkConstraint(pattern, constraint, path, errors) {
    const source = own(pattern.controls, constraint.control);
    const target = own(pattern.controls, constraint.target);
    if (!source)
        errors.add("manifest.invalid", [...path, "control"], { issue: "unknown-control" });
    else if (!inDomain(source, constraint.equals))
        errors.add("manifest.invalid", [...path, "equals"], domain(source));
    if (!target) {
        errors.add("manifest.invalid", [...path, "target"], { issue: "unknown-control" });
        return;
    }
    constraint.allowed.forEach((value, position) => {
        if (!inDomain(target, value))
            errors.add("manifest.invalid", [...path, "allowed", position], domain(target));
    });
    if (constraint.allowed.length === 0)
        errors.add("manifest.invalid", [...path, "allowed"], { issue: "empty" });
    if (source && source.default === constraint.equals && !constraint.allowed.includes(target.default)) {
        errors.add("manifest.invalid", [...path, "target"], { issue: "defaults-violate-constraint" });
    }
}
function checkCapabilities(capabilities, patterns, errors) {
    const seen = new Set();
    capabilities.sections.forEach(({ id, type }, index) => {
        if (seen.has(id))
            errors.add("capabilities.invalid", ["capabilities", "sections", index, "id"], { issue: "duplicate" });
        seen.add(id);
        const offered = own(capabilities.renderers, type);
        if (!offered?.length) {
            errors.add("capabilities.invalid", ["capabilities", "renderers", type], { issue: "missing-renderer" });
            return;
        }
        for (const [position, pattern] of [...patterns.values()].entries()) {
            const section = pattern.kind === "concrete" ? own(pattern.sections, type) : own(pattern.sections, type);
            const variants = section && "variants" in section ? section.variants : undefined;
            if (!section)
                errors.add("section.unknown", ["capabilities", "sections", index, "type"], { pattern: pattern.id });
            else if (variants && !variants.some(variant => offered.includes(variant))) {
                errors.add("variant.unsupported", ["manifest", "patterns", position, "sections", type, "variants"], { type, offered: [...offered] });
            }
        }
    });
}
function checkConfig(config, capabilities, patterns, errors) {
    if (!patterns.has(config.activePattern))
        errors.add("pattern.unknown", ["activePattern"], { known: [...patterns.keys()] });
    for (const [id, version] of Object.entries(config.patterns)) {
        const pattern = patterns.get(id);
        if (!pattern)
            errors.add("pattern.unknown", ["patterns", id], { known: [...patterns.keys()] });
        else if (pattern.version !== version)
            errors.add("pattern.version-mismatch", ["patterns", id], { expected: pattern.version });
    }
    const active = patterns.get(config.activePattern);
    const used = new Set([config.activePattern, ...Object.keys(config.preferences)]);
    if (active?.kind === "hybrid")
        for (const source of active.sources)
            used.add(source);
    for (const [id, preferences] of Object.entries(config.preferences)) {
        if (patterns.get(id)?.kind !== "hybrid")
            continue;
        for (const choice of Object.values(preferences.sections ?? {}))
            if (choice.pattern !== undefined)
                used.add(choice.pattern);
    }
    for (const id of used) {
        if (patterns.has(id) && !Object.hasOwn(config.patterns, id)) {
            errors.add("pattern.version-mismatch", ["patterns", id], { expected: patterns.get(id)?.version, issue: "missing" });
        }
    }
    const sections = new Map(capabilities.sections.map(section => [section.id, section.type]));
    for (const [patternId, preferences] of Object.entries(config.preferences)) {
        const pattern = patterns.get(patternId);
        const at = ["preferences", patternId];
        if (!pattern) {
            errors.add("pattern.unknown", at, { known: [...patterns.keys()] });
            continue;
        }
        checkControls(pattern, preferences.controls ?? {}, [...at, "controls"], errors);
        for (const [sectionId, choice] of Object.entries(preferences.sections ?? {})) {
            const path = [...at, "sections", sectionId];
            const type = sections.get(sectionId);
            if (!type) {
                errors.add("section.unknown", path, { known: [...sections.keys()] });
                continue;
            }
            if (pattern.kind === "concrete") {
                if (choice.pattern !== undefined)
                    errors.add("schema.invalid", [...path, "pattern"], { issue: "unrecognized_keys" });
                else
                    checkVariant(pattern, type, choice.variant, capabilities, [...path, "variant"], errors);
                continue;
            }
            const source = choice.pattern === undefined ? undefined : patterns.get(choice.pattern);
            if (choice.pattern === undefined)
                errors.add("schema.invalid", [...path, "pattern"], { issue: "invalid_type" });
            else if (source?.kind === "hybrid")
                errors.add("hybrid.cycle", [...path, "pattern"], { pattern: choice.pattern });
            else if (!source || !pattern.sources.includes(source.id)) {
                errors.add("pattern.unknown", [...path, "pattern"], { sources: [...pattern.sources] });
            }
            else
                checkVariant(source, type, choice.variant, capabilities, [...path, "variant"], errors);
        }
    }
    if (active)
        checkDefaults(active, config, capabilities, errors);
    if (!own(capabilities.fonts, config.identity.fonts)) {
        errors.add("font.unavailable", ["identity", "fonts"], { available: Object.keys(capabilities.fonts).sort() });
    }
    if (active?.kind === "concrete") {
        const max = active.identity?.radius?.max;
        if (max !== undefined && config.identity.radius > max) {
            errors.add("identity.incompatible", ["identity", "radius"], { pattern: active.id, max });
        }
    }
}
/** A default fills an absent choice only if the renderer can draw it; it is never replaced silently. */
function checkDefaults(active, config, capabilities, errors) {
    const chosen = own(config.preferences, active.id)?.sections;
    for (const { id, type } of capabilities.sections) {
        if (own(chosen, id))
            continue;
        const section = own(active.sections, type);
        const variant = section && (typeof section.default === "string" ? section.default : section.default.variant);
        const offered = own(capabilities.renderers, type) ?? [];
        if (variant !== undefined && !offered.includes(variant)) {
            errors.add("variant.unsupported", ["preferences", active.id, "sections", id], { type, offered: [...offered], default: variant });
        }
    }
}
function checkVariant(pattern, type, variant, capabilities, path, errors) {
    const allowed = own(pattern.sections, type)?.variants ?? [];
    if (!allowed.includes(variant))
        errors.add("variant.not-allowed", path, { pattern: pattern.id, type, allowed: [...allowed] });
    else if (!own(capabilities.renderers, type)?.includes(variant)) {
        errors.add("variant.unsupported", path, { type, offered: [...(own(capabilities.renderers, type) ?? [])] });
    }
}
function checkControls(pattern, values, path, errors) {
    let valid = true;
    for (const [id, value] of Object.entries(values)) {
        const definition = own(pattern.controls, id);
        if (!definition) {
            errors.add("control.unknown", [...path, id], { pattern: pattern.id });
            valid = false;
        }
        else if (!inDomain(definition, value)) {
            errors.add("control.invalid", [...path, id], domain(definition));
            valid = false;
        }
    }
    if (!valid)
        return;
    const effective = effectiveControls(pattern, values);
    for (const constraint of pattern.constraints) {
        const target = effective.get(constraint.target);
        if (effective.get(constraint.control) === constraint.equals && target !== undefined && !constraint.allowed.includes(target)) {
            errors.add("constraint.violated", [...path, constraint.target], {
                control: constraint.control,
                equals: constraint.equals,
                allowed: [...constraint.allowed],
            });
        }
    }
}
export function effectiveControls(pattern, values) {
    return new Map(Object.entries(pattern.controls).map(([id, definition]) => [id, own(values, id) ?? definition.default]));
}
export function inDomain(definition, value) {
    if (definition.kind === "choice")
        return typeof value === "string" && definition.values.includes(value);
    if (typeof value !== "number" || value < definition.min || value > definition.max)
        return false;
    const steps = (value - definition.min) / definition.step;
    return Math.abs(steps - Math.round(steps)) < 1e-9;
}
function domain(definition) {
    return definition.kind === "choice"
        ? { kind: "choice", values: [...definition.values] }
        : { kind: "range", min: definition.min, max: definition.max, step: definition.step };
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
