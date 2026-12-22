// Stored configurations written for 0.2.0. Their resolutions and CSS maps were recorded with the
// v0.2.0 tag in `0.2.0.json`; the compatibility test maps the renamed identifiers before comparing.
import type { DesignConfig } from "../../src/core/index.ts"
import { profiles } from "../fixtures.ts"

export const samples: Readonly<Record<string, DesignConfig>> = {
  editorial: profiles,
  product: { ...profiles, activePattern: "product" },
  hybrid: {
    ...profiles,
    activePattern: "hybrid",
    patterns: { ...profiles.patterns, hybrid: "1.0.0" },
    preferences: {
      ...profiles.preferences,
      hybrid: {
        controls: { readingWidth: 64 },
        sections: {
          intro: { pattern: "product", variant: "text" },
          notes: { pattern: "editorial", variant: "list" },
          work: { pattern: "product", variant: "bento" },
        },
      },
    },
  },
}
