import { deepFreeze, isRecord } from "./own.ts"
import { configSchema, parse } from "./schema.ts"
import type { DesignChange, DesignConfig, DesignError, DiffResult, JsonValue, Path } from "./types.ts"
import { checkComparableVersions } from "./versions.ts"

/**
 * Structural differences from `before` to `after`, two stored configurations of the same context,
 * schema and pattern versions. Pure; the result is frozen and sorted by path.
 */
export function diffDesign(before: unknown, after: unknown): DiffResult {
  const versions = checkComparableVersions(before, after)
  if (versions.length > 0) return { ok: false, errors: versions }
  const errors: DesignError[] = []
  const sides: DesignConfig[] = []
  for (const [side, value] of [["before", before], ["after", after]] as const) {
    const parsed = parse(configSchema, value, "schema.invalid")
    if (parsed.ok) sides.push(parsed.data)
    else errors.push(...parsed.errors.map(error => ({ ...error, reason: { ...error.reason, side } })))
  }
  const [left, right] = sides
  if (errors.length > 0 || !left || !right) return { ok: false, errors }
  const fields = (["organization", "surface"] as const).filter(field => left.context[field] !== right.context[field])
  if (fields.length > 0) return { ok: false, errors: [{ code: "context.mismatch", path: ["context"], reason: { fields } }] }

  const changes: DesignChange[] = []
  walk(left as unknown as JsonValue, right as unknown as JsonValue, [], (path, kind, from, to) => {
    changes.push({
      path,
      kind,
      ...(from === undefined ? {} : { before: structuredClone(from) }),
      ...(to === undefined ? {} : { after: structuredClone(to) }),
      effective: effective(path, right),
    })
  })
  changes.sort((a, b) => comparePaths(a.path, b.path))
  return { ok: true, value: deepFreeze(changes) }
}

type Emit = (path: Path, kind: DesignChange["kind"], before?: JsonValue, after?: JsonValue) => void

function walk(before: JsonValue, after: JsonValue, path: Path, emit: Emit) {
  if (isRecord(before) && isRecord(after)) {
    const left = before as Record<string, JsonValue>
    const right = after as Record<string, JsonValue>
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const inLeft = Object.hasOwn(left, key)
      const inRight = Object.hasOwn(right, key)
      if (inLeft && inRight) walk(left[key] as JsonValue, right[key] as JsonValue, [...path, key], emit)
      else if (inLeft) emit([...path, key], "removed", left[key])
      else emit([...path, key], "added", undefined, right[key])
    }
    return
  }
  if (!equal(before, after)) emit(path, "changed", before, after)
}

function equal(a: JsonValue, b: JsonValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function effective(path: Path, after: DesignConfig): boolean {
  const [root, profile] = path
  if (root === "preferences") return profile === undefined || profile === after.activePattern
  return root === "identity" || root === "activePattern" || root === "patterns"
}

function comparePaths(a: Path, b: Path): number {
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const left = String(a[index])
    const right = String(b[index])
    if (left !== right) return left < right ? -1 : 1
  }
  return a.length - b.length
}
