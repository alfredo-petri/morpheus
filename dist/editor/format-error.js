/** Formats one structured design, migration or preset error for already-resolved catalogs. */
export function formatDesignErrorWithMessages(error, messages, locale) {
    const internal = messages;
    const base = internal[`error.${error.code}`] ?? internal["error.editor.config-invalid"] ?? "";
    const reason = error.reason;
    const details = [];
    if (typeof reason.ratio === "number" && Number.isFinite(reason.ratio)) {
        details.push(new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(reason.ratio));
    }
    if (typeof reason.minimum === "number" && Number.isFinite(reason.minimum)) {
        details.push(new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(reason.minimum));
    }
    if (typeof reason.max === "number" && Number.isFinite(reason.max)) {
        details.push(new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(reason.max));
    }
    return details.length === 0 ? base : `${base} (${details.join(" / ")})`;
}
