import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { toCssText, toCssVariables } from "@alfredo-petri/morpheus/css"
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

it("renders the SSR stylesheet recipe with surface attributes and raw CSS in both React versions", () => {
  const resolution = ok(resolveDesign(input(profiles)))
  const scope = {
    surface: '[data-morpheus-org="acme"][data-morpheus-surface="public"]',
    dark: { media: { prefersColorScheme: "dark" as const } },
    reducedMotion: { selector: '[data-morpheus-motion="reduced"]' },
  }
  const css = toCssText(toCssVariables(resolution), scope)
  const html = renderToStaticMarkup(createElement("div", null,
    createElement("style", { nonce: "nonce-123", dangerouslySetInnerHTML: { __html: css } }),
    createElement(MorpheusSurface, {
      resolution,
      theme: "system",
      motion: "system",
      "data-morpheus-org": "acme",
      "data-morpheus-surface": "public",
    } as never, "Content")))
  const style = /<style nonce="nonce-123">([\s\S]*?)<\/style>/.exec(html)
  expect(style?.[1]).toBe(css)
  expect(html).not.toContain("&quot;")
  expect(html).toContain('data-morpheus-org="acme"')
  expect(html).toContain('data-morpheus-surface="public"')
  expect(html).toContain("Content")
})
