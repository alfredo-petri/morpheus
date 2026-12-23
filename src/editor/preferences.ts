import { z } from "zod"
import { deepFreeze, isRecord } from "../core/own.ts"
import { editorMessages, type EditorMessages, messageFor } from "./messages.ts"
import type {
  EditorPreferenceKey,
  EditorPreferenceValues,
  HostManifestLabels,
  ManifestLabel,
  PreferenceDiagnostic,
  PreferencesResult,
  ResolvedEditorPreferences,
  UserPreferenceValues,
} from "./types.ts"

const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
const LOCALE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/
const ALL_KEYS: readonly EditorPreferenceKey[] = [
  "locale", "theme", "motion", "editorDensity", "editorPanel", "previewWidths", "previewTheme",
  "previewMotion", "previewDefaultWidth", "previewCompare", "historyDepth", "undoAfterSave", "leaveWithUnsaved",
]
const HOST_KEYS: readonly EditorPreferenceKey[] = [
  "locale", "theme", "motion", "editorDensity", "editorPanel", "previewWidths", "historyDepth", "undoAfterSave", "leaveWithUnsaved",
]
const ORGANIZATION_KEYS: readonly EditorPreferenceKey[] = [
  "theme", "motion", "editorDensity", "editorPanel", "previewWidths", "historyDepth", "undoAfterSave", "leaveWithUnsaved",
]
const USER_KEYS: readonly EditorPreferenceKey[] = [
  "locale", "theme", "motion", "editorDensity", "editorPanel", "previewTheme", "previewMotion",
  "previewDefaultWidth", "previewCompare", "historyDepth", "undoAfterSave", "leaveWithUnsaved",
]
const USER_EDITABLE_KEYS: readonly EditorPreferenceKey[] = USER_KEYS

const themeSchema = z.enum(["light", "dark", "system", "inherit"])
const motionSchema = z.enum(["full", "reduced", "system"])
const densitySchema = z.enum(["comfortable", "compact"])
const panelSchema = z.enum(["start", "end"])
const previewThemeSchema = z.enum(["editor", "light", "dark", "system"])
const previewMotionSchema = z.enum(["editor", "full", "reduced"])
const compareSchema = z.enum(["working", "published"])
const undoAfterSaveSchema = z.enum(["keep", "clear"])
const leaveSchema = z.enum(["confirm", "always-confirm"])

const MESSAGE_KEYS = new Set(Object.keys(editorMessages.en))

type KeyParse = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly issue: string }
type Layer = "host" | "organization" | "user"

function parseWidths(value: unknown): KeyParse {
  if (!Array.isArray(value)) return { ok: false, issue: "invalid-type" }
  if (value.length === 0) return { ok: false, issue: "empty" }
  const seen = new Set<number>()
  for (const item of value) {
    if (typeof item !== "number" || !Number.isFinite(item)) return { ok: false, issue: "invalid-type" }
    if (!Number.isInteger(item)) return { ok: false, issue: "not-integer" }
    if (item < 280 || item > 2560) return { ok: false, issue: "out-of-range" }
    if (seen.has(item)) return { ok: false, issue: "duplicate" }
    seen.add(item)
  }
  return { ok: true, value: [...value].sort((a, b) => a - b) }
}

function parseDefaultWidth(value: unknown): KeyParse {
  if (typeof value !== "number" || !Number.isFinite(value)) return { ok: false, issue: "invalid-type" }
  if (!Number.isInteger(value) || value < 280 || value > 2560) return { ok: false, issue: "out-of-domain" }
  return { ok: true, value }
}

function parseHistoryDepth(value: unknown): KeyParse {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) return { ok: false, issue: "invalid-type" }
  if (value < 1 || value > 200) return { ok: false, issue: "out-of-range" }
  return { ok: true, value }
}

function parseEnum(schema: z.ZodType<string>, value: unknown): KeyParse {
  const parsed = schema.safeParse(value)
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, issue: "invalid-value" }
}

function parseKey(key: EditorPreferenceKey, value: unknown): KeyParse {
  switch (key) {
    case "locale":
      return typeof value === "string" && LOCALE.test(value) ? { ok: true, value } : { ok: false, issue: "locale-invalid" }
    case "theme": return parseEnum(themeSchema, value)
    case "motion": return parseEnum(motionSchema, value)
    case "editorDensity": return parseEnum(densitySchema, value)
    case "editorPanel": return parseEnum(panelSchema, value)
    case "previewWidths": return parseWidths(value)
    case "previewTheme": return parseEnum(previewThemeSchema, value)
    case "previewMotion": return parseEnum(previewMotionSchema, value)
    case "previewDefaultWidth": return parseDefaultWidth(value)
    case "previewCompare": return parseEnum(compareSchema, value)
    case "historyDepth": return parseHistoryDepth(value)
    case "undoAfterSave": return parseEnum(undoAfterSaveSchema, value)
    case "leaveWithUnsaved": return parseEnum(leaveSchema, value)
  }
}

