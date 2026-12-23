import { own } from "../core/own.ts"
import type { DesignConfig, DesignError, DesignManifest, PatternPreferences } from "../core/types.ts"
import type { CommandInputs } from "./types.ts"

type Candidate = { readonly ok: true; readonly config: DesignConfig } | { readonly ok: false; readonly error: DesignError }

export type EditCommand = "design.setIdentity" | "design.setPattern" | "design.setControl" | "design.setSection"
export type Edit = { readonly [C in EditCommand]: { readonly command: C; readonly input: CommandInputs[C] } }[EditCommand]

/** The configuration one local edit asks for. The core still has to resolve it before it is applied. */
export function editCandidate(base: DesignConfig, edit: Edit, manifest: DesignManifest): Candidate {
  switch (edit.command) {
    case "design.setIdentity":
      return { ok: true, config: { ...base, identity: edit.input.identity } }
    case "design.setPattern":
      return withPattern(base, edit.input, manifest)
    case "design.setControl":
      return { ok: true, config: withProfile(base, profile => ({ ...profile, controls: { ...profile.controls, [edit.input.control]: edit.input.value } })) }
    case "design.setSection": {
      const { section, variant, pattern } = edit.input
      const choice = { variant, ...(pattern === undefined ? {} : { pattern }) }
      return { ok: true, config: withProfile(base, profile => ({ ...profile, sections: { ...profile.sections, [section]: choice } })) }
    }
  }
}

function withProfile(base: DesignConfig, change: (profile: PatternPreferences) => PatternPreferences): DesignConfig {
  const profile = own(base.preferences, base.activePattern) ?? {}
  return { ...base, preferences: { ...base.preferences, [base.activePattern]: change(profile) } }
}

/** Only `design.migrate` changes a stored version; a Hybrid brings the missing versions of its sources. */
function withPattern(base: DesignConfig, input: CommandInputs["design.setPattern"], manifest: DesignManifest): Candidate {
  const target = manifest.patterns.find(pattern => pattern.id === input.pattern)
  const stored = own(base.patterns, input.pattern)
  if (stored !== undefined && stored !== input.version && input.version === target?.version) {
    return {
      ok: false,
      error: { code: "pattern.version-mismatch", path: ["patterns", input.pattern], reason: { expected: target.version, stored, issue: "migration-required" } },
    }
  }
  const patterns: Record<string, string> = { ...base.patterns, [input.pattern]: input.version }
  for (const id of target?.kind === "hybrid" ? target.sources : []) {
    const source = manifest.patterns.find(pattern => pattern.id === id)
    if (source && own(patterns, id) === undefined) patterns[id] = source.version
  }
  return { ok: true, config: { ...base, activePattern: input.pattern, patterns } }
}
