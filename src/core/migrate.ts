import { deepFreeze } from "./own.ts"
import { configSchema, migrationRegistrySchema, parse, SCHEMA_VERSIONS } from "./schema.ts"
import type {
  ControlValue,
  DesignConfig,
  DesignManifest,
  MigrationError,
  MigrationLoss,
  MigrationPlan,
  MigrationPlanResult,
  MigrationRegistry,
  MigrationResult,
  MigrationStep,
  PatternMigration,
} from "./types.ts"
import { checkStoredVersions, compareVersions } from "./versions.ts"

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> }
type Profiles = Mutable<DesignConfig["preferences"]>

const LATEST_SCHEMA = Math.max(...SCHEMA_VERSIONS)

/**
 * Plans the migration of a stored configuration to the versions registered in `manifest`. Pure:
 * the plan holds a copy of the original, the migrated configuration and every loss to confirm.
 */
export function planMigration(input: { readonly config: unknown; readonly manifest: DesignManifest; readonly migrations: MigrationRegistry }): MigrationPlanResult {
  const versions = checkStoredVersions(input.config, input.manifest)
  if (versions.some(error => error.code === "schema.unsupported-version")) return { ok: false, errors: versions }
  const schema = versions.find(error => error.path[0] === "schemaVersion")
  if (schema) {
    // Only schema 1 exists, so no schema conversion is registered yet.
    return { ok: false, errors: [{ code: "migration.unavailable", path: ["schemaVersion"], reason: { from: schema.reason.stored, to: LATEST_SCHEMA } }] }
  }
  const registry = parse(migrationRegistrySchema, input.migrations, "schema.invalid", ["migrations"])
  if (!registry.ok) return registry
  const parsed = parse(configSchema, input.config, "schema.invalid")
  if (!parsed.ok) return parsed

  const config = structuredClone(parsed.data) as Mutable<DesignConfig>
  const steps: MigrationPlan["steps"][number][] = []
  const losses: MigrationLoss[] = []
  const errors: MigrationError[] = []
  for (const pattern of input.manifest.patterns) {
    let current = Object.hasOwn(config.patterns, pattern.id) ? config.patterns[pattern.id] : undefined
    if (current === undefined) continue
    while (compareVersions(current, pattern.version) < 0) {
      const from: string = current
      const candidates = registry.data.patterns.filter(migration =>
        migration.pattern === pattern.id && migration.from === from && compareVersions(migration.to, from) > 0)
      if (candidates.length > 1) {
        errors.push({ code: "migration.ambiguous", path: ["patterns", pattern.id], reason: { from, to: candidates.map(candidate => candidate.to).sort() } })
        break
      }
      const [migration] = candidates
      if (!migration || compareVersions(migration.to, pattern.version) > 0) {
        errors.push({ code: "migration.unavailable", path: ["patterns", pattern.id], reason: { from, to: pattern.version } })
        break
      }
      apply(config.preferences, migration, input.manifest, losses)
      steps.push({ pattern: pattern.id, from, to: migration.to })
      current = migration.to
    }
    config.patterns[pattern.id] = current
  }
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: deepFreeze({ from: structuredClone(parsed.data), config, steps, losses }) }
}

/** Returns the migrated configuration; a plan with losses needs their exact list as confirmation. */
export function applyMigration(plan: MigrationPlan, confirmation?: { readonly losses: readonly MigrationLoss[] }): MigrationResult {
  if (plan.losses.length > 0 && JSON.stringify(confirmation?.losses ?? null) !== JSON.stringify(plan.losses)) {
    return { ok: false, errors: [{ code: "migration.loss-unconfirmed", path: [], reason: { losses: structuredClone(plan.losses) } }] }
  }
  return { ok: true, value: deepFreeze({ config: structuredClone(plan.config) }) }
}

function apply(preferences: Profiles, migration: PatternMigration, manifest: DesignManifest, losses: MigrationLoss[]) {
  const hybrids = manifest.patterns.filter(pattern => pattern.kind === "hybrid").map(pattern => pattern.id)
  const targets = (step: MigrationStep) => targetsOf(step, migration.steps)
  for (const step of migration.steps) {
    const loss = (profile: string, kind: MigrationLoss["kind"], id: string, value: ControlValue) =>
      losses.push({ pattern: migration.pattern, profile, kind, id, value })
    const own = preferences[migration.pattern]
    if (step.op === "renameControl" || step.op === "mapControlValue" || step.op === "dropControl") {
      const controls = own?.controls
      if (!controls) continue
      if (step.op === "renameControl") {
        if (!Object.hasOwn(controls, step.from)) continue
        if (Object.hasOwn(controls, step.to)) loss(migration.pattern, "control", step.to, controls[step.to] as ControlValue)
        controls[step.to] = controls[step.from] as ControlValue
        delete controls[step.from]
      } else if (step.op === "mapControlValue") {
        if (controls[step.control] !== step.from) continue
        if (targets(step) > 1) loss(migration.pattern, "control", step.control, step.from)
        controls[step.control] = step.to
      } else if (Object.hasOwn(controls, step.control)) {
        loss(migration.pattern, "control", step.control, controls[step.control] as ControlValue)
        delete controls[step.control]
      }
      continue
    }
    // Section choices of the pattern's own profile and of hybrid profiles that name it as source.
    const profiles = [migration.pattern, ...hybrids.filter(id => id !== migration.pattern)]
    for (const profile of profiles) {
      const sections = preferences[profile]?.sections
      if (!sections) continue
      const hybrid = profile !== migration.pattern
      for (const [id, choice] of Object.entries(sections)) {
        if (hybrid && choice.pattern !== migration.pattern) continue
        if (step.op === "mapVariant" && choice.variant === step.from) {
          if (targets(step) > 1) loss(profile, "section", id, step.from)
          choice.variant = step.to
        } else if (step.op === "dropVariant" && choice.variant === step.variant) {
          loss(profile, "section", id, choice.variant)
          delete sections[id]
        }
      }
    }
  }
}

/** How many mappings of the same migration share the target of `step` (many-to-one loses the source). */
function targetsOf(step: MigrationStep, steps: readonly MigrationStep[]): number {
  if (step.op === "mapControlValue") {
    return steps.filter(other => other.op === "mapControlValue" && other.control === step.control && other.to === step.to).length
  }
  if (step.op === "mapVariant") return steps.filter(other => other.op === "mapVariant" && other.to === step.to).length
  return 1
}