type LayerResult =
  | { readonly ok: true; readonly values: Partial<Record<EditorPreferenceKey, unknown>> }
  | { readonly ok: false; readonly option?: EditorPreferenceKey; readonly issue: string; readonly extra?: Readonly<Record<string, unknown>> }

function parseLayer(raw: unknown, layer: Layer, allowed: readonly EditorPreferenceKey[], locked: readonly EditorPreferenceKey[]): LayerResult {
  if (raw === undefined) return { ok: true, values: {} }
  if (!isRecord(raw)) return { ok: false, issue: "layer-invalid" }
  const values: Partial<Record<EditorPreferenceKey, unknown>> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!ALL_KEYS.includes(key as EditorPreferenceKey)) {
      return { ok: false, issue: "unknown-key", extra: { key } }
    }
    const option = key as EditorPreferenceKey
    if (!allowed.includes(option)) return { ok: false, option, issue: "out-of-scope" }
    if (layer !== "host" && locked.includes(option)) return { ok: false, option, issue: "locked" }
    const parsed = parseKey(option, value)
    if (!parsed.ok) return { ok: false, option, issue: parsed.issue }
    values[option] = parsed.value
  }
  return { ok: true, values }
}

interface CatalogInspection {
  readonly ok: true
  readonly raw: Readonly<Record<string, Partial<EditorMessages>>>
  readonly orderedLocales: readonly string[]
}
type CatalogResult = CatalogInspection | { readonly ok: false }

function inspectCatalogs(input: unknown): CatalogResult {
  if (input === undefined) return { ok: true, raw: {}, orderedLocales: [] }
  if (!isRecord(input)) return { ok: false }
  const raw: Record<string, Partial<EditorMessages>> = {}
  const locales: string[] = []
  for (const [locale, value] of Object.entries(input)) {
    if (!LOCALE.test(locale) || !isRecord(value)) return { ok: false }
    for (const [key, text] of Object.entries(value)) {
      if (!MESSAGE_KEYS.has(key) || typeof text !== "string" || text.length === 0) return { ok: false }
    }
    raw[locale] = value as Partial<EditorMessages>
    locales.push(locale)
  }
  locales.sort()
  return { ok: true, raw, orderedLocales: locales }
}

function inspectLocked(input: unknown): readonly EditorPreferenceKey[] | null {
  if (input === undefined) return []
  if (!Array.isArray(input)) return null
  const seen = new Set<EditorPreferenceKey>()
  for (const item of input) {
    if (typeof item !== "string" || !ALL_KEYS.includes(item as EditorPreferenceKey)) return null
    seen.add(item as EditorPreferenceKey)
  }
  return ALL_KEYS.filter(key => seen.has(key))
}

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string" || value.length === 0 || value.length > max) return undefined
  if (/[\u0000-\u001f\u007f]/.test(value)) return undefined
  return value
}

function cleanLabel(value: unknown): ManifestLabel | undefined {
  if (!isRecord(value)) return undefined
  const label = cleanText(value.label, 128)
  if (label === undefined) return undefined
  if (value.description === undefined) return { label }
  const description = cleanText(value.description, 256)
  return description === undefined ? undefined : { label, description }
}

function cleanLabelsMap(value: unknown): Record<string, ManifestLabel> | undefined {
  if (!isRecord(value)) return undefined
  const result: Record<string, ManifestLabel> = {}
  for (const [id, raw] of Object.entries(value)) {
    if (!ID.test(id)) continue
    const label = cleanLabel(raw)
    if (label) result[id] = label
  }
  return result
}

function cleanNestedLabels(value: unknown): Record<string, Record<string, ManifestLabel>> | undefined {
  if (!isRecord(value)) return undefined
  const result: Record<string, Record<string, ManifestLabel>> = {}
  for (const [outer, innerRaw] of Object.entries(value)) {
    if (!ID.test(outer)) continue
    const inner = cleanLabelsMap(innerRaw)
    if (inner) result[outer] = inner
  }
  return result
}

