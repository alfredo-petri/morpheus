import { en } from "../../editor/catalog-en.js";
import { formatDesignErrorWithMessages as formatDesignError } from "../../editor/format-error.js";
const FALLBACKS = en;
const FALLBACK_TABLE = FALLBACKS;
export function messageFor(messages, key, fallbackKey) {
    const table = messages;
    const value = table[key] ?? FALLBACK_TABLE[key];
    if (value !== undefined)
        return value;
    if (fallbackKey !== undefined) {
        const fallback = table[fallbackKey] ?? FALLBACK_TABLE[fallbackKey];
        if (fallback !== undefined)
            return fallback;
    }
    return FALLBACK_TABLE["error.editor.config-invalid"] ?? "";
}
export function enumLabel(messages, value) {
    const table = messages;
    const key = `ui.value.${value}`;
    return table[key] ?? FALLBACK_TABLE[key] ?? value;
}
export function patternLabel(messages, labels, pattern) {
    return labels.patterns?.[pattern]?.label ?? (() => {
        const key = `label.pattern.${pattern}`;
        const value = messages[key];
        return value ?? pattern;
    })();
}
export function controlLabel(messages, labels, pattern, control) {
    return labels.controls?.[pattern]?.[control]?.label ?? (() => {
        const value = messages[`label.control.${pattern}.${control}`];
        return value ?? control;
    })();
}
export function sectionLabel(messages, sectionType) {
    const value = messages[`label.section.${sectionType}`];
    return value ?? sectionType;
}
export function variantLabel(messages, labels, variant, sectionType) {
    const human = (value) => value !== undefined && value.length > 0 && value !== variant ? value : undefined;
    const table = messages;
    if (sectionType !== undefined) {
        const hostLabel = human(labels.variants?.[sectionType]?.[variant]?.label);
        if (hostLabel)
            return hostLabel;
        const catalog = human(table[`label.variant.${sectionType}.${variant}`]);
        if (catalog)
            return catalog;
        return variant;
    }
    // Only used when a caller has no section type; never borrow the label of another section.
    for (const variants of Object.values(labels.variants ?? {})) {
        const value = human(variants[variant]?.label);
        if (value)
            return value;
    }
    for (const key of Object.keys(table)) {
        if (key.startsWith("label.variant.") && key.endsWith(`.${variant}`)) {
            const value = human(table[key]);
            if (value)
                return value;
        }
    }
    return variant;
}
export function labeledError(error, messages, locale, reason) {
    const code = typeof error === "string" ? error : error;
    return formatDesignError({ code: code, path: [], reason: reason ?? {} }, messages, locale);
}
export function errorMessage(messages, code) {
    return messageFor(messages, `error.${code}`, "error.editor.config-invalid");
}
export function policyReason(error, messages, locale) {
    const base = errorMessage(messages, error.code);
    if (error.errors !== undefined && error.errors.length > 0) {
        return error.errors.map(item => formatDesignError(item, messages, locale)).join(" ");
    }
    return base;
}
