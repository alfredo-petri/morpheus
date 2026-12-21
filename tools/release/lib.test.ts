import { expect, it } from "vitest"
import { parseRehearsalArgs } from "./lib.ts"

it("rejects a source with a fragment, because the rehearsal appends the tag itself", () => {
  expect(parseRehearsalArgs(["--source=git+https://example.com/morphic.git"]))
    .toEqual({ keep: false, source: "git+https://example.com/morphic.git" })
  expect(() => parseRehearsalArgs(["--source=git+https://example.com/morphic.git#v0.2.0"]))
    .toThrow(/fragment.*v<version>/)
})
