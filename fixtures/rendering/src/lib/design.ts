import type { DesignConfig, DesignResolution, HostCapabilities } from "@alfredo-petri/morpheus/core"
import { referenceManifest, resolveDesign } from "@alfredo-petri/morpheus/core"

export const capabilities: HostCapabilities = {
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
  fonts: { "serif-sans": { heading: ["Fraunces", "serif"], body: ["Inter", "sans-serif"] } },
}

export const config: DesignConfig = {
  schemaVersion: 1,
  context: { organization: "acme", surface: "public" },
  identity: { brand: { l: 0.55, c: 0.15, h: 220 }, contrast: "standard", fonts: "serif-sans", space: 4, radius: 6, motion: 200 },
  activePattern: "editorial",
  patterns: { editorial: "1.0.0", product: "1.0.0" },
  preferences: {
    editorial: { controls: { readingWidth: 72, motion: "none" } },
    product: { sections: { work: { variant: "bento" } } },
  },
}

const result = resolveDesign({ context: config.context, capabilities, manifest: referenceManifest, config })
if (!result.ok) throw new Error(JSON.stringify(result.errors))
export const resolution: DesignResolution = result.value
