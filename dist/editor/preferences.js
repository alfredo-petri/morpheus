import { z } from "zod";
import { deepFreeze, isRecord } from "../core/own.js";
import { editorMessages } from "./messages.js";
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const LOCALE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;
const ALL_KEYS = [
    "locale", "theme", "motion", "editorDensity", "editorPanel", "previewWidths", "previewTheme",
    "previewMotion", "previewDefaultWidth", "previewCompare", "historyDepth", "undoAfterSave", "leaveWithUnsaved",
];
const HOST_KEYS = [
    "locale", "theme", "motion", "editorDensity", "editorPanel", "previewWidths", "historyDepth", "undoAfterSave", "leaveWithUnsaved",
];
const ORGANIZATION_KEYS = [
    "theme", "motion", "editorDensity", "editorPanel", "previewWidths", "historyDepth", "undoAfterSave", "leaveWithUnsaved",
];
const USER_KEYS = [
    "locale", "theme", "motion", "editorDensity", "editorPanel", "previewTheme", "previewMotion",
    "previewDefaultWidth", "previewCompare", "historyDepth", "undoAfterSave", "leaveWithUnsaved",
];
const USER_EDITABLE_KEYS = USER_KEYS;
const themeSchema = z.enum(["light", "dark", "system", "inherit"]);
const motionSchema = z.enum(["full", "reduced", "system"]);
const densitySchema = z.enum(["comfortable", "compact"]);
const panelSchema = z.enum(["start", "end"]);
const previewThemeSchema = z.enum(["editor", "light", "dark", "system"]);
const previewMotionSchema = z.enum(["editor", "full", "reduced"]);
const compareSchema = z.enum(["working", "published"]);
const undoAfterSaveSchema = z.enum(["keep", "clear"]);
const leaveSchema = z.enum(["confirm", "always-confirm"]);
const MESSAGE_KEYS = new Set(Object.keys(editorMessages.en));
function parseWidths(value) {
    if (!Array.isArray(value))
        return { ok: false, issue: "invalid-type" };
    if (value.length === 0)
        return { ok: false, issue: "empty" };
    const seen = new Set();
    for (const item of value) {
        if (typeof item !== "number" || !Number.isFinite(item))
            return { ok: false, issue: "invalid-type" };
        if (!Number.isInteger(item))
            return { ok: false, issue: "not-integer" };
        if (item < 280 || item > 2560)
            return { ok: false, issue: "out-of-range" };
        if (seen.has(item))
            return { ok: false, issue: "duplicate" };
        seen.add(item);
    }
    return { ok: true, value: [...value].sort((a, b) => a - b) };
}
function parseDefaultWidth(value) {
    if (typeof value !== "number" || !Number.isFinite(value))
        return { ok: false, issue: "invalid-type" };
    if (!Number.isInteger(value) || value < 280 || value > 2560)
        return { ok: false, issue: "out-of-domain" };
    return { ok: true, value };
}
function parseHistoryDepth(value) {
    if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value))
        return { ok: false, issue: "invalid-type" };
    if (value < 1 || value > 200)
        return { ok: false, issue: "out-of-range" };
    return { ok: true, value };
}
function parseEnum(schema, value) {
    const parsed = schema.safeParse(value);
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, issue: "invalid-value" };
}
function parseKey(key, value) {
    switch (key) {
        case "locale":
            return typeof value === "string" && LOCALE.test(value) ? { ok: true, value } : { ok: false, issue: "locale-invalid" };
        case "theme": return parseEnum(themeSchema, value);
        case "motion": return parseEnum(motionSchema, value);
        case "editorDensity": return parseEnum(densitySchema, value);
        case "editorPanel": return parseEnum(panelSchema, value);
        case "previewWidths": return parseWidths(value);
        case "previewTheme": return parseEnum(previewThemeSchema, value);
        case "previewMotion": return parseEnum(previewMotionSchema, value);
        case "previewDefaultWidth": return parseDefaultWidth(value);
        case "previewCompare": return parseEnum(compareSchema, value);
        case "historyDepth": return parseHistoryDepth(value);
        case "undoAfterSave": return parseEnum(undoAfterSaveSchema, value);
        case "leaveWithUnsaved": return parseEnum(leaveSchema, value);
    }
}
function parseLayer(raw, layer, allowed, locked) {
    if (raw === undefined)
        return { ok: true, values: {} };
    if (!isRecord(raw))
        return { ok: false, issue: "layer-invalid" };
    const values = {};
    for (const [key, value] of Object.entries(raw)) {
        if (!ALL_KEYS.includes(key)) {
            return { ok: false, issue: "unknown-key", extra: { key } };
        }
        const option = key;
        if (!allowed.includes(option))
            return { ok: false, option, issue: "out-of-scope" };
        if (layer !== "host" && locked.includes(option))
            return { ok: false, option, issue: "locked" };
        const parsed = parseKey(option, value);
        if (!parsed.ok)
            return { ok: false, option, issue: parsed.issue };
        values[option] = parsed.value;
    }
    return { ok: true, values };
}
function inspectCatalogs(input) {
    if (input === undefined)
        return { ok: true, raw: {}, orderedLocales: [] };
    if (!isRecord(input))
        return { ok: false };
    const raw = {};
    const locales = [];
    for (const [locale, value] of Object.entries(input)) {
        if (!LOCALE.test(locale) || !isRecord(value))
            return { ok: false };
        for (const [key, text] of Object.entries(value)) {
            if (!MESSAGE_KEYS.has(key) || typeof text !== "string" || text.length === 0)
                return { ok: false };
        }
        raw[locale] = value;
        locales.push(locale);
    }
    locales.sort();
    return { ok: true, raw, orderedLocales: locales };
}
function inspectLocked(input) {
    if (input === undefined)
        return [];
    if (!Array.isArray(input))
        return null;
    const seen = new Set();
    for (const item of input) {
        if (typeof item !== "string" || !ALL_KEYS.includes(item))
            return null;
        seen.add(item);
    }
    return ALL_KEYS.filter(key => seen.has(key));
}
function cleanText(value, max) {
    if (typeof value !== "string" || value.length === 0 || value.length > max)
        return undefined;
    if (/[\u0000-\u001f\u007f]/.test(value))
        return undefined;
    return value;
}
function cleanLabel(value) {
    if (!isRecord(value))
        return undefined;
    const label = cleanText(value.label, 128);
    if (label === undefined)
        return undefined;
    if (value.description === undefined)
        return { label };
    const description = cleanText(value.description, 256);
    return description === undefined ? undefined : { label, description };
}
function cleanLabelsMap(value) {
    if (!isRecord(value))
        return undefined;
    const result = {};
    for (const [id, raw] of Object.entries(value)) {
        if (!ID.test(id))
            continue;
        const label = cleanLabel(raw);
        if (label)
            result[id] = label;
    }
    return result;
}
function cleanNestedLabels(value) {
    if (!isRecord(value))
        return undefined;
    const result = {};
    for (const [outer, innerRaw] of Object.entries(value)) {
        if (!ID.test(outer))
            continue;
        const inner = cleanLabelsMap(innerRaw);
        if (inner)
            result[outer] = inner;
    }
    return result;
}
function cleanLabels(raw) {
    if (!isRecord(raw))
        return {};
    const patterns = cleanLabelsMap(raw.patterns);
    const controls = cleanNestedLabels(raw.controls);
    const variants = cleanNestedLabels(raw.variants);
    return {
        ...(patterns && Object.keys(patterns).length > 0 ? { patterns } : {}),
        ...(controls && Object.keys(controls).length > 0 ? { controls } : {}),
        ...(variants && Object.keys(variants).length > 0 ? { variants } : {}),
    };
}
function normalizeLabels(labels) {
    const patterns = {};
    for (const id of Object.keys(labels.patterns ?? {}).sort())
        patterns[id] = { ...labels.patterns[id] };
    const controls = {};
    for (const outer of Object.keys(labels.controls ?? {}).sort()) {
        const inner = {};
        for (const id of Object.keys(labels.controls[outer] ?? {}).sort())
            inner[id] = { ...labels.controls[outer][id] };
        controls[outer] = inner;
    }
    const variants = {};
    for (const outer of Object.keys(labels.variants ?? {}).sort()) {
        const inner = {};
        for (const id of Object.keys(labels.variants[outer] ?? {}).sort())
            inner[id] = { ...labels.variants[outer][id] };
        variants[outer] = inner;
    }
    return {
        ...(Object.keys(patterns).length > 0 ? { patterns } : {}),
        ...(Object.keys(controls).length > 0 ? { controls } : {}),
        ...(Object.keys(variants).length > 0 ? { variants } : {}),
    };
}
/** Effective catalogs: built-ins plus host additions completed from the base catalog. */
export function buildCatalogs(base, added, onMissing) {
    const all = {
        en: editorMessages.en,
        "pt-BR": editorMessages["pt-BR"],
    };
    for (const [locale, partial] of Object.entries(added)) {
        const missing = Object.keys(editorMessages.en).filter(key => !Object.hasOwn(partial, key)).sort();
        if (missing.length > 0)
            onMissing?.(missing);
        const completed = { ...base };
        for (const key of Object.keys(editorMessages.en)) {
            const present = partial[key];
            if (present !== undefined)
                completed[key] = present;
        }
        all[locale] = completed;
    }
    return all;
}
const DEFAULT_VALUES = {
    locale: "en",
    theme: "system",
    motion: "system",
    editorDensity: "comfortable",
    editorPanel: "end",
    previewWidths: [360, 768, 1280],
    previewTheme: "editor",
    previewMotion: "editor",
    previewDefaultWidth: 768,
    previewCompare: "working",
    historyDepth: 50,
    undoAfterSave: "keep",
    leaveWithUnsaved: "confirm",
};
/**
 * Pure preference resolver: guarantees first, then host, organization and user. Invalid
 * organization and user layers are discarded whole with a diagnostic; an invalid host layer
 * rejects the resolution. No DOM, storage or matchMedia.
 */
