import { expect, it } from "vitest"
import config, { coverage } from "../vitest.config.ts"

it("excludes the three command scripts that only run as entry points from coverage", () => {
  for (const script of [
    "tools/build/copy-assets.ts", "tools/bundle/run.ts", "tools/react/matrix.ts",
    "tools/ci/run-shard.ts", "tools/ci/run-browser-shard.ts", "tools/ci/run-colors.ts", "tools/ci/changed.ts", "tools/ci/baseline.ts", "tools/ci/final.ts",
  ]) {
    expect(coverage.exclude, script).toContain(script)
  }
  for (const imported of ["tools/colors/run.ts", "tools/postgres/run.ts", "tools/build/generate-skill.ts", "tools/ci/projects.ts"]) {
    expect(coverage.exclude, imported).not.toContain(imported)
  }
})

it("keeps the effective coverage configuration at the root with the same scope, exclusions and reports", () => {
  const rootCoverage = (config as { test?: { coverage?: typeof coverage } }).test?.coverage
  expect(rootCoverage).toEqual(coverage)
  expect(coverage.provider).toBe("v8")
  expect(coverage.include).toEqual(["src/**/*.ts", "tools/**/*.ts"])
  expect(coverage.exclude).toEqual(expect.arrayContaining([
    "dist/**", "**/*.test.ts", "test/**", "examples/**", "**/fixtures/**",
    "tools/docs-mcp/server.ts", "tools/release/check.ts", "tools/release/rehearse.ts",
    "tools/build/copy-assets.ts", "tools/bundle/run.ts", "tools/react/matrix.ts",
  ]))
  expect(coverage.reporter).toEqual(["text-summary", "json-summary", "html"])
  expect(coverage.reportsDirectory).toBe("coverage")
})
