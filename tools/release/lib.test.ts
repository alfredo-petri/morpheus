import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { dependencyCountFailures, parseRehearsalArgs, readExample } from "./lib.ts"

it("rejects a source with a fragment, because the rehearsal appends the tag itself", () => {
  expect(parseRehearsalArgs(["--source=git+https://example.com/morphic.git"]))
    .toEqual({ keep: false, source: "git+https://example.com/morphic.git" })
  expect(() => parseRehearsalArgs(["--source=git+https://example.com/morphic.git#v0.2.0"]))
    .toThrow(/fragment.*v<version>/)
})

it("reads each example from the rehearsed tag, not from the local checkout", () => {
  const work = mkdtempSync(join(tmpdir(), "morphic-example-"))
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: work, stdio: "pipe" })
    git("init", "--quiet")
    mkdirSync(join(work, "examples"))
    writeFileSync(join(work, "examples/reversible.ts"), "console.log(\"from the tag\")\n")
    git("add", ".")
    git("-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", "example")
    git("tag", "v9.9.9")
    expect(readExample(work, "v9.9.9", "examples/reversible.ts")).toBe("console.log(\"from the tag\")\n")
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

it("compares the measured production dependencies with the number in the manual", () => {
  const manual = "the other packages, five production packages in v0.2.0. The core"
  expect(dependencyCountFailures(manual, 5)).toEqual([])
  expect(dependencyCountFailures(manual, 6)).toEqual(["docs/core.md states 5 production packages, the installation has 6"])
  expect(dependencyCountFailures("no count here", 5)).toEqual(["docs/core.md does not state the number of production packages"])
})
