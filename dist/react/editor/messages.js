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
    if (sectionType === undefined)
        return variant;
    const human = (value) => value !== undefined && value.length > 0 && value !== variant ? value : undefined;
    const hostLabel = human(labels.variants?.[sectionType]?.[variant]?.label);
    if (hostLabel)
        return hostLabel;
    const catalog = human(messages[`label.variant.${sectionType}.${variant}`]);
    return catalog ?? variant;
}
export function labeledError(error, messages, locale, reason) {
    return formatDesignError({ code: error, path: [], reason: reason ?? {} }, messages, locale);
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
