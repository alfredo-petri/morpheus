import { deepFreeze, own } from "../core/own.ts"
import { resolveDesign } from "../core/resolve.ts"
import { configSchema, parse } from "../core/schema.ts"
import type { ControlValue, DesignConfig } from "../core/types.ts"
import { effectiveControls } from "../core/validate.ts"
import type {
  DesignOptions,
  DesignOptionsControl,
  DesignOptionValue,
  OptionsResult,
  SectionOptionValue,
} from "./types.ts"
import type { DesignInput } from "./types.ts"

function failure(errors: readonly { readonly code: string; readonly path: readonly (string | number)[]; readonly reason: Readonly<Record<string, unknown>> }[]): OptionsResult {
  return deepFreeze({
    ok: false,
    error: {
      code: "editor.config-invalid" as const,
      ...(errors[0] ? { reason: errors[0].reason } : {}),
      errors: structuredClone(errors) as never,
    },
  })
}

function withControl(config: DesignConfig, activePattern: string, control: string, value: ControlValue): DesignConfig {
  const candidate = structuredClone(config) as unknown as {
    preferences: Record<string, { controls?: Record<string, ControlValue> }>
  }
  const profile = own(candidate.preferences, activePattern) ?? {}
  profile.controls = { ...(profile.controls ?? {}), [control]: value }
  candidate.preferences[activePattern] = profile
  return candidate as unknown as DesignConfig
}

/** Pure projection of the options of the active pattern for a validated configuration. */
export function designOptions(input: DesignInput): OptionsResult {
  const resolved = resolveDesign(input)
  if (!resolved.ok) return failure(resolved.errors)
  const parsed = parse(configSchema, input.config, "schema.invalid")
  if (!parsed.ok) return failure(parsed.errors)
  const config: DesignConfig = parsed.data
  const active = input.manifest.patterns.find(pattern => pattern.id === config.activePattern)
  if (!active) return failure([{ code: "pattern.unknown", path: ["activePattern"], reason: { known: input.manifest.patterns.map(pattern => pattern.id) } }])
  const resolution = resolved.value

  const controls: Record<string, DesignOptionsControl> = {}
  const storedControls = own(config.preferences, active.id)?.controls
  const effective = effectiveControls(active, storedControls ?? {})
  for (const [id, definition] of Object.entries(active.controls)) {
    const stored = own(storedControls, id)
    const value = effective.get(id)
    if (value === undefined) continue
    if (definition.kind === "choice" && typeof value === "string") {
      const values: DesignOptionValue[] = definition.values.map(option => {
        const candidate = withControl(config, active.id, id, option)
        const resolvedOption = resolveDesign({
          context: input.context,
          capabilities: input.capabilities,
          manifest: input.manifest,
          config: candidate,
        })
        if (resolvedOption.ok) return { value: option, allowed: true }
        const first = resolvedOption.errors[0]!
        return {
          value: option,
          allowed: false,
          code: first.code,
          reason: first.reason,
        }
      })
      controls[id] = {
        kind: "choice",
        effective: value,
        ...(stored === undefined ? {} : { stored }),
        values,
      }
    } else if (definition.kind === "range" && typeof value === "number") {
      controls[id] = {
        kind: "range",
        effective: value,
        ...(stored === undefined ? {} : { stored }),
        min: definition.min,
        max: definition.max,
        step: definition.step,
        unit: definition.unit,
      }
    }
  }

  const sectionTypes = new Map(input.capabilities.sections.map(section => [section.id, section.type]))
  const sections: Record<string, { type: string; effective: string; pattern?: string; values: readonly SectionOptionValue[] }> = {}
  const chosen = own(config.preferences, active.id)?.sections
  for (const section of input.capabilities.sections) {
    const offered = [...(own(input.capabilities.renderers, section.type) ?? [])]
    if (active.kind === "concrete") {
      const definition = own(active.sections, section.type)
      if (!definition) continue
      const stored = own(chosen, section.id)
      const effectiveVariant = stored?.variant ?? definition.default
      const values: SectionOptionValue[] = definition.variants.map(variant =>
        offered.includes(variant)
          ? { variant, allowed: true }
          : { variant, allowed: false, code: "variant.unsupported", reason: { type: section.type, offered } })
      sections[section.id] = { type: section.type, effective: effectiveVariant, values }
    } else {
      const definition = own(active.sections, section.type)
      if (!definition) continue
      const stored = own(chosen, section.id)
      const effectivePattern = stored?.pattern ?? definition.default.pattern
      const effectiveVariant = stored?.variant ?? definition.default.variant
      const values: SectionOptionValue[] = []
      for (const sourceId of active.sources) {
        const source = input.manifest.patterns.find(pattern => pattern.id === sourceId)
        if (!source || source.kind !== "concrete") continue
        const sourceSection = own(source.sections, section.type)
        if (!sourceSection) continue
        for (const variant of sourceSection.variants) {
          values.push(offered.includes(variant)
            ? { pattern: source.id, variant, allowed: true }
            : { pattern: source.id, variant, allowed: false, code: "variant.unsupported", reason: { type: section.type, offered } })
        }
      }
      sections[section.id] = { type: section.type, effective: effectiveVariant, pattern: effectivePattern, values }
    }
  }

  const fonts = Object.keys(input.capabilities.fonts).sort().map(id => ({ id, available: true }))
  const contrast = resolution.contrast.map(check => ({
    theme: check.theme,
    pair: `${check.foreground}/${check.background}`,
    ratio: check.ratio,
  }))

  const suspendedBuckets = new Map<string, {
    pattern: string
    controls?: Record<string, ControlValue>
    sections?: Record<string, { type: string; variant: string; pattern?: string }>
  }>()
  for (const item of resolution.suspended) {
    const bucket = suspendedBuckets.get(item.pattern) ?? { pattern: item.pattern }
    suspendedBuckets.set(item.pattern, bucket)
    const profile = own(config.preferences, item.pattern)
    if (item.kind === "control") {
      const value = own(profile?.controls, item.id)
      if (value !== undefined) bucket.controls = { ...(bucket.controls ?? {}), [item.id]: value }
    } else {
      const choice = own(profile?.sections, item.id)
      if (choice) bucket.sections = { ...(bucket.sections ?? {}), [item.id]: { type: sectionTypes.get(item.id) ?? item.id, variant: choice.variant, ...(choice.pattern === undefined ? {} : { pattern: choice.pattern }) } }
    }
  }
  const suspended = [...suspendedBuckets.values()]

  const value: DesignOptions = {
    controls,
    sections,
    fonts,
    contrast,
    suspended,
  }
  return deepFreeze({ ok: true, value })
}
