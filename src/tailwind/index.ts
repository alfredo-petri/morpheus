import type { DesignManifest, ResolvedSection } from "../core/types.ts"

type ConcretePatterns<M extends DesignManifest> = Extract<M["patterns"][number], { readonly kind: "concrete" }>

type SectionTypesOfPattern<P> = P extends { readonly sections: infer S }
  ? S extends Readonly<Record<string, unknown>>
    ? Extract<keyof S, string>
    : never
  : never

type SectionTypesOf<M extends DesignManifest> = ConcretePatterns<M> extends infer P
  ? P extends unknown ? SectionTypesOfPattern<P> : never
  : never

type VariantsOfPatternAt<P, T extends string> = P extends { readonly sections: infer S }
  ? S extends Readonly<Record<string, unknown>>
    ? T extends keyof S
      ? S[T] extends { readonly variants: infer V }
        ? V extends readonly string[] ? V[number] : never
        : never
      : never
    : never
  : never

type VariantsOf<M extends DesignManifest, T extends string> = ConcretePatterns<M> extends infer P
  ? P extends unknown ? VariantsOfPatternAt<P, T> : never
  : never

/** Exact variant map derived from a literal manifest: every type and every variant is required. */
export type VariantClassMap<M extends DesignManifest> = {
  readonly [T in SectionTypesOf<M>]: { readonly [V in VariantsOf<M, T>]: string }
}

/** Validated static classes, keyed by section type then variant; immutable after definition. */
export type VariantClasses = Readonly<Record<string, Readonly<Record<string, string>>>>

type RequiresLiteralManifest<M extends DesignManifest> = string extends SectionTypesOf<M>
  ? { readonly "manifest must be written as const satisfies DesignManifest": never }
  : unknown

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function fail(): never {
  throw new TypeError("Invalid variant classes")
}

/**
 * Validate a host variant class map against a literal manifest (`as const satisfies
 * DesignManifest`). The classes stay in host source where the Tailwind scanner reads them.
 */
export function defineVariantClasses<const M extends DesignManifest>(
  manifest: M & RequiresLiteralManifest<M>,
  classes: VariantClassMap<M>,
): VariantClasses {
  if (!isObject(manifest) || !Array.isArray(manifest.patterns) || !isObject(classes)) fail()
  const expected = new Map<string, Set<string>>()
  for (const pattern of manifest.patterns) {
    if (!isObject(pattern) || !isObject(pattern.sections) || pattern.kind !== "concrete") continue
    for (const [type, section] of Object.entries(pattern.sections)) {
      let set = expected.get(type)
      if (!set) {
        set = new Set()
        expected.set(type, set)
      }
      if (!isObject(section) || !Array.isArray(section.variants)) fail()
      for (const variant of section.variants) {
        if (typeof variant !== "string") fail()
        set.add(variant)
      }
    }
  }
  const built: [string, Readonly<Record<string, string>>][] = []
  for (const [type, variants] of Object.entries(classes)) {
    const allowed = expected.get(type)
    if (!allowed || !isObject(variants)) fail()
    for (const [variant, value] of Object.entries(variants)) {
      if (!allowed.has(variant) || typeof value !== "string") fail()
    }
    for (const variant of allowed) if (!Object.hasOwn(variants, variant)) fail()
    built.push([type, Object.freeze(Object.fromEntries(Object.entries(variants) as [string, string][]))])
  }
  for (const type of expected.keys()) if (!Object.hasOwn(classes, type)) fail()
  return Object.freeze(Object.fromEntries(built))
}

/** Resolve one resolved section to its static host classes. */
export function variantClass(classes: VariantClasses, section: ResolvedSection): string {
  if (!isObject(classes) || !isObject(section)) fail()
  const byType = classes[section.type]
  if (!byType || !Object.hasOwn(byType, section.variant)) fail()
  const value = byType[section.variant]
  if (typeof value !== "string") fail()
  return value
}