function cleanLabels(raw: unknown): HostManifestLabels {
  if (!isRecord(raw)) return {}
  const patterns = cleanLabelsMap(raw.patterns)
  const controls = cleanNestedLabels(raw.controls)
  const variants = cleanNestedLabels(raw.variants)
  return {
    ...(patterns && Object.keys(patterns).length > 0 ? { patterns } : {}),
    ...(controls && Object.keys(controls).length > 0 ? { controls } : {}),
    ...(variants && Object.keys(variants).length > 0 ? { variants } : {}),
  }
}

function normalizeLabels(labels: HostManifestLabels): HostManifestLabels {
  const patterns: Record<string, ManifestLabel> = {}
  for (const id of Object.keys(labels.patterns ?? {}).sort()) patterns[id] = { ...labels.patterns![id]! }
  const controls: Record<string, Record<string, ManifestLabel>> = {}
  for (const outer of Object.keys(labels.controls ?? {}).sort()) {
    const inner: Record<string, ManifestLabel> = {}
    for (const id of Object.keys(labels.controls![outer] ?? {}).sort()) inner[id] = { ...labels.controls![outer]![id]! }
    controls[outer] = inner
  }
  const variants: Record<string, Record<string, ManifestLabel>> = {}
  for (const outer of Object.keys(labels.variants ?? {}).sort()) {
    const inner: Record<string, ManifestLabel> = {}
    for (const id of Object.keys(labels.variants![outer] ?? {}).sort()) inner[id] = { ...labels.variants![outer]![id]! }
    variants[outer] = inner
  }
  return {
    ...(Object.keys(patterns).length > 0 ? { patterns } : {}),
    ...(Object.keys(controls).length > 0 ? { controls } : {}),
    ...(Object.keys(variants).length > 0 ? { variants } : {}),
  }
}

export interface PreferenceCatalogInput {
  readonly catalogs?: Readonly<Record<string, Partial<EditorMessages>>>
}

/** Effective catalogs: built-ins plus host additions completed from the base catalog. */
export function buildCatalogs(
  base: EditorMessages,
  added: Readonly<Record<string, Partial<EditorMessages>>>,
  onMissing?: (missing: readonly string[]) => void,
): Readonly<Record<string, EditorMessages>> {
  const all: Record<string, EditorMessages> = {
    en: editorMessages.en,
    "pt-BR": editorMessages["pt-BR"],
  }
  for (const [locale, partial] of Object.entries(added)) {
    const missing = Object.keys(editorMessages.en).filter(key => !Object.hasOwn(partial, key)).sort()
    if (missing.length > 0) onMissing?.(missing)
    const completed: Record<string, string> = { ...base }
    for (const key of Object.keys(editorMessages.en)) {
      const present = (partial as Record<string, string | undefined>)[key]
      if (present !== undefined) completed[key] = present
    }
    all[locale] = completed as EditorMessages
  }
  return all
}

export interface ResolvePreferencesInput {
  readonly host: unknown
  readonly organization?: unknown
  readonly user?: unknown
  readonly lockedOptions?: readonly EditorPreferenceKey[]
  readonly catalogs?: Readonly<Record<string, Partial<EditorMessages>>>
  readonly systemReducedMotion?: boolean
  readonly inheritedTheme?: "light" | "dark"
  readonly labels?: HostManifestLabels
}

const DEFAULT_VALUES: EditorPreferenceValues = {
  locale: "en",
  theme: "system",
  motion: "system",
  editorDensity: "comfortable",
  editorPanel: "end",
  previewWidths: [360, 768, 1280],
  previewTheme: "editor",
  previewMotion: "editor",
  previewDefaultWidth: 768,
  previewCompare: "working",
  historyDepth: 50,
  undoAfterSave: "keep",
  leaveWithUnsaved: "confirm",
}

/**
 * Pure preference resolver: guarantees first, then host, organization and user. Invalid
 * organization and user layers are discarded whole with a diagnostic; an invalid host layer
 * rejects the resolution. No DOM, storage or matchMedia.
 */
