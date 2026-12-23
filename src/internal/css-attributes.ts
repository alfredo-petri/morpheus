import { controlProperty } from "../core/own.ts"
import type { DesignResolution } from "../core/types.ts"

function fail(): never {
  throw TypeError("attributes")
}

/**
 * Surface attributes derived from a resolution: active pattern and one
 * `data-morpheus-control-<kebab>` per choice control, never identity. Refuses kebab collisions
 * and IDs that cannot form a distinct attribute name before emitting anything.
 */
export function surfaceAttributes(resolution: DesignResolution): Readonly<Record<`data-morpheus-${string}`, string>> {
  if (!resolution || typeof resolution !== "object" || !resolution.pattern || !resolution.controls) fail()
  const attributes: Record<string, string> = { "data-morpheus-pattern": resolution.pattern.id }
  for (const [id, control] of Object.entries(resolution.controls)) {
    if (control.kind !== "choice") continue
    const property = controlProperty(id)
    if (!property) fail()
    const name = `data-morpheus-control-${property.slice(19)}`
    if (Object.hasOwn(attributes, name)) fail()
    attributes[name] = control.value
  }
  return Object.freeze(attributes) as Readonly<Record<`data-morpheus-${string}`, string>>
}
