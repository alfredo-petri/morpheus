import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { parseRehearsalArgs, readExample } from "./lib.ts"

const root = join(import.meta.dirname, "../..")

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
    expect(readExample(root, work, "v9.9.9", "examples/reversible.ts")).toBe("console.log(\"from the tag\")\n")
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})
