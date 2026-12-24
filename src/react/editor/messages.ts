import { en } from "../../editor/catalog-en.ts"
import { formatDesignErrorWithMessages as formatDesignError } from "../../editor/format-error.ts"
import type { EditorError, EditorMessages, HostManifestLabels } from "../../editor/index.ts"

type MessageTable = Readonly<Record<string, string | undefined>>

const FALLBACKS: EditorMessages = en
const FALLBACK_TABLE = FALLBACKS as MessageTable

export function messageFor(messages: EditorMessages, key: string, fallbackKey?: string): string {
  const table = messages as MessageTable
  const value = table[key] ?? FALLBACK_TABLE[key]
  if (value !== undefined) return value
  if (fallbackKey !== undefined) {
    const fallback = table[fallbackKey] ?? FALLBACK_TABLE[fallbackKey]
    if (fallback !== undefined) return fallback
  }
  return FALLBACK_TABLE["error.editor.config-invalid"] ?? ""
}

export function enumLabel(messages: EditorMessages, value: string): string {
  const table = messages as MessageTable
  const key = `ui.value.${value}`
  return table[key] ?? FALLBACK_TABLE[key] ?? value
}

export function patternLabel(messages: EditorMessages, labels: HostManifestLabels, pattern: string): string {
  return labels.patterns?.[pattern]?.label ?? (() => {
    const key = `label.pattern.${pattern}`
    const value = (messages as MessageTable)[key]
    return value ?? pattern
  })()
}

export function controlLabel(messages: EditorMessages, labels: HostManifestLabels, pattern: string, control: string): string {
  return labels.controls?.[pattern]?.[control]?.label ?? (() => {
    const value = (messages as MessageTable)[`label.control.${pattern}.${control}`]
    return value ?? control
  })()
}

export function sectionLabel(messages: EditorMessages, sectionType: string): string {
  const value = (messages as MessageTable)[`label.section.${sectionType}`]
  return value ?? sectionType
}

export function variantLabel(messages: EditorMessages, labels: HostManifestLabels, variant: string, sectionType?: string): string {
  const human = (value: string | undefined) => value !== undefined && value.length > 0 && value !== variant ? value : undefined
  const table = messages as MessageTable
  if (sectionType !== undefined) {
    const hostLabel = human(labels.variants?.[sectionType]?.[variant]?.label)
    if (hostLabel) return hostLabel
    const catalog = human(table[`label.variant.${sectionType}.${variant}`])
    if (catalog) return catalog
    return variant
  }
  // Only used when a caller has no section type; never borrow the label of another section.
  for (const variants of Object.values(labels.variants ?? {})) {
    const value = human(variants[variant]?.label)
    if (value) return value
  }
  for (const key of Object.keys(table)) {
    if (key.startsWith("label.variant.") && key.endsWith(`.${variant}`)) {
      const value = human(table[key])
      if (value) return value
    }
  }
  return variant
}

export function labeledError(error: EditorError | string, messages: EditorMessages, locale: string, reason?: Readonly<Record<string, unknown>>): string {
  const code = typeof error === "string" ? error : error
  return formatDesignError({ code: code as never, path: [], reason: reason ?? {} } as never, messages, locale)
}

export function errorMessage(messages: EditorMessages, code: string): string {
  return messageFor(messages, `error.${code}`, "error.editor.config-invalid")
}

export function policyReason(error: { readonly code: string; readonly reason?: Readonly<Record<string, unknown>>; readonly errors?: readonly { readonly code: string; readonly path?: readonly (string | number)[]; readonly reason?: Readonly<Record<string, unknown>> }[] }, messages: EditorMessages, locale: string): string {
  const base = errorMessage(messages, error.code)
  if (error.errors !== undefined && error.errors.length > 0) {
    return error.errors.map(item => formatDesignError(item as never, messages, locale)).join(" ")
  }
  return base
}