export function resolveEditorPreferences(input) {
    const hostRaw = input.host;
    if (hostRaw !== undefined && !isRecord(hostRaw)) {
        return failure(undefined, "layer-invalid");
    }
    if (input.systemReducedMotion !== undefined && typeof input.systemReducedMotion !== "boolean") {
        return failure(undefined, "layer-invalid");
    }
    if (input.inheritedTheme !== undefined && input.inheritedTheme !== "light" && input.inheritedTheme !== "dark") {
        return failure(undefined, "layer-invalid");
    }
    const catalogsInspection = inspectCatalogs(input.catalogs);
    if (!catalogsInspection.ok)
        return failure(undefined, "catalogs");
    const locked = inspectLocked(input.lockedOptions);
    if (!locked)
        return failure(undefined, "locked-options");
    const diagnostics = [];
    const host = parseLayer(hostRaw, "host", HOST_KEYS, []);
    if (!host.ok)
        return failure(host.option, host.issue);
    const hostValues = { ...host.values };
    // Determine the host default language and base catalog before completing additions.
    let hostLocale = "en";
    if (hostValues.locale !== undefined) {
        const requested = String(hostValues.locale);
        if (Object.hasOwn(catalogsInspection.raw, requested) || requested === "en" || requested === "pt-BR") {
            hostLocale = requested;
        }
        else {
            diagnostics.push({ code: "locale-fallback", layer: "host", option: "locale", reason: { issue: "missing-catalog" } });
        }
    }
    const hostCatalogRaw = hostLocale === "en"
        ? { ...editorMessages.en }
        : hostLocale === "pt-BR"
            ? { ...editorMessages["pt-BR"] }
            : catalogsInspection.raw[hostLocale] ?? undefined;
    const hostComplete = hostCatalogRaw !== undefined
        && Object.keys(editorMessages.en).every(key => Object.hasOwn(hostCatalogRaw, key));
    const base = hostComplete && hostCatalogRaw ? { ...hostCatalogRaw } : { ...editorMessages.en };
    const effectiveCatalogs = buildCatalogs(base, catalogsInspection.raw, missing => {
        diagnostics.push({ code: "locale-fallback", layer: "host", option: "locale", reason: { keys: [...missing] } });
    });
    // Ensure a completed host catalog reflects the host language itself.
    if (hostLocale !== "en" && hostLocale !== "pt-BR" && Object.hasOwn(catalogsInspection.raw, hostLocale)) {
        // Already completed above; nothing else to do.
    }
    const rawValues = { ...DEFAULT_VALUES, locale: hostLocale };
    for (const key of HOST_KEYS) {
        if (key === "locale")
            continue;
        if (hostValues[key] !== undefined)
            rawValues[key] = hostValues[key];
    }
    const applyLayer = (raw, layer) => {
        const result = parseLayer(raw, layer, layer === "organization" ? ORGANIZATION_KEYS : USER_KEYS, locked);
        if (!result.ok) {
            diagnostics.push({
                code: "editor.preferences-invalid",
                layer,
                ...(result.option ? { option: result.option } : {}),
                reason: { layer, issue: result.issue, ...(result.extra ?? {}) },
            });
            return null;
        }
        if (layer === "organization" && result.values.previewWidths !== undefined) {
            const hostWidths = rawValues.previewWidths;
            const next = result.values.previewWidths;
            if (!next.every(width => hostWidths.includes(width))) {
                diagnostics.push({
                    code: "editor.preferences-invalid",
                    layer,
                    option: "previewWidths",
                    reason: { layer, issue: "not-subset" },
                });
                return null;
            }
        }
        for (const [key, value] of Object.entries(result.values))
            rawValues[key] = value;
        return result.values;
    };
    applyLayer(input.organization, "organization");
    const appliedUser = applyLayer(input.user, "user");
    // Locale after user layer: missing catalog falls back to host language (then en).
    let effectiveLocale = hostLocale;
    const requestedUserLocale = appliedUser?.locale;
    if (typeof requestedUserLocale === "string") {
        const exists = Object.hasOwn(effectiveCatalogs, requestedUserLocale);
        if (exists)
            effectiveLocale = requestedUserLocale;
        else {
            effectiveLocale = hostLocale;
            diagnostics.push({ code: "locale-fallback", layer: "user", option: "locale", reason: { issue: "missing-catalog" } });
        }
    }
    const messages = effectiveCatalogs[effectiveLocale] ?? effectiveCatalogs.en ?? editorMessages.en;
    const widths = [...rawValues.previewWidths].sort((a, b) => a - b);
    const explicitWidth = rawValues.previewDefaultWidth;
    const userSetWidth = appliedUser !== null && Object.hasOwn(appliedUser, "previewDefaultWidth");
    let previewDefaultWidth;
    if (widths.includes(explicitWidth))
        previewDefaultWidth = explicitWidth;
    else {
        if (userSetWidth)
            diagnostics.push({ code: "obsolete-preferences", layer: "user", option: "previewDefaultWidth", reason: { issue: "outside-preview-widths" } });
        previewDefaultWidth = widths.includes(768) ? 768 : widths[0];
    }
    const chosenTheme = rawValues.theme;
    const chosenMotion = rawValues.motion;
    const chosenPreviewTheme = rawValues.previewTheme;
    const chosenPreviewMotion = rawValues.previewMotion;
    const systemReduced = input.systemReducedMotion === true;
    const effectiveTheme = chosenTheme === "inherit" ? (input.inheritedTheme ?? "system") : chosenTheme;
    const effectiveMotion = systemReduced || chosenMotion === "reduced"
        ? "reduced"
        : chosenMotion === "system" ? "full" : chosenMotion;
    const effectivePreviewTheme = chosenPreviewTheme === "editor"
        ? effectiveTheme
        : chosenPreviewTheme;
    const effectivePreviewMotion = chosenPreviewMotion === "editor"
        ? effectiveMotion
        : systemReduced ? "reduced" : chosenPreviewMotion;
    const values = {
        locale: effectiveLocale,
        theme: chosenTheme,
        motion: chosenMotion,
        editorDensity: rawValues.editorDensity,
        editorPanel: rawValues.editorPanel,
        previewWidths: widths,
        previewTheme: chosenPreviewTheme,
        previewMotion: chosenPreviewMotion,
        previewDefaultWidth,
        previewCompare: rawValues.previewCompare,
        historyDepth: rawValues.historyDepth,
        undoAfterSave: rawValues.undoAfterSave,
        leaveWithUnsaved: rawValues.leaveWithUnsaved,
    };
    const catalogs = {};
    for (const locale of Object.keys(effectiveCatalogs).sort()) {
        catalogs[locale] = deepFreeze(effectiveCatalogs[locale]);
    }
    const value = deepFreeze({
        locale: effectiveLocale,
        messages,
        availableLocales: Object.keys(effectiveCatalogs).sort(),
        catalogs,
        lockedOptions: [...locked],
        values,
        labels: normalizeLabels(cleanLabels(input.labels)),
        effective: {
            theme: effectiveTheme,
            motion: effectiveMotion,
            previewTheme: effectivePreviewTheme,
            previewMotion: effectivePreviewMotion,
        },
        diagnostics: deepFreeze(diagnostics),
    });
    return deepFreeze({ ok: true, value, diagnostics: value.diagnostics });
}
function failure(option, issue) {
    return deepFreeze({
        ok: false,
        error: {
            code: "editor.preferences-invalid",
            ...(option ? { option } : {}),
            reason: { layer: "host", issue },
        },
    });
}
/** Validated explicit user-layer keys, or empty when the layer is structurally invalid (discarded whole). */
export function extractValidUserLayer(raw, lockedOptions) {
    const result = parseLayer(raw, "user", USER_KEYS, [...lockedOptions]);
    if (!result.ok)
        return {};
    const values = {};
    for (const key of USER_EDITABLE_KEYS) {
        if (lockedOptions.includes(key))
            continue;
        if (result.values[key] !== undefined)
            values[key] = result.values[key];
    }
    return values;
}
/** Exported for the session's queue validation of one user patch. */
export function validateUserPatch(patch, context) {
    if (!isRecord(patch))
        return { ok: false, reason: { layer: "user", issue: "layer-invalid" } };
    const locked = inspectLocked(context.lockedOptions);
    if (!locked)
        return { ok: false, reason: { layer: "user", issue: "locked-options" } };
    const clean = {};
    for (const [key, value] of Object.entries(patch)) {
        if (!ALL_KEYS.includes(key))
            return { ok: false, reason: { layer: "user", issue: "unknown-key", key } };
        const option = key;
        if (!USER_EDITABLE_KEYS.includes(option)) {
            return { ok: false, option, reason: { layer: "user", issue: "out-of-scope" } };
        }
        if (locked.includes(option))
            return { ok: false, option, reason: { layer: "user", issue: "locked" } };
        if (option === "previewWidths")
            return { ok: false, option, reason: { layer: "user", issue: "out-of-scope" } };
        const parsed = parseKey(option, value);
        if (!parsed.ok)
            return { ok: false, option, reason: { layer: "user", issue: parsed.issue } };
        clean[option] = parsed.value;
    }
    const current = resolveEditorPreferences({
        host: context.host,
        ...(context.organization === undefined ? {} : { organization: context.organization }),
        ...(context.user === undefined ? {} : { user: context.user }),
        ...(context.lockedOptions === undefined ? {} : { lockedOptions: context.lockedOptions }),
        ...(context.catalogs === undefined ? {} : { catalogs: context.catalogs }),
        ...(context.systemReducedMotion === undefined ? {} : { systemReducedMotion: context.systemReducedMotion }),
        ...(context.inheritedTheme === undefined ? {} : { inheritedTheme: context.inheritedTheme }),
        ...(context.labels === undefined ? {} : { labels: context.labels }),
    });
    if (!current.ok) {
        if (current.error.code === "editor.session-expired")
            return { ok: false, reason: current.error.reason };
        return { ok: false, ...(current.error.option ? { option: current.error.option } : {}), reason: current.error.reason };
    }
    // Build the normalized user layer for the unlocked keys: current resolved values, the
    // session's user layer and then the patch. Locked keys belong to host/organization layers
    // and are never synthesized into the user layer or handed to persistUser.
    const lockedKeys = new Set(locked);
    const baseUser = {};
    for (const key of USER_EDITABLE_KEYS) {
        if (lockedKeys.has(key))
            continue;
        baseUser[key] = current.value.values[key];
    }
    if (isRecord(context.user)) {
        for (const key of USER_EDITABLE_KEYS) {
            if (lockedKeys.has(key))
                continue;
            if (Object.hasOwn(context.user, key))
                baseUser[key] = context.user[key];
        }
    }
    for (const [key, value] of Object.entries(clean)) {
        if (lockedKeys.has(key))
            continue;
        baseUser[key] = value;
    }
    const normalizedUser = baseUser;
    const accepted = resolveEditorPreferences({
        host: context.host,
        ...(context.organization === undefined ? {} : { organization: context.organization }),
        user: normalizedUser,
        ...(context.lockedOptions === undefined ? {} : { lockedOptions: context.lockedOptions }),
        ...(context.catalogs === undefined ? {} : { catalogs: context.catalogs }),
        ...(context.systemReducedMotion === undefined ? {} : { systemReducedMotion: context.systemReducedMotion }),
        ...(context.inheritedTheme === undefined ? {} : { inheritedTheme: context.inheritedTheme }),
        ...(context.labels === undefined ? {} : { labels: context.labels }),
    });
    if (!accepted.ok) {
        if (accepted.error.code === "editor.session-expired")
            return { ok: false, reason: accepted.error.reason };
        return { ok: false, ...(accepted.error.option ? { option: accepted.error.option } : {}), reason: accepted.error.reason };
    }
    // The normalized user value keeps the chosen locale even when its catalog is missing.
    return { ok: true, patch: clean, user: deepFreeze(normalizedUser) };
}
