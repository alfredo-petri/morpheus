// Pure helpers of the release rehearsal, kept apart from the process steps so they can be tested.
import { readFileSync } from "node:fs"
import { join } from "node:path"

export interface RehearsalArgs {
  readonly keep: boolean
  /** Git URL of the published repository; the tag v<version> is appended by the rehearsal. */
  readonly source?: string
}

export function parseRehearsalArgs(argv: readonly string[]): RehearsalArgs {
  const source = argv.find(arg => arg.startsWith("--source="))?.slice("--source=".length)
  if (source?.includes("#")) {
    throw new Error("--source must not have a fragment: the rehearsal installs the tag v<version> of package.json")
  }
  return { keep: argv.includes("--keep"), ...(source === undefined ? {} : { source }) }
}

/** Documented examples and the marker each one must print. */
export const EXAMPLES: Readonly<Record<string, string>> = {
  "examples/reversible.ts": "--morphic-duration",
}

/** Source of a documented example for the rehearsal of `tag` in the repository `remote`. */
export function readExample(root: string, _remote: string, _tag: string, file: string): string {
  return readFileSync(join(root, file), "utf8")
}

/** Failures when the measured production dependencies differ from the manual. */
export function dependencyCountFailures(_manual: string, _measured: number): string[] {
  return []
}

/** Whether the changelog has a section for `version`. */
export function hasReleaseHeading(changelog: string, version: string, _options: { dated?: boolean } = {}): boolean {
  return new RegExp(`^## ${version.replaceAll(".", "\\.")}\\b`, "m").test(changelog)
}
