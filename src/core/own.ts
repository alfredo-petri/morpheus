/**
 * Read a record entry by an ID from the configuration or the host. IDs such as `constructor`
 * pass the ID pattern, so only own properties count; inherited ones read as absent.
 */
export function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined
}

const NAME = /^--morphic-[a-z0-9]+(-[a-z0-9]+)*$/

/** CSS custom property of a range control, or undefined if the ID cannot form a valid name. */
export function controlProperty(id: string): `--morphic-control-${string}` | undefined {
  const name = `--morphic-control-${id.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/_/g, "-").toLowerCase()}` as const
  return NAME.test(name) ? name : undefined
}

export function isMorphicProperty(name: string): boolean {
  return NAME.test(name)
}

/** Freeze a value and everything it contains. */
export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) deepFreeze(item)
    Object.freeze(value)
  }
  return value
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
