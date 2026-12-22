import { controlProperty } from "../core/own.ts"
import type { DesignResolution } from "../core/types.ts"

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Surface DOM attributes derived from a resolution: the active pattern and one
 * `data-morpheus-control-<kebab>` per choice control. Never identity. Kebab collisions or IDs
 * that cannot form a distinct attribute name throw `TypeError` before any attribute is emitted.
 */
export function surfaceAttributes(resolution: DesignResolution): Readonly<Record<`data-morpheus-${string}`, string>> {
  if (!isPlainObject(resolution)) throw new TypeError("surfaceAttributes expects a resolution object")
  const pattern = resolution.pattern
  if (!isPlainObject(pattern) || typeof pattern.id !== "string" || pattern.id.length === 0) {
    throw new TypeError("surfaceAttributes expects a resolution with an active pattern")
  }
  const controls: unknown = resolution.controls
  if (!isPlainObject(controls)) throw new TypeError("surfaceAttributes expects resolution controls")
  const entries: [`data-morpheus-${string}`, string][] = [["data-morpheus-pattern", pattern.id]]
  const seen = new Set<string>(["data-morpheus-pattern"])
  for (const [id, control] of Object.entries(controls)) {
    if (!isPlainObject(control)) throw new TypeError("surfaceAttributes expects applied controls")
    if (control.kind !== "choice") continue
    if (typeof control.value !== "string") throw new TypeError("Choice control values must be strings")
    const property = controlProperty(id)
    if (!property) {
      throw new TypeError("Choice control ID cannot form a distinct kebab attribute name")
    }
    const name = `data-morpheus-control-${property.slice("--morpheus-control-".length)}` as const
    if (seen.has(name)) {
      throw new TypeError("Choice controls collide on the same kebab attribute name")
    }
    seen.add(name)
    entries.push([name, control.value])
  }
  return Object.freeze(Object.fromEntries(entries) as Record<`data-morpheus-${string}`, string>)
}
