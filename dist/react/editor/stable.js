/** Deterministic serialization of plain data, used to compare binding content instead of object identity. */
export function stableSerialize(value) {
    if (Array.isArray(value))
        return `[${value.map(stableSerialize).join(",")}]`;
    if (value !== null && typeof value === "object") {
        const record = value;
        return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${stableSerialize(record[key])}`).join(",")}}`;
    }
    if (value === undefined)
        return "undefined";
    return JSON.stringify(value) ?? "null";
}
