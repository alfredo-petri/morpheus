import { describe, expect, it, vi } from "vitest"
import { COMPAT_TAG_MESSAGE, compatAvailability } from "./compat-old.ts"

describe("0.8.0 compatibility tag availability", () => {
  it("runs when the old dist is provided or the tag exists, including in CI", () => {
    expect(compatAvailability({ provided: "/tmp/old-dist", tagAvailable: false, ci: "true" })).toBe(true)
    expect(compatAvailability({ tagAvailable: true, ci: "true" })).toBe(true)
  })

  it("fails with a clear message in CI when the tag is missing", () => {
    expect(() => compatAvailability({ tagAvailable: false, ci: "true" })).toThrow(COMPAT_TAG_MESSAGE)
    expect(COMPAT_TAG_MESSAGE).toMatch(/v0\.8\.0/)
    expect(COMPAT_TAG_MESSAGE).toMatch(/git fetch --tags/)
    expect(COMPAT_TAG_MESSAGE).toMatch(/CI/)
  })

  it("skips with a warning outside CI when the tag is missing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    try {
      expect(compatAvailability({ tagAvailable: false, ci: "" })).toBe(false)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(COMPAT_TAG_MESSAGE))
      expect(write).toHaveBeenCalledWith(expect.stringContaining(COMPAT_TAG_MESSAGE))
    } finally {
      warn.mockRestore()
      write.mockRestore()
    }
  })
})
