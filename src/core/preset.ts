import { diffDesign } from "./diff.ts"
import { deepFreeze, own } from "./own.ts"
import { resolveDesign } from "./resolve.ts"
import { configSchema, parse, presetRegistrySchema } from "./schema.ts"
import type { DesignConfig, PatternPreferences, Preset, PresetError, PresetInput, PresetResult } from "./types.ts"
import { checkStoredVersions } from "./versions.ts"

/**
 * Materializes a preset in the profile of its pattern. Identity and the other profiles are kept;
 * the result is validated by `resolveDesign` and returned with its changes. Pure.
 */
export function applyPreset(input: PresetInput): PresetResult {
  const registry = parse(presetRegistrySchema, input.presets, "schema.invalid")
  if (!registry.ok) return { ok: false, errors: registry.errors.map(error => ({ ...error, code: "preset.invalid" as const })) }
  const list = registry.data.presets
  const duplicate = list.findIndex((preset, index) =>
    list.findIndex(other => other.id === preset.id && other.version === preset.version) !== index)
  if (duplicate >= 0) return { ok: false, errors: [{ code: "preset.invalid", path: ["presets", duplicate], reason: { issue: "duplicate" } }] }

  const candidates = list.filter(preset => preset.id === input.preset.id)
  if (candidates.length === 0) {
    return { ok: false, errors: [{ code: "preset.unknown", path: ["preset", "id"], reason: { known: [...new Set(list.map(preset => preset.id))].sort() } }] }
  }
  const preset = candidates.find(candidate => candidate.version === input.preset.version)
  if (!preset) {
    return { ok: false, errors: [{ code: "preset.version-mismatch", path: ["preset", "version"], reason: { registered: candidates.map(candidate => candidate.version).sort() } }] }
  }
  const index = list.indexOf(preset)
  const patterns = Array.isArray(input.manifest?.patterns) ? input.manifest.patterns : []
  const pattern = patterns.find(candidate => candidate.id === preset.pattern)
  const problem = presetProblem(preset, index, pattern?.version)
  if (problem) return { ok: false, errors: [problem] }

  const versions = checkStoredVersions(input.config, input.manifest)
  if (versions.length > 0) return { ok: false, errors: versions }
  const parsed = parse(configSchema, input.config, "schema.invalid")
  if (!parsed.ok) return parsed
  const config = materialize(parsed.data, preset, input.mode, version => patterns.find(candidate => candidate.id === version)?.version)
  const resolved = resolveDesign({ ...input, config })
  if (!resolved.ok) return resolved
  const changes = diffDesign(parsed.data, config)
  if (!changes.ok) return changes
  return { ok: true, value: deepFreeze({ config, changes: changes.value }) }
}

function presetProblem(preset: Preset, index: number, registered: string | undefined): PresetError | undefined {
  if (registered === undefined) return { code: "preset.invalid", path: ["presets", index, "pattern"], reason: { issue: "unknown-pattern" } }
  if (preset.patternVersion !== registered) {
    return { code: "preset.pattern-version-mismatch", path: ["presets", index, "patternVersion"], reason: { pattern: preset.pattern, registered } }
  }
  return undefined
}

function materialize(config: DesignConfig, preset: Preset, mode: PresetInput["mode"], registered: (id: string) => string | undefined): DesignConfig {
  const current: PatternPreferences = mode === "merge" ? own(config.preferences, preset.pattern) ?? {} : {}
  const controls = { ...current.controls, ...preset.controls }
  const sections = { ...current.sections, ...preset.sections }
  const profile: PatternPreferences = {
    ...(Object.keys(controls).length > 0 ? { controls } : {}),
    ...(Object.keys(sections).length > 0 ? { sections } : {}),
  }
  const versions: Record<string, string> = { ...config.patterns }
  const needed = [preset.pattern, ...Object.values(preset.sections ?? {}).flatMap(choice => (choice.pattern ? [choice.pattern] : []))]
  for (const id of needed) {
    const version = registered(id)
    if (version !== undefined && !Object.hasOwn(versions, id)) versions[id] = version
  }
  return structuredClone({
    ...config,
    activePattern: preset.activate ? preset.pattern : config.activePattern,
    patterns: versions,
    preferences: { ...config.preferences, [preset.pattern]: profile },
  })
}
