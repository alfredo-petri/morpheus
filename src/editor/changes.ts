import { diffDesign } from "../core/diff.ts"
import { deepFreeze, isRecord, own } from "../core/own.ts"
import type { DesignChange, DesignConfig, DesignManifest, HybridPattern, JsonValue } from "../core/types.ts"
import type { ConfirmationSummary } from "./types.ts"

function hybridUsedSources(active: HybridPattern, config: DesignConfig): Set<string> {
  const used = new Set<string>()
  for (const section of Object.values(active.sections)) used.add(section.default.pattern)
  const chosen = own(config.preferences, active.id)?.sections
  if (chosen) for (const choice of Object.values(chosen)) if (choice.pattern !== undefined) used.add(choice.pattern)
  return used
}

function addedEffective(path: readonly (string | number)[], after: DesignConfig, active: DesignManifest["patterns"][number] | undefined): boolean {
  const root = path[0]
  if (root !== "preferences") return root === "identity" || root === "activePattern" || root === "patterns"
  const profile = path[1]
  if (profile === undefined || profile === after.activePattern || typeof profile !== "string") return true
  if (active?.kind !== "hybrid" || !hybridUsedSources(active, after).has(profile)) return false
  if (path[2] !== "controls") return true
  const controlId = path[3]
  if (controlId === undefined) return true
  return !Object.hasOwn(active.controls, String(controlId))
}

function addedChanges(value: unknown, path: readonly (string | number)[], after: DesignConfig, active: DesignManifest["patterns"][number] | undefined): DesignChange[] {
  if (isRecord(value)) {
    return Object.keys(value).sort().flatMap(key => addedChanges(value[key], [...path, key], after, active))
  }
  return [{ path, kind: "added", after: structuredClone(value) as JsonValue, effective: addedEffective(path, after, active) }]
}

/** What the actor sees before confirming: the changes, or why they cannot be computed. */
export function changesFor(before: DesignConfig | null, after: DesignConfig, manifest: DesignManifest): Pick<ConfirmationSummary, "changes" | "changesError"> {
  if (before === null) {
    const active = manifest.patterns.find(pattern => pattern.id === after.activePattern)
    return { changes: deepFreeze(addedChanges(after, [], after, active)) }
  }
  const diff = diffDesign(before, after, { manifest })
  if (diff.ok) return { changes: diff.value }
  const codes = diff.errors.map(error => error.code)
  const code = (["schema.unsupported-version", "migration.required"] as const).find(candidate => codes.includes(candidate)) ?? "publication.invalid"
  return { changesError: deepFreeze({ code, errors: structuredClone(diff.errors) }) }
}
