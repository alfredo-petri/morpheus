import { expect, it } from "vitest"
import { referenceManifest, type DesignManifest } from "../src/core/index.ts"

const reassigned: DesignManifest = referenceManifest

function withDefault(manifest: DesignManifest = referenceManifest): DesignManifest {
  return manifest
}

function indexedByString(section: string, control: string) {
  const pattern = referenceManifest.patterns[0]
  if (!pattern || pattern.kind !== "concrete") return undefined
  return { section: pattern.sections[section], control: pattern.controls[control] }
}

it("referenceManifest works for reassignment, default values and string indexing", () => {
  expect(reassigned).toBe(referenceManifest)
  expect(withDefault()).toBe(referenceManifest)
  expect(indexedByString("hero", "readingWidth")).toEqual({
    section: { variants: ["typographic"], default: "typographic" },
    control: { kind: "range", min: 56, max: 80, step: 1, unit: "ch", default: 68 },
  })
  expect(indexedByString("missing", "missing")).toEqual({ section: undefined, control: undefined })
})
