import { expect, it } from "vitest"
import { coverage } from "../vitest.config.ts"

it("excludes the three command scripts that only run as entry points from coverage", () => {
  for (const script of ["tools/build/copy-assets.ts", "tools/bundle/run.ts", "tools/react/matrix.ts"]) {
    expect(coverage.exclude, script).toContain(script)
  }
  for (const imported of ["tools/colors/run.ts", "tools/postgres/run.ts", "tools/build/generate-skill.ts"]) {
    expect(coverage.exclude, imported).not.toContain(imported)
  }
})
