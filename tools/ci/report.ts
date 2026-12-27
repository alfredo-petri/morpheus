import { appendFileSync } from "node:fs"
import { repeatCommand } from "./projects.ts"

export interface CiFailure {
  readonly file: string
  readonly test: string
  readonly command: string
}

export interface CiCase {
  readonly id: string
  readonly file: string
  readonly name: string
  readonly status: "passed" | "failed" | "skipped"
}

export interface CiReport {
  readonly kind: "vitest" | "playwright"
  readonly project: string
  readonly shard: number
  readonly shardCount: number
  readonly files: readonly string[]
  readonly tests: number
  readonly passed: number
  readonly failed: number
  readonly skipped: number
  readonly durationMs: number
  readonly ok: boolean
  readonly failures: readonly CiFailure[]
  readonly cases: readonly CiCase[]
}

export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`
}

export function summaryMarkdown(report: CiReport): string {
  const lines = [
    `| Project | Shard | Files | Tests | Failed | Skipped | Duration |`,
    `| --- | --- | ---: | ---: | ---: | ---: | ---: |`,
    `| ${report.project} | ${report.shard}/${report.shardCount} | ${report.files.length} | ${report.tests} | ${report.failed} | ${report.skipped} | ${seconds(report.durationMs)} |`,
  ]
  if (report.failures.length > 0) {
    lines.push("", "Failed tests:")
    for (const failure of report.failures) {
      lines.push(`- \`${failure.file}\` › ${failure.test}`, `  - repeat: \`${failure.command}\``)
    }
  }
  return `${lines.join("\n")}\n`
}

export function appendSummary(markdown: string): void {
  process.stdout.write(markdown)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown)
}

export function failureFor(project: string, file: string, test: string): CiFailure {
  return { file, test, command: repeatCommand(project, file) }
}
