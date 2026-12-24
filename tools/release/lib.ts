// Pure helpers of the release rehearsal, kept apart from the process steps so they can be tested.
import { execFileSync } from "node:child_process"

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
  "examples/reversible.ts": "--morpheus-duration",
  "examples/publication.ts": "DesignRevisionPublished example-org/public #3",
  "examples/postgres.ts": "published revision 1 on PostgreSQL; 1 event delivered",
  "examples/rendering.ts": "rendering example: #0001ff -> #0001ff",
  "examples/editor.ts": "editor example: published revision 1 with confirmation",
  "examples/design-mcp.ts": "design-mcp example: 18 tools, skill morpheus-design",
  "examples/preview.ts": "preview example: 200 draft, 200 es, 403 preview.session-invalid; other organization 403 preview.session-invalid with 0 reads",
}

/** Documented examples that need React (and react-dom/server); they run only in React consumers. */
export const REACT_EXAMPLES: Readonly<Record<string, string>> = {
  "examples/react.ts": "react example: server markup without inline styles",
  "examples/editor-ui.ts": "editor-ui example: PreviewFrame validated the binding without a URL correlation in server markup",
}

/** Compiled files behind every `exports` entry; they must be in the tagged tree and the installation. */
export const ENTRY_POINTS: readonly string[] = [
  "dist/core/index.js",
  "dist/core/index.d.ts",
  "dist/css/index.js",
  "dist/css/index.d.ts",
  "dist/publication/index.js",
  "dist/publication/index.d.ts",
  "dist/publication/conformance.js",
  "dist/publication/conformance.d.ts",
  "dist/postgres/index.js",
  "dist/postgres/index.d.ts",
  "dist/tailwind/index.js",
  "dist/tailwind/index.d.ts",
  "dist/tailwind/theme.css",
  "dist/react/index.js",
  "dist/react/index.d.ts",
  "dist/react/editor/index.js",
  "dist/react/editor/index.d.ts",
  "dist/astro/index.js",
  "dist/astro/index.d.ts",
  "dist/editor/index.js",
  "dist/editor/index.d.ts",
  "dist/mcp/index.js",
  "dist/mcp/index.d.ts",
  "dist/preview/index.js",
  "dist/preview/index.d.ts",
  "dist/preview/server.js",
  "dist/preview/server.d.ts",
  "dist/preview/client.js",
  "dist/preview/client.d.ts",
  "dist/skills/morpheus-design/SKILL.md",
]

/** Source of a documented example for the rehearsal of `tag` in the repository `remote`. */
export function readExample(remote: string, tag: string, file: string): string {
  return execFileSync("git", ["show", `${tag}:${file}`], { cwd: remote, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
}

/** Failures when the measured production dependencies differ from the manual. */
export function dependencyCountFailures(manual: string, measured: number): string[] {
  const match = /\b(\w+) production packages\b/.exec(manual)
  const stated = match ? NUMBERS.indexOf(match[1]?.toLowerCase() ?? "") : -1
  if (stated < 0) return ["docs/core.md does not state the number of production packages"]
  return stated === measured ? [] : [`docs/core.md states ${stated} production packages, the installation has ${measured}`]
}

const NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"]

/** Whether the changelog has a section for `version`. */
export function hasReleaseHeading(changelog: string, version: string, options: { dated?: boolean } = {}): boolean {
  const escaped = version.replaceAll(".", "\\.")
  return new RegExp(options.dated ? `^## ${escaped} — \\d{4}-\\d{2}-\\d{2}$` : `^## ${escaped}\\b`, "m").test(changelog)
}
