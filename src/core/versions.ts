import { isRecord } from "./own.ts"
import { SCHEMA_VERSIONS } from "./schema.ts"
import type { DesignError, DesignManifest, MigrationError } from "./types.ts"

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

/** Negative, zero or positive as `a` is older than, equal to or newer than `b`. Both are exact versions. */
export function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number)
  const right = b.split(".").map(Number)
  for (let index = 0; index < 3; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

const LATEST_SCHEMA = Math.max(...SCHEMA_VERSIONS)

function unsupportedSchema(): DesignError {
  return { code: "schema.unsupported-version", path: ["schemaVersion"], reason: { supported: [...SCHEMA_VERSIONS] } }
}

/**
 * Versions of stored data against this library and manifest: older ones need a migration, newer
 * ones are unsupported. Missing or malformed versions are left to schema validation.
 */
export function checkStoredVersions(config: unknown, manifest: DesignManifest): (DesignError | MigrationError)[] {
  if (!isRecord(config)) return []
  const schemaVersion = config.schemaVersion
  if (typeof schemaVersion === "number" && Number.isInteger(schemaVersion)) {
    if (schemaVersion > LATEST_SCHEMA) return [unsupportedSchema()]
    if (!SCHEMA_VERSIONS.some(supported => supported === schemaVersion)) {
      return [{ code: "migration.required", path: ["schemaVersion"], reason: { stored: schemaVersion, supported: [...SCHEMA_VERSIONS] } }]
    }
  }
  const stored = isRecord(config.patterns) ? config.patterns : {}
  const newer: DesignError[] = []
  const older: MigrationError[] = []
  for (const pattern of manifest.patterns) {
    const version = Object.hasOwn(stored, pattern.id) ? stored[pattern.id] : undefined
    if (typeof version !== "string" || !SEMVER.test(version)) continue
    const order = compareVersions(version, pattern.version)
    if (order > 0) newer.push({ code: "schema.unsupported-version", path: ["patterns", pattern.id], reason: { stored: version, registered: pattern.version } })
    else if (order < 0) older.push({ code: "migration.required", path: ["patterns", pattern.id], reason: { stored: version, registered: pattern.version } })
  }
  return newer.length > 0 ? newer : older
}

/** Versions of two stored configurations against each other, before they can be compared. */
export function checkComparableVersions(before: unknown, after: unknown): (DesignError | MigrationError)[] {
  const left = isRecord(before) ? before : {}
  const right = isRecord(after) ? after : {}
  for (const side of [left, right]) {
    if (typeof side.schemaVersion === "number" && Number.isInteger(side.schemaVersion) && side.schemaVersion > LATEST_SCHEMA) return [unsupportedSchema()]
  }
  if (Number.isInteger(left.schemaVersion) && Number.isInteger(right.schemaVersion) && left.schemaVersion !== right.schemaVersion) {
    return [{ code: "migration.required", path: ["schemaVersion"], reason: { before: left.schemaVersion, after: right.schemaVersion } }]
  }
  const errors: MigrationError[] = []
  const a = isRecord(left.patterns) ? left.patterns : {}
  const b = isRecord(right.patterns) ? right.patterns : {}
  for (const id of Object.keys(a).sort()) {
    const [older, newer] = [a[id], Object.hasOwn(b, id) ? b[id] : undefined]
    if (typeof older !== "string" || typeof newer !== "string" || !SEMVER.test(older) || !SEMVER.test(newer)) continue
    if (older !== newer) errors.push({ code: "migration.required", path: ["patterns", id], reason: { before: older, after: newer } })
  }
  return errors
}
