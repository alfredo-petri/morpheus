import { z } from "zod"
import { isNonce } from "../internal/preview-paths.ts"
import { PREVIEW_ERROR_CODES, PREVIEW_PROTOCOL } from "./types.ts"
import type { PreviewErrorCode, PreviewMessage } from "./types.ts"

/** Codes only `PreviewHost` produces; a page can neither send nor be told one of them. */
const HOST_CODES: readonly PreviewErrorCode[] = ["preview.superseded", "preview.timeout", "preview.disposed"]

export function isPageErrorCode(code: unknown): code is PreviewErrorCode {
  return PREVIEW_ERROR_CODES.some(known => known === code) && !HOST_CODES.some(known => known === code)
}

const protocol = z.literal(PREVIEW_PROTOCOL)
const nonce = z.string().refine(isNonce)

// Detail is made of identifiers and numbers, so free text never crosses the windows.
const word = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$/)
const scalar = z.union([word, z.number().finite(), z.boolean(), z.null()])
const reason = z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/), z.union([scalar, z.array(scalar).max(16)]))
  .refine(value => Object.keys(value).length <= 16)

const variables = z.record(z.templateLiteral(["--morpheus-", z.string()]), z.string())
const byMotion = z.strictObject({ full: variables, reduced: variables })

export const updateSchema = z.strictObject({
  theme: z.enum(["light", "dark", "system"]),
  motion: z.enum(["full", "reduced"]),
  variables: z.strictObject({ light: byMotion, dark: byMotion }),
  rangeControls: z.record(z.templateLiteral(["--morpheus-control-", z.string()]), z.string()),
})

const ready = z.strictObject({ type: z.literal("morpheus:ready"), protocol, nonce })
const error = z.strictObject({
  type: z.literal("morpheus:error"),
  protocol,
  nonce,
  code: z.custom<PreviewErrorCode>(isPageErrorCode),
  reason: reason.optional(),
})
const focus = z.strictObject({ type: z.literal("morpheus:focus-editor"), protocol, nonce })
const update = z.strictObject({ type: z.literal("morpheus:update"), protocol, update: updateSchema })

/** Messages of the preview page to the editor. */
export const pageMessageSchema = z.discriminatedUnion("type", [ready, error, focus])
/** Messages of the editor to the preview page. */
export const editorMessageSchema = update

/** Closed schema of the four messages: unknown types, extra fields and other protocols are refused. */
export const previewMessageSchema: z.ZodType<PreviewMessage> = z.discriminatedUnion("type", [ready, error, focus, update])
