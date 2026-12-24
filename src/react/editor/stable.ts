/** Deterministic serialization of plain data, used to compare binding content instead of object identity. */
export function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${stableSerialize(record[key])}`).join(",")}}`
  }
  if (value === undefined) return "undefined"
  return JSON.stringify(value) ?? "null"
}
