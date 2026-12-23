import { editorMessages, formatDesignError } from "../../editor/messages.js";
const FALLBACKS = editorMessages.en;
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
export function enumLabel(messages, value, fallbackKey = "error.editor.config-invalid") {
    return messageFor(messages, `ui.value.${value}`, fallbackKey);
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
export function sectionLabel(messages, section) {
    const value = messages[`label.section.${section}`];
    return value ?? section;
}
export function variantLabel(messages, labels, variant, pattern) {
    const human = (value) => value !== undefined && value.length > 0 && value !== variant ? value : undefined;
    const table = messages;
    for (const [type, variants] of Object.entries(labels.variants ?? {})) {
        const value = human(variants[variant]?.label);
        if (value)
            return value;
        if (pattern !== undefined) {
            const catalog = human(table[`label.variant.${type}.${variant}`]);
            if (catalog)
                return catalog;
        }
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
    const key = `error.${code}`;
    const table = messages;
    if (table[key] !== undefined || FALLBACK_TABLE[key] !== undefined) {
        return messageFor(messages, key);
    }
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
