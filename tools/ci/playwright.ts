// Shared Playwright JSON report parsing for the browser shard runner and the main baseline discovery.
import { relative, resolve } from "node:path"
import { testId } from "./projects.ts"

export interface PlaywrightResult {
  readonly status: string
  readonly duration?: number
}

export interface PlaywrightTest {
  readonly results?: readonly PlaywrightResult[]
  readonly status?: string
  readonly expectedStatus?: string
}

export interface PlaywrightSpec {
  readonly title: string
  readonly ok?: boolean
  readonly tests?: readonly PlaywrightTest[]
}

export interface PlaywrightSuite {
  readonly title: string
  readonly file?: string
  readonly specs?: readonly PlaywrightSpec[]
  readonly suites?: readonly PlaywrightSuite[]
}

export interface PlaywrightReport {
  readonly suites: readonly PlaywrightSuite[]
  readonly stats?: {
    readonly expected?: number
    readonly unexpected?: number
    readonly skipped?: number
    readonly flaky?: number
    readonly duration?: number
  }
  readonly errors?: readonly unknown[]
}

export interface PlaywrightCase {
  readonly id: string
  readonly file: string
  readonly title: string
  readonly name: string
  readonly status: "passed" | "failed" | "skipped"
}

export function normalizePlaywrightFile(root: string, fixtureDir: string, file: string | undefined): string | undefined {
  if (!file) return undefined
  const normalized = file.replaceAll("\\", "/")
  if (normalized.startsWith("fixtures/rendering/tests/")) return normalized
  const candidates = [
    relative(root, resolve(fixtureDir, normalized)),
    relative(root, resolve(fixtureDir, "tests", normalized)),
    relative(root, resolve(root, normalized)),
  ].map(candidate => candidate.replaceAll("\\", "/"))
  const matched = candidates.find(candidate => candidate.startsWith("fixtures/rendering/tests/"))
  if (matched) return matched
  if (candidates[0]?.startsWith("fixtures/rendering/")) return candidates[0]
  return `fixtures/rendering/tests/${normalized.replace(/^\.?\//, "")}`
}

function specStatus(spec: PlaywrightSpec): "passed" | "failed" | "skipped" {
  const tests = spec.tests ?? []
  const results = tests.flatMap(test => test.results ?? [])
  const failed = spec.ok === false
    || tests.some(test => test.status === "unexpected" || test.status === "flaky")
    || results.some(result => result.status === "failed" || result.status === "timedOut" || result.status === "interrupted")
  if (failed) return "failed"
  const skipped = tests.length > 0 && tests.every(test =>
    test.status === "skipped"
    || (test.results !== undefined && test.results.length > 0 && test.results.every(result => result.status === "skipped")))
  return skipped ? "skipped" : "passed"
}

export function collectPlaywrightCases(
  report: PlaywrightReport,
  root: string,
  fixtureDir: string,
): { files: string[]; cases: PlaywrightCase[]; failedSuites: { file: string; title: string }[] } {
  const files: string[] = []
  const cases: PlaywrightCase[] = []
  const failedSuites: { file: string; title: string }[] = []
  function walk(suite: PlaywrightSuite, inheritedFile: string | undefined, ancestors: readonly string[], fileRoot: boolean): void {
    const file = normalizePlaywrightFile(root, fixtureDir, suite.file) ?? inheritedFile
    if (file && !files.includes(file)) files.push(file)
    // The top-level suite represents the file itself; only child suites are describes.
    const describeTitles = fileRoot ? [] : [...ancestors, suite.title]
    for (const spec of suite.specs ?? []) {
      if (!file) continue
      const status = specStatus(spec)
      const name = [...describeTitles, spec.title].join(" > ")
      cases.push({ id: testId(file, name), file, title: spec.title, name, status })
      if (status === "failed") failedSuites.push({ file, title: spec.title })
    }
    for (const child of suite.suites ?? []) walk(child, file, describeTitles, false)
  }
  for (const suite of report.suites ?? []) walk(suite, undefined, [], true)
  return { files, cases, failedSuites }
}
