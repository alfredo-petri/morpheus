import type { DesignConfig, DesignContext, DesignInput, HostCapabilities, Identity } from "@alfredo-petri/morpheus/core"
import { referenceManifest } from "@alfredo-petri/morpheus/core"

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) deepFreeze(item)
    Object.freeze(value)
  }
  return value
}

export const context: DesignContext = deepFreeze({ organization: "acme", surface: "public" })

export const capabilities: HostCapabilities = deepFreeze({
  sections: [
    { id: "intro", type: "hero" },
    { id: "notes", type: "articles" },
    { id: "work", type: "projects" },
  ],
  renderers: {
    hero: ["typographic", "showcase", "text"],
    articles: ["list", "cards"],
    projects: ["list", "grid", "bento"],
  },
  fonts: {
    "serif-sans": { heading: ["Fraunces", "serif"], body: ["Inter", "sans-serif"] },
  },
})

export const identity: Identity = deepFreeze({
  brand: { l: 0.55, c: 0.15, h: 220 },
  contrast: "standard",
  fonts: "serif-sans",
  space: 4,
  radius: 6,
  motion: 200,
})

/** Two profiles that differ from the defaults: a custom reading width and bento projects. */
export const profiles: DesignConfig = deepFreeze({
  schemaVersion: 1,
  context,
  identity,
  activePattern: "editorial",
  patterns: { editorial: "1.0.0", product: "1.0.0" },
  preferences: {
    editorial: { controls: { readingWidth: 72 } },
    product: { sections: { work: { variant: "bento" } } },
  },
})

export function input(config: unknown, overrides: Partial<DesignInput> = {}): DesignInput {
  return { context, capabilities, manifest: referenceManifest, config, ...overrides }
}

export function withActive(config: DesignConfig, activePattern: string): DesignConfig {
  return deepFreeze({ ...config, activePattern })
}
