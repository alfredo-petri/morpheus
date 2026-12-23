import { deepFreeze, isRecord, own, sameData } from "./own.ts"
import { configSchema, parse } from "./schema.ts"
import type { DesignChange, DesignConfig, DesignError, DiffOptions, DiffResult, HybridPattern, JsonValue, Path } from "./types.ts"
import { checkComparableVersions } from "./versions.ts"

/**
 * Structural differences from `before` to `after`, two stored configurations of the same context,
 * schema and pattern versions. Pure; the result is frozen and sorted by path. With `options.manifest`
 * and an active Hybrid, changes to the profiles of the sources used by its sections are effective.
 */
export function diffDesign(before: unknown, after: unknown, options?: DiffOptions): DiffResult {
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
      effective: effective(path, kind, from, to, right, options),
    })
  })
  changes.sort((a, b) => comparePaths(a.path, b.path))
  return { ok: true, value: deepFreeze(changes) }
}

type Emit = (path: Path, kind: DesignChange["kind"], before?: JsonValue, after?: JsonValue) => void

function walk(before: JsonValue, after: JsonValue, path: Path, emit: Emit) {
  if (isRecord(before) && isRecord(after)) {
    const left = before as Record<string, JsonValue | undefined>
    const right = after as Record<string, JsonValue | undefined>
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const leftValue = Object.hasOwn(left, key) ? left[key] : undefined
      const rightValue = Object.hasOwn(right, key) ? right[key] : undefined
      if (leftValue === undefined && rightValue === undefined) continue
      if (leftValue !== undefined && rightValue !== undefined) walk(leftValue, rightValue, [...path, key], emit)
      else if (leftValue !== undefined) emit([...path, key], "removed", leftValue)
      else emit([...path, key], "added", undefined, rightValue)
    }
    return
  }
  if (!sameData(before, after)) emit(path, "changed", before, after)
}

function effective(
  path: Path,
  kind: DesignChange["kind"],
  beforeValue: JsonValue | undefined,
  afterValue: JsonValue | undefined,
  after: DesignConfig,
  options?: DiffOptions,
): boolean {
  const [root, profile] = path
  if (root === "preferences") {
    if (profile === undefined || profile === after.activePattern || typeof profile !== "string") return true
    return sourceEffective(path, profile, kind, beforeValue, afterValue, after, options)
  }
  return root === "identity" || root === "activePattern" || root === "patterns"
}

/** With the manifest, an active Hybrid also makes the profiles of its used sources effective. */
function sourceEffective(
  path: Path,
  profile: string,
  kind: DesignChange["kind"],
  beforeValue: JsonValue | undefined,
  afterValue: JsonValue | undefined,
  after: DesignConfig,
  options?: DiffOptions,
): boolean {
  if (!options || typeof profile !== "string") return false
  const active = options.manifest.patterns.find(pattern => pattern.id === after.activePattern)
  if (active?.kind !== "hybrid" || !usedSources(active, after).has(profile)) return false
  // A control the Hybrid defines itself prevails over a source control with the same ID.
  const [, , field, id] = path
  if (field !== "controls") return true
  if (id !== undefined) return !Object.hasOwn(active.controls, String(id))
  // Without an ID in the path the change adds or removes the whole controls object: it is
  // effective only when at least one of its control IDs is not shadowed by the Hybrid.
  const controls = kind === "removed" ? beforeValue : afterValue
  return isRecord(controls) && Object.keys(controls).some(controlId => !Object.hasOwn(active.controls, controlId))
}

/** Sources named by the Hybrid's section defaults or by the configuration's Hybrid section choices. */
function usedSources(active: HybridPattern, config: DesignConfig): Set<string> {
  const used = new Set<string>()
  for (const section of Object.values(active.sections)) used.add(section.default.pattern)
  const chosen = own(config.preferences, active.id)?.sections
  if (chosen) for (const choice of Object.values(chosen)) if (choice.pattern !== undefined) used.add(choice.pattern)
  return used
}

function comparePaths(a: Path, b: Path): number {
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const left = String(a[index])
    const right = String(b[index])
    if (left !== right) return left < right ? -1 : 1
  }
  return a.length - b.length
}