export function resolveEditorPreferences(input: ResolvePreferencesInput): PreferencesResult {
  const hostRaw = input.host
  if (hostRaw !== undefined && !isRecord(hostRaw)) {
    return failure(undefined, "layer-invalid")
  }
  if (input.systemReducedMotion !== undefined && typeof input.systemReducedMotion !== "boolean") {
    return failure(undefined, "layer-invalid")
  }
  if (input.inheritedTheme !== undefined && input.inheritedTheme !== "light" && input.inheritedTheme !== "dark") {
    return failure(undefined, "layer-invalid")
  }
  const catalogsInspection = inspectCatalogs(input.catalogs)
  if (!catalogsInspection.ok) return failure(undefined, "catalogs")
  const locked = inspectLocked(input.lockedOptions)
  if (!locked) return failure(undefined, "locked-options")

  const diagnostics: PreferenceDiagnostic[] = []
  const host = parseLayer(hostRaw, "host", HOST_KEYS, [])
  if (!host.ok) return failure(host.option, host.issue)

  const hostValues: Partial<Record<EditorPreferenceKey, unknown>> = { ...host.values }

  // Determine the host default language and base catalog before completing additions.
  let hostLocale = "en"
  if (hostValues.locale !== undefined) {
    const requested = String(hostValues.locale)
    if (Object.hasOwn(catalogsInspection.raw, requested) || requested === "en" || requested === "pt-BR") {
      hostLocale = requested
    } else {
      diagnostics.push({ code: "locale-fallback", layer: "host", option: "locale", reason: { issue: "missing-catalog" } })
    }
  }
  const hostCatalogRaw = hostLocale === "en"
    ? { ...editorMessages.en }
    : hostLocale === "pt-BR"
      ? { ...editorMessages["pt-BR"] }
      : catalogsInspection.raw[hostLocale] ?? undefined
  const hostComplete = hostCatalogRaw !== undefined
    && Object.keys(editorMessages.en).every(key => Object.hasOwn(hostCatalogRaw, key))
  const base = hostComplete && hostCatalogRaw ? { ...hostCatalogRaw } as EditorMessages : { ...editorMessages.en }
  const effectiveCatalogs = buildCatalogs(base, catalogsInspection.raw, missing => {
    diagnostics.push({ code: "locale-fallback", layer: "host", option: "locale", reason: { keys: [...missing] } })
  })
  // Ensure a completed host catalog reflects the host language itself.
  if (hostLocale !== "en" && hostLocale !== "pt-BR" && Object.hasOwn(catalogsInspection.raw, hostLocale)) {
    // Already completed above; nothing else to do.
  }

  const rawValues: Record<EditorPreferenceKey, unknown> = { ...DEFAULT_VALUES, locale: hostLocale }
  for (const key of HOST_KEYS) {
    if (key === "locale") continue
    if (hostValues[key] !== undefined) rawValues[key] = hostValues[key]
  }

  const applyLayer = (raw: unknown, layer: "organization" | "user"): Partial<Record<EditorPreferenceKey, unknown>> | null => {
    const result = parseLayer(raw, layer, layer === "organization" ? ORGANIZATION_KEYS : USER_KEYS, locked)
    if (!result.ok) {
      diagnostics.push({
        code: "editor.preferences-invalid",
        layer,
        ...(result.option ? { option: result.option } : {}),
        reason: { layer, issue: result.issue, ...(result.extra ?? {}) },
      })
      return null
    }
    if (layer === "organization" && result.values.previewWidths !== undefined) {
      const hostWidths = rawValues.previewWidths as number[]
      const next = result.values.previewWidths as number[]
      if (!next.every(width => hostWidths.includes(width))) {
        diagnostics.push({
          code: "editor.preferences-invalid",
          layer,
          option: "previewWidths",
          reason: { layer, issue: "not-subset" },
        })
        return null
      }
    }
    for (const [key, value] of Object.entries(result.values)) rawValues[key as EditorPreferenceKey] = value
    return result.values
  }
  applyLayer(input.organization, "organization")
  const appliedUser = applyLayer(input.user, "user")

  // Locale after user layer: missing catalog falls back to host language (then en).
  let effectiveLocale = hostLocale as string
  const requestedUserLocale = appliedUser?.locale
  if (typeof requestedUserLocale === "string") {
    const exists = Object.hasOwn(effectiveCatalogs, requestedUserLocale)
    if (exists) effectiveLocale = requestedUserLocale
    else {
      effectiveLocale = hostLocale
      diagnostics.push({ code: "locale-fallback", layer: "user", option: "locale", reason: { issue: "missing-catalog" } })
    }
  }
  const messages = effectiveCatalogs[effectiveLocale] ?? effectiveCatalogs.en ?? editorMessages.en

  const widths = [...(rawValues.previewWidths as number[])].sort((a, b) => a - b)
  const explicitWidth = rawValues.previewDefaultWidth as number
  const userSetWidth = appliedUser !== null && Object.hasOwn(appliedUser, "previewDefaultWidth")
  let previewDefaultWidth: number
  if (widths.includes(explicitWidth)) previewDefaultWidth = explicitWidth
  else {
    if (userSetWidth) diagnostics.push({ code: "obsolete-preferences", layer: "user", option: "previewDefaultWidth", reason: { issue: "outside-preview-widths" } })
    previewDefaultWidth = widths.includes(768) ? 768 : widths[0]!
  }

  const chosenTheme = rawValues.theme as EditorPreferenceValues["theme"]
  const chosenMotion = rawValues.motion as EditorPreferenceValues["motion"]
  const chosenPreviewTheme = rawValues.previewTheme as EditorPreferenceValues["previewTheme"]
  const chosenPreviewMotion = rawValues.previewMotion as EditorPreferenceValues["previewMotion"]
  const systemReduced = input.systemReducedMotion === true
  const effectiveTheme = chosenTheme === "inherit" ? (input.inheritedTheme ?? "system") : chosenTheme
  const effectiveMotion: "full" | "reduced" = systemReduced || chosenMotion === "reduced"
    ? "reduced"
    : chosenMotion === "system" ? "full" : chosenMotion
  const effectivePreviewTheme: "light" | "dark" | "system" = chosenPreviewTheme === "editor"
    ? effectiveTheme
    : chosenPreviewTheme
  const effectivePreviewMotion: "full" | "reduced" = chosenPreviewMotion === "editor"
    ? effectiveMotion
    : systemReduced ? "reduced" : chosenPreviewMotion

  const values: EditorPreferenceValues = {
    locale: effectiveLocale,
    theme: chosenTheme,
    motion: chosenMotion,
    editorDensity: rawValues.editorDensity as EditorPreferenceValues["editorDensity"],
    editorPanel: rawValues.editorPanel as EditorPreferenceValues["editorPanel"],
    previewWidths: widths,
    previewTheme: chosenPreviewTheme,
    previewMotion: chosenPreviewMotion,
    previewDefaultWidth,
    previewCompare: rawValues.previewCompare as EditorPreferenceValues["previewCompare"],
    historyDepth: rawValues.historyDepth as number,
    undoAfterSave: rawValues.undoAfterSave as EditorPreferenceValues["undoAfterSave"],
    leaveWithUnsaved: rawValues.leaveWithUnsaved as EditorPreferenceValues["leaveWithUnsaved"],
  }

  const catalogs: Record<string, EditorMessages> = {}
  for (const locale of Object.keys(effectiveCatalogs).sort()) {
    catalogs[locale] = deepFreeze(effectiveCatalogs[locale]!)
  }
  const value = deepFreeze<ResolvedEditorPreferences>({
    locale: effectiveLocale,
    messages,
    availableLocales: Object.keys(effectiveCatalogs).sort(),
    catalogs,
    lockedOptions: [...locked],
    values,
    labels: normalizeLabels(cleanLabels(input.labels)),
    effective: {
      theme: effectiveTheme,
      motion: effectiveMotion,
      previewTheme: effectivePreviewTheme,
      previewMotion: effectivePreviewMotion,
    },
    diagnostics: deepFreeze(diagnostics),
  })
  return deepFreeze({ ok: true, value, diagnostics: value.diagnostics })
}

