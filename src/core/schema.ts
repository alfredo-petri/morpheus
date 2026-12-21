import { z } from "zod"
import type { DesignConfig, DesignError } from "./types.ts"

const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
const finite = z.number().finite()

export const contextSchema = z.strictObject({
  organization: z.string().min(1).max(128).regex(/^[^\p{Cc}]+$/u),
  surface: z.enum(["public", "admin"]),
})

export const identitySchema = z.strictObject({
  brand: z.strictObject({
    l: finite.min(0).max(1),
    c: finite.min(0).max(0.5),
    h: finite.min(0).lt(360),
  }),
  contrast: z.enum(["standard", "high"]),
  fonts: id,
  space: finite.min(2).max(16),
  radius: finite.min(0).max(32),
  motion: finite.min(0).max(1000),
})

const preferences = z.strictObject({
  controls: z.record(id, z.union([z.string().max(64), finite])).optional(),
  sections: z.record(id, z.strictObject({ variant: id, pattern: id.optional() })).optional(),
})

export const configSchema = z.strictObject({
  schemaVersion: z.literal(1),
  context: contextSchema,
  identity: identitySchema,
  activePattern: id,
  patterns: z.record(id, z.string().regex(/^\d+\.\d+\.\d+$/)),
  preferences: z.record(id, preferences),
})

export function parseConfig(value: unknown): { config: DesignConfig } | { errors: DesignError[] } {
  const parsed = configSchema.safeParse(value)
  if (parsed.success) return { config: parsed.data }
  return {
    errors: parsed.error.issues.map(issue => ({
      code: "schema.invalid",
      path: issue.path.map(part => (typeof part === "symbol" ? String(part) : part)),
      reason: { issue: issue.code },
    })),
  }
}
