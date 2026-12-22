import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import type { DesignResolution, DesignResult } from "@alfredo-petri/morpheus/core"
import { resolveDesign } from "@alfredo-petri/morpheus/core"
import { MorpheusSurface } from "@alfredo-petri/morpheus/react"
import { input, profiles } from "./fixtures.ts"

function ok(result: DesignResult): DesignResolution {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

it("server-renders children without writing a full duration inline before mount", () => {
  const resolution = ok(resolveDesign(input(profiles)))
  const props = { resolution, theme: "light" as const, motion: "full" as const, children: "Content" }
  const html = renderToStaticMarkup(createElement(MorpheusSurface, props))
  expect(html).toContain("Content")
  expect(html).not.toContain("--morpheus-duration")
  expect(html).not.toContain("200ms")
  expect(html).not.toContain("style=")
  const reduced = renderToStaticMarkup(createElement(MorpheusSurface, { ...props, motion: "reduced" as const }))
  expect(reduced).not.toContain("--morpheus-duration")
})
