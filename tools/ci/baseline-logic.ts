// Pure baseline selection and inventory merge rules shared by the CI baseline job and its tests.
import { testId } from "./projects.ts"

export interface NamedTest {
  readonly file: string
  readonly name: string
}

export interface BaselineInputs {
  readonly eventName: string
  readonly ref: string
  readonly pullRequestBaseSha?: string
  readonly beforeSha?: string
  readonly headSha: string
  readonly inputBase?: string
}

export interface BaselineSelection {
  readonly sha: string
  readonly source: string
  readonly self: boolean
}

export const BASELINE_DATABASE_URL = "postgres://baseline@127.0.0.1:1/baseline"

export function isCommitSha(value: string | undefined): value is string {
  return typeof value === "string" && /^[0-9a-f]{40}$/i.test(value) && !/^0{40}$/.test(value)
}

/**
 * Resolve the baseline commit from the event, never from a moving origin/main.
 * PR uses pull_request.base.sha; push to main uses github.event.before when it is a valid commit;
 * workflow_dispatch accepts inputs.base; first/forced push, tag promotions and dispatch without base
 * use the candidate itself as an explicit fallback. CLI --base overrides all.
 */
export function resolveBaselineSelection(input: BaselineInputs, isValidCommit: (sha: string) => boolean): BaselineSelection {
  if (!isCommitSha(input.headSha)) throw new Error("Candidate head SHA is missing or invalid")
  const head = input.headSha.toLowerCase()
  if (input.eventName === "pull_request") {
    if (!isCommitSha(input.pullRequestBaseSha)) throw new Error("pull_request.base.sha is missing or invalid")
    const sha = input.pullRequestBaseSha.toLowerCase()
    if (!isValidCommit(sha)) throw new Error(`pull_request.base.sha ${sha} is not available in this checkout`)
    return { sha, source: "pull_request.base.sha", self: sha === head }
  }
  if (input.eventName === "push" && input.ref === "refs/heads/main") {
    if (isCommitSha(input.beforeSha)) {
      const sha = input.beforeSha.toLowerCase()
      if (isValidCommit(sha)) return { sha, source: "push.before", self: sha === head }
    }
    return { sha: head, source: "push main without valid before; candidate fallback", self: true }
  }
  if (input.eventName === "workflow_dispatch") {
    const requested = input.inputBase?.trim() ?? ""
    if (requested !== "") {
      if (!isCommitSha(requested)) {
        throw new Error(`workflow_dispatch.inputs.base ${JSON.stringify(requested)} is invalid`)
      }
      const sha = requested.toLowerCase()
      if (!isValidCommit(sha)) {
        throw new Error(`workflow_dispatch.inputs.base ${sha} is not available in this checkout`)
      }
      return { sha, source: "workflow_dispatch.inputs.base", self: sha === head }
    }
    return { sha: head, source: "workflow_dispatch without base; candidate fallback", self: true }
  }
  return { sha: head, source: `${input.eventName} ${input.ref}; candidate fallback`, self: true }
}

export function duplicateTestIds(entries: readonly NamedTest[]): string[] {
  const seen = new Map<string, number>()
  for (const entry of entries) {
    const id = testId(entry.file, entry.name)
    seen.set(id, (seen.get(id) ?? 0) + 1)
  }
  return [...seen].filter(([, count]) => count > 1).map(([id]) => id).sort()
}

/**
 * Merge the root Vitest discovery with the dedicated PostgreSQL discovery. Old base trees exclude
 * PostgreSQL from the root config (disjoint lists); current trees include PostgreSQL in both formats
 * (the same file is found twice and must be counted once). Real duplicates inside either reporter or
 * after merging still fail loudly.
 */
export function mergeVitestDiscovery(
  vitestEntries: readonly NamedTest[],
  postgresEntries: readonly NamedTest[],
): NamedTest[] {
  const rootDuplicates = duplicateTestIds(vitestEntries)
  if (rootDuplicates.length > 0) {
    throw new Error(`Duplicate baseline test IDs in vitest.config discovery: ${rootDuplicates.join(", ")}`)
  }
  const postgresDuplicates = duplicateTestIds(postgresEntries)
  if (postgresDuplicates.length > 0) {
    throw new Error(`Duplicate baseline test IDs in postgres discovery: ${postgresDuplicates.join(", ")}`)
  }
  const rootFiles = new Set(vitestEntries.map(entry => entry.file))
  const postgresOnly = postgresEntries.filter(entry => !rootFiles.has(entry.file))
  const merged = [...vitestEntries, ...postgresOnly]
  const mergedDuplicates = duplicateTestIds(merged)
  if (mergedDuplicates.length > 0) {
    throw new Error(`Duplicate baseline test IDs after merging discovery formats: ${mergedDuplicates.join(", ")}`)
  }
  return merged
}
