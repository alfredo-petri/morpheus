import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { BUDGETS, formatReport, measurePackage } from "../tools/bundle/measure.ts"

const root = join(import.meta.dirname, "..")

describe("C7 public bundle budget", () => {
  it("stays within the per-entry and total limits, keeps zod out of ./react and reports baselines", async () => {
    const report = await measurePackage(root)
    expect(report.failures, formatReport(report)).toEqual([])
    expect(report.ok).toBe(true)
    expect(report.reactZodReachable).toBe(false)
    const byName = Object.fromEntries(report.entries.map(entry => [entry.name, entry]))
    expect(byName.css?.withinBudget).toBe(true)
    expect(byName.css?.gzipBytes).toBeLessThanOrEqual(BUDGETS.css)
    expect(byName.css?.baselineGzipBytes).toBeGreaterThan(0)
    expect(byName.css?.deltaGzipBytes).toBe(byName.css!.gzipBytes - byName.css!.baselineGzipBytes)
    expect(byName.tailwind?.baselineGzipBytes).toBe(0)
    expect(byName.react?.baselineGzipBytes).toBe(0)
    expect(byName.tailwind?.withinBudget).toBe(true)
    expect(byName.react?.withinBudget).toBe(true)
    expect(report.totalGzipBytes).toBe((byName.css?.gzipBytes ?? 0) + (byName.tailwind?.gzipBytes ?? 0) + (byName.react?.gzipBytes ?? 0))
    expect(report.totalGzipBytes).toBeLessThanOrEqual(BUDGETS.total)
    expect(report.deltaTotalGzipBytes).toBe(report.totalGzipBytes - report.baselineTotalGzipBytes)
    expect(report.publicWithZodGzipBytes).toBeGreaterThan(report.totalGzipBytes)
    expect(report.others.map(entry => entry.name)).toEqual(expect.arrayContaining(["core", "astro", "react/editor"]))
    const visualEditor = report.others.find(entry => entry.name === "react/editor")
    expect(visualEditor?.proposedCeilingGzipBytes).toBe(30000)
    expect(visualEditor?.withinProposedCeiling).toBe(true)
    expect(formatReport(report)).toContain("public with zod")
    for (const entry of report.entries) {
      const inputs = entry.inputs.join("\n")
      if (entry.name === "react") {
        expect(inputs).not.toContain("zod")
        expect(inputs).not.toContain("/css/index.js")
        expect(inputs).not.toContain("editor")
        expect(inputs).not.toContain("preview")
        expect(inputs).not.toContain("mcp")
      }
    }
  }, 60_000)
})
