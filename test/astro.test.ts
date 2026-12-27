import { describe, expect, it } from "vitest"
import type { DesignConfig, DesignContext, DesignResolution, DesignResult } from "@alfredo-petri/morpheus/core"
import { resolveDesign } from "@alfredo-petri/morpheus/core"
import { surfaceStyleSheet, surfaceProps } from "@alfredo-petri/morpheus/astro"
import { toCssText, toCssVariables } from "@alfredo-petri/morpheus/css"
import { deepFreeze, input, profiles } from "./fixtures.ts"

function ok(result: DesignResult): DesignResolution {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

function resolution(context: DesignContext = { organization: "acme", surface: "public" }): DesignResolution {
  const config: DesignConfig = deepFreeze({ ...profiles, context })
  return ok(resolveDesign(input(config, { context })))
}

const surface = '[data-morpheus-org="acme"][data-morpheus-surface="public"]'

describe("Astro helpers", () => {
  it("emits attributes and concrete-theme variables without ever writing a full duration inline", () => {
    const resolved = resolution()
    const light = surfaceProps(resolved, { theme: "light", motion: "full" })
    expect(light).toMatchObject({
      style: expect.any(String),
      "data-morpheus-pattern": "editorial",
      "data-morpheus-control-motion": "subtle",
    })
    expect(light.style).toContain(`--morpheus-color-brand: ${resolved.tokens.color.light.brand.$value.hex};`)
    expect(light.style).toContain("--morpheus-radius: 6px;")
    expect(light.style).not.toContain("--morpheus-duration")
    expect(light.style).not.toContain("200ms")
    expect(light).not.toHaveProperty("data-morpheus-org")
    expect(light).not.toHaveProperty("data-morpheus-surface")

    const dark = surfaceProps(resolved, { theme: "dark", motion: "full" })
    expect(dark.style).toContain(`--morpheus-color-brand: ${resolved.tokens.color.dark.brand.$value.hex};`)
    expect(dark.style).not.toContain("--morpheus-duration")

    const reduced = surfaceProps(resolved, { theme: "dark", motion: "reduced" })
    expect(reduced.style).toContain("--morpheus-duration: 0ms;")
    expect(reduced.style).not.toContain("200ms")
  })

  it("leaves system and inherit color/duration resolution to the stylesheet instead of pinning inline values", () => {
    const resolved = resolution()
    for (const theme of ["system", "inherit"] as const) {
      const props = surfaceProps(resolved, { theme, motion: "system" })
      expect(props.style).toContain("--morpheus-radius: 6px;")
      expect(props.style).not.toContain("--morpheus-color-")
      expect(props.style).not.toContain("--morpheus-duration")
      expect(props["data-morpheus-pattern"]).toBe("editorial")
    }
    const light = surfaceProps(resolved, { theme: "light", motion: "system" })
    expect(light.style).toContain("--morpheus-color-brand")
    expect(light.style).not.toContain("--morpheus-duration")
  })

  it("emits host-scoped stylesheets identical to toCssText and composes reduced motion selectors", () => {
    const resolved = resolution()
    const scope = {
      surface,
      dark: ':where(.dark) &',
      reducedMotion: { selector: '[data-morpheus-motion="reduced"]' },
    }
    const sheet = surfaceStyleSheet(resolved, scope)
    expect(sheet).toBe(toCssText(toCssVariables(resolved), scope))
    expect(sheet).toContain("@media (prefers-reduced-motion: reduce)")
    expect(sheet).not.toContain("@media (prefers-color-scheme: dark)")
    expect(sheet).not.toContain(":root")
  })

  it("rejects invalid options and values", () => {
    const resolved = resolution()
    expect(() => surfaceProps(resolved, { theme: "neon" as never })).toThrow(TypeError)
    expect(() => surfaceProps(resolved, { motion: "none" as never })).toThrow(TypeError)
    expect(() => surfaceProps(resolved, null as never)).toThrow(TypeError)
    expect(() => surfaceProps(null as never, {})).toThrow(TypeError)
    expect(() => surfaceStyleSheet(resolved, { surface: "html", dark: ":where(.dark) &" })).toThrow(TypeError)
  })

  it.skip("proof gate: new skipped test", () => {
    expect(1).toBe(1)
  })
})