function failure(option: EditorPreferenceKey | undefined, issue: string): PreferencesResult {
  return deepFreeze({
    ok: false,
    error: {
      code: "editor.preferences-invalid" as const,
      ...(option ? { option } : {}),
      reason: { layer: "host", issue },
    },
  })
}

/** Validated explicit user-layer keys, or empty when the layer is structurally invalid (discarded whole). */
export function extractValidUserLayer(raw: unknown, lockedOptions: readonly EditorPreferenceKey[]): Partial<UserPreferenceValues> {
  const result = parseLayer(raw, "user", USER_KEYS, [...lockedOptions])
  if (!result.ok) return {}
  const values: Partial<Record<EditorPreferenceKey, unknown>> = {}
  for (const key of USER_EDITABLE_KEYS) {
    if (lockedOptions.includes(key)) continue
    if (result.values[key] !== undefined) values[key] = result.values[key]
  }
  return values as Partial<UserPreferenceValues>
}

/** Exported for the session's queue validation of one user patch. */
export function validateUserPatch(
  patch: unknown,
  context: {
    readonly host: unknown
    readonly organization?: unknown
    readonly user?: unknown
    readonly lockedOptions?: readonly EditorPreferenceKey[]
    readonly catalogs?: Readonly<Record<string, Partial<EditorMessages>>>
    readonly systemReducedMotion?: boolean
    readonly inheritedTheme?: "light" | "dark"
    readonly labels?: HostManifestLabels
  },
): { readonly ok: true; readonly patch: Partial<UserPreferenceValues>; readonly user: Partial<UserPreferenceValues> } | { readonly ok: false; readonly option?: EditorPreferenceKey; readonly reason: Readonly<Record<string, unknown>> } {
  if (!isRecord(patch)) return { ok: false, reason: { layer: "user", issue: "layer-invalid" } }
  const locked = inspectLocked(context.lockedOptions)
  if (!locked) return { ok: false, reason: { layer: "user", issue: "locked-options" } }
  const clean: Partial<Record<EditorPreferenceKey, unknown>> = {}
  for (const [key, value] of Object.entries(patch)) {
    if (!ALL_KEYS.includes(key as EditorPreferenceKey)) return { ok: false, reason: { layer: "user", issue: "unknown-key", key } }
    const option = key as EditorPreferenceKey
    if (!USER_EDITABLE_KEYS.includes(option)) {
      return { ok: false, option, reason: { layer: "user", issue: "out-of-scope" } }
    }
    if (locked.includes(option)) return { ok: false, option, reason: { layer: "user", issue: "locked" } }
    if (option === "previewWidths") return { ok: false, option, reason: { layer: "user", issue: "out-of-scope" } }
    const parsed = parseKey(option, value)
    if (!parsed.ok) return { ok: false, option, reason: { layer: "user", issue: parsed.issue } }
    clean[option] = parsed.value
  }

  const current = resolveEditorPreferences({
    host: context.host,
    ...(context.organization === undefined ? {} : { organization: context.organization }),
    ...(context.user === undefined ? {} : { user: context.user }),
    ...(context.lockedOptions === undefined ? {} : { lockedOptions: context.lockedOptions }),
    ...(context.catalogs === undefined ? {} : { catalogs: context.catalogs }),
    ...(context.systemReducedMotion === undefined ? {} : { systemReducedMotion: context.systemReducedMotion }),
    ...(context.inheritedTheme === undefined ? {} : { inheritedTheme: context.inheritedTheme }),
    ...(context.labels === undefined ? {} : { labels: context.labels }),
  })
  if (!current.ok) {
    if (current.error.code === "editor.session-expired") return { ok: false, reason: current.error.reason }
    return { ok: false, ...(current.error.option ? { option: current.error.option } : {}), reason: current.error.reason }
  }

  // Build the normalized user layer for the unlocked keys: current resolved values, the
  // session's user layer and then the patch. Locked keys belong to host/organization layers
  // and are never synthesized into the user layer or handed to persistUser.
  const lockedKeys = new Set(locked)
  const baseUser: Record<string, unknown> = {}
  for (const key of USER_EDITABLE_KEYS) {
    if (lockedKeys.has(key)) continue
    baseUser[key] = current.value.values[key]
  }
  if (isRecord(context.user)) {
    for (const key of USER_EDITABLE_KEYS) {
      if (lockedKeys.has(key)) continue
      if (Object.hasOwn(context.user, key)) baseUser[key] = context.user[key]
    }
  }
  for (const [key, value] of Object.entries(clean)) {
    if (lockedKeys.has(key as EditorPreferenceKey)) continue
    baseUser[key] = value
  }
  const normalizedUser = baseUser as Partial<UserPreferenceValues>
  const accepted = resolveEditorPreferences({
    host: context.host,
    ...(context.organization === undefined ? {} : { organization: context.organization }),
    user: normalizedUser,
    ...(context.lockedOptions === undefined ? {} : { lockedOptions: context.lockedOptions }),
    ...(context.catalogs === undefined ? {} : { catalogs: context.catalogs }),
    ...(context.systemReducedMotion === undefined ? {} : { systemReducedMotion: context.systemReducedMotion }),
    ...(context.inheritedTheme === undefined ? {} : { inheritedTheme: context.inheritedTheme }),
    ...(context.labels === undefined ? {} : { labels: context.labels }),
  })
  if (!accepted.ok) {
    if (accepted.error.code === "editor.session-expired") return { ok: false, reason: accepted.error.reason }
    return { ok: false, ...(accepted.error.option ? { option: accepted.error.option } : {}), reason: accepted.error.reason }
  }
  // The normalized user value keeps the chosen locale even when its catalog is missing.
  return { ok: true, patch: clean as Partial<UserPreferenceValues>, user: deepFreeze(normalizedUser) }
}
