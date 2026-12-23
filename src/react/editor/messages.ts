import { editorMessages, formatDesignError } from "../../editor/messages.ts"
import type { EditorError, EditorMessages, HostManifestLabels } from "../../editor/index.ts"

type MessageTable = Readonly<Record<string, string | undefined>>

const FALLBACKS: EditorMessages = editorMessages.en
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

export function enumLabel(messages: EditorMessages, value: string, fallbackKey = "error.editor.config-invalid"): string {
  return messageFor(messages, `ui.value.${value}`, fallbackKey)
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

export function sectionLabel(messages: EditorMessages, section: string): string {
  const value = (messages as MessageTable)[`label.section.${section}`]
  return value ?? section
}

export function variantLabel(messages: EditorMessages, labels: HostManifestLabels, variant: string, pattern?: string): string {
  const human = (value: string | undefined) => value !== undefined && value.length > 0 && value !== variant ? value : undefined
  const table = messages as MessageTable
  for (const [type, variants] of Object.entries(labels.variants ?? {})) {
    const value = human(variants[variant]?.label)
    if (value) return value
    if (pattern !== undefined) {
      const catalog = human(table[`label.variant.${type}.${variant}`])
      if (catalog) return catalog
    }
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
  const key = `error.${code}`
  const table = messages as MessageTable
  if (table[key] !== undefined || FALLBACK_TABLE[key] !== undefined) {
    return messageFor(messages, key)
  }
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
