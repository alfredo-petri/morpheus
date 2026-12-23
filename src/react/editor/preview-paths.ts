import type { EditorPreviewBinding, PreviewTarget } from "../../preview/index.ts"

export type PreviewMode = "working" | "published"

export function targetKindForMode(mode: PreviewMode): PreviewTarget["kind"] {
  return mode === "working" ? "draft" : "published"
}

export function modeForTarget(target: PreviewTarget): PreviewMode {
  return target.kind === "draft" ? "working" : "published"
}

export interface PreviewPathChoice {
  readonly path: string
  readonly target: PreviewTarget
}

/**
 * Deterministic path rule for switching between working and published:
 * 1. stay on the current path when its GET (preferred) or POST target matches;
 * 2. otherwise the first path of `previewPaths`, in order, with a GET of that target;
 * 3. then the first path of `previewPaths`, in order, with a POST of that target;
 * 4. otherwise null: no matching target, so the editor reports a typed error and submits nothing.
 */
export function choosePreviewTarget(binding: EditorPreviewBinding, desired: PreviewMode, currentPath?: string): PreviewPathChoice | null {
  const kind = targetKindForMode(desired)
  const paths = binding.previewPaths
  const matches = (method: "GET" | "POST", path: string) => binding.routeTargets[`${method} ${path}`]?.kind === kind
  if (currentPath !== undefined && paths.includes(currentPath)) {
    if (matches("GET", currentPath)) return { path: currentPath, target: binding.routeTargets[`GET ${currentPath}`]! }
    if (matches("POST", currentPath)) return { path: currentPath, target: binding.routeTargets[`POST ${currentPath}`]! }
  }
  for (const path of paths) {
    if (matches("GET", path)) return { path, target: binding.routeTargets[`GET ${path}`]! }
  }
  for (const path of paths) {
    if (matches("POST", path)) return { path, target: binding.routeTargets[`POST ${path}`]! }
  }
  return null
}
