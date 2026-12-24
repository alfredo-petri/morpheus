import { deepFreeze, isRecord } from "../core/own.ts"
import type { EditorPreviewBinding, PreviewTarget } from "../preview/types.ts"
import { isHttpsOrigin, isNonce, isPreviewPath } from "./preview-paths.ts"

const FIELD = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/
/** Fields the submission form already uses. */
const RESERVED = ["locale", "nonce", "theme", "motion", "config"]

const hasOnly = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))

const isTarget = (value: unknown): value is PreviewTarget =>
  isRecord(value) && hasOnly(value, ["kind"]) && (value.kind === "draft" || value.kind === "published")

export type BindingValidation =
  | { readonly ok: true; readonly value: EditorPreviewBinding }
  | { readonly ok: false; readonly error: { readonly code: "editor.config-invalid"; readonly reason: Readonly<Record<string, unknown>> } }

/** Checks the host data for the preview before any iframe exists. The reason names the field, never its value. */
export function validateEditorPreviewBinding(binding: unknown): BindingValidation {
  const refuse = (field: string): BindingValidation => deepFreeze({ ok: false, error: { code: "editor.config-invalid", reason: { field } } })
  if (!isRecord(binding) || !hasOnly(binding, ["editorOrigin", "previewOrigin", "previewPaths", "routeTargets", "csrf", "initial"])) return refuse("binding")
  const { editorOrigin, previewOrigin, previewPaths, routeTargets, csrf, initial } = binding
  if (!isHttpsOrigin(editorOrigin)) return refuse("editorOrigin")
  if (!isHttpsOrigin(previewOrigin) || previewOrigin === editorOrigin) return refuse("previewOrigin")
  if (!Array.isArray(previewPaths) || previewPaths.length === 0 || new Set(previewPaths).size !== previewPaths.length
    || !previewPaths.every((path): path is string => isPreviewPath(path, previewOrigin))) return refuse("previewPaths")
  if (!isRecord(routeTargets)) return refuse("routeTargets")
  const targets: Record<string, PreviewTarget> = {}
  for (const [key, target] of Object.entries(routeTargets)) {
    const path = /^(?:GET|POST) (.+)$/.exec(key)?.[1]
    if (path === undefined || !previewPaths.includes(path) || !isTarget(target)) return refuse("routeTargets")
    targets[key] = { kind: target.kind }
  }
  if (!previewPaths.every(path => targets[`GET ${path}`] || targets[`POST ${path}`])) return refuse("routeTargets")
  if (!isRecord(csrf) || !hasOnly(csrf, ["field", "token"])) return refuse("csrf")
  if (typeof csrf.field !== "string" || !FIELD.test(csrf.field) || RESERVED.includes(csrf.field.toLowerCase())) return refuse("csrf.field")
  if (!isNonce(csrf.token)) return refuse("csrf.token")
  if (!isRecord(initial) || !hasOnly(initial, ["path", "target"]) || typeof initial.path !== "string") return refuse("initial")
  const target = targets[`GET ${initial.path}`]
  if (!target || !isTarget(initial.target) || initial.target.kind !== target.kind) return refuse("initial")
  return deepFreeze({
    ok: true,
    value: {
      editorOrigin,
      previewOrigin,
      previewPaths: [...previewPaths],
      routeTargets: targets,
      csrf: { field: csrf.field, token: csrf.token },
      initial: { path: initial.path, target: { kind: target.kind } },
    },
  })
}
