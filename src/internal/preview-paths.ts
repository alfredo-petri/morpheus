// Grammar shared by the preview server and the editor client. No Zod, DOM or other runtime.

/** Opaque correlation of one iframe load or submission: 16 to 32 random bytes, base64url without padding. */
export const NONCE = /^[A-Za-z0-9_-]{22,43}$/

/** Public slot where the server bootstrap leaves the correlation and status for `connectPreview`. */
export const BOOTSTRAP_SLOT = "morpheus.preview.bootstrap"

/** Name of the only query parameter of a preview GET. */
export const LOAD_PARAMETER = "morpheus_load"

export const isNonce = (value: unknown): value is string => typeof value === "string" && NONCE.test(value)

/** An absolute HTTPS origin written exactly as the browser sends it. */
export function isHttpsOrigin(value: unknown): value is string {
  if (typeof value !== "string" || !URL.canParse(value)) return false
  const url = new URL(value)
  return url.protocol === "https:" && url.origin === value
}

/** A route path starts with one `/` and has no `//`, `@`, `\`, control, query or fragment. */
export function isPreviewPath(path: unknown, previewOrigin: string): path is string {
  return typeof path === "string" && /^(?!.*\/\/)\/[^@\\?#\p{Cc}]*$/u.test(path) && previewUrl(path, previewOrigin) !== undefined
}

/** URL of a preview path, or undefined when it would leave the preview origin. */
export function previewUrl(path: string, previewOrigin: string): URL | undefined {
  if (!URL.canParse(path, previewOrigin)) return undefined
  const url = new URL(path, previewOrigin)
  return url.origin === previewOrigin ? url : undefined
}
