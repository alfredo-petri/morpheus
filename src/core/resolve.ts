import { parseConfig } from "./schema.ts"
import { deriveTokens } from "./tokens.ts"
import type {
  AppliedControl,
  ConcretePattern,
  DesignConfig,
  DesignError,
  DesignInput,
  DesignResult,
  PatternDefinition,
  ResolvedSection,
  SuspendedPreference,
} from "./types.ts"

export function resolveDesign(input: DesignInput): DesignResult {
  const parsed = parseConfig(input.config)
  if ("errors" in parsed) return { ok: false, errors: parsed.errors }
  const { config } = parsed
  const patterns = new Map(input.manifest.patterns.map(pattern => [pattern.id, pattern]))
  const errors: DesignError[] = []

  for (const [patternId, preferences] of Object.entries(config.preferences)) {
    const pattern = patterns.get(patternId)
    if (pattern?.kind !== "concrete") continue
    for (const [sectionId, choice] of Object.entries(preferences.sections ?? {})) {
      const type = input.capabilities.sections.find(section => section.id === sectionId)?.type
      const allowed = type === undefined ? undefined : pattern.sections[type]?.variants
      if (!allowed?.includes(choice.variant)) {
        errors.push({
          code: "variant.not-allowed",
          path: ["preferences", patternId, "sections", sectionId, "variant"],
          reason: { pattern: patternId, allowed: allowed ?? [] },
        })
      }
    }
  }
  if (errors.length > 0) return { ok: false, errors }

  const active = patterns.get(config.activePattern) as PatternDefinition
  const fonts = input.capabilities.fonts[config.identity.fonts]!
  return {
    ok: true,
    value: {
      context: { ...config.context },
      pattern: { id: active.id, version: active.version },
      identity: structuredClone(config.identity),
      tokens: deriveTokens(config.identity, fonts),
      contrast: [],
      sections: resolveSections(input, active as ConcretePattern, config),
      controls: resolveControls(active, config),
      suspended: suspended(config),
    },
  }
}

function resolveSections(input: DesignInput, pattern: ConcretePattern, config: DesignConfig): ResolvedSection[] {
  const preferences = config.preferences[pattern.id]?.sections ?? {}
  return input.capabilities.sections.map(({ id, type }) => ({
    id,
    type,
    pattern: pattern.id,
    variant: preferences[id]?.variant ?? pattern.sections[type]!.default,
  }))
}

function resolveControls(pattern: PatternDefinition, config: DesignConfig): Record<string, AppliedControl> {
  const preferences = config.preferences[pattern.id]?.controls ?? {}
  const controls: Record<string, AppliedControl> = {}
  for (const [id, definition] of Object.entries(pattern.controls)) {
    const preference = preferences[id]
    const source = preference === undefined ? "default" : "preference"
    if (definition.kind === "choice") {
      controls[id] = { kind: "choice", value: String(preference ?? definition.default), values: [...definition.values], source }
    } else {
      const { min, max, step, unit } = definition
      controls[id] = { kind: "range", value: Number(preference ?? definition.default), min, max, step, unit, source }
    }
  }
  return controls
}

function suspended(config: DesignConfig): SuspendedPreference[] {
  const result: SuspendedPreference[] = []
  for (const [pattern, preferences] of Object.entries(config.preferences)) {
    if (pattern === config.activePattern) continue
    for (const id of Object.keys(preferences.controls ?? {})) result.push({ pattern, kind: "control", id })
    for (const id of Object.keys(preferences.sections ?? {})) result.push({ pattern, kind: "section", id })
  }
  return result
}
