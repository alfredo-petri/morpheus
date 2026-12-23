import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { referenceManifest, type DesignConfig } from "@alfredo-petri/morpheus/core"
import { createDesignPublication, createInMemoryDesignRepository } from "@alfredo-petri/morpheus/publication"
import { createEditorSession } from "@alfredo-petri/morpheus/editor"
import type { EditorPreviewBinding } from "@alfredo-petri/morpheus/preview"
import { DesignEditor, PreviewFrame } from "@alfredo-petri/morpheus/react/editor"
import { capabilities, context, profiles } from "./fixtures.ts"

const binding: EditorPreviewBinding = {
  editorOrigin: "https://editor.example.com:5173",
  previewOrigin: "https://preview.example.com:4443",
  previewPaths: ["/preview"],
  routeTargets: { "GET /preview": { kind: "draft" }, "POST /preview": { kind: "draft" } },
  csrf: { field: "csrf", token: "t".repeat(32) },
  initial: { path: "/preview", target: { kind: "draft" } },
}

async function session() {
  const clock = { now: () => new Date("2026-12-23T12:00:00.000Z") }
  const policy = { authorize: async () => ({ allowed: true }) }
  const publication = createDesignPublication({
    repository: createInMemoryDesignRepository(), policy, clock, events: { deliver: async () => {} }, manifest: referenceManifest,
  })
  return createEditorSession({
    publication, policy, clock, context, actor: "ana", sessionId: "tab-1", capabilities, manifest: referenceManifest,
    initialConfig: profiles as DesignConfig,
  })
}

it("server-renders the editor with lang, scoped tokens and an iframe without URL or correlation", async () => {
  const editor = await session()
  const html = renderToStaticMarkup(createElement(DesignEditor, { session: editor, preview: binding }))
  expect(html).toContain('lang="en"')
  expect(html).toMatch(/color-scheme:\s*light dark/)
  expect(html).toContain('sandbox="allow-scripts allow-forms allow-same-origin"')
  expect(html.toLowerCase()).toContain('referrerpolicy="no-referrer"')
  expect(html).toContain("--morpheus-color-background")
  expect(html).not.toContain("morpheus_load")
  expect(html).not.toContain("https://preview.example.com")
  expect(html).not.toMatch(/<iframe[^>]*\ssrc=/)
  // The editor accepts no locale, messages or preferences props: session.preferences() is the only source.
  const forbidden = (props: Record<string, unknown>) => createElement(DesignEditor, { session: editor, preview: binding, ...props } as never)
  void forbidden({ locale: "pt-BR" })
  void forbidden({ messages: {} })
  void forbidden({ preferences: {} })
  // @ts-expect-error the visual editor does not accept a locale prop
  const forbiddenLocale = createElement(DesignEditor, { session: editor, preview: binding, locale: "pt-BR" })
  expect(forbiddenLocale).toBeDefined()
})

it("server-renders PreviewFrame without building a URL or reading the DOM", () => {
  const html = renderToStaticMarkup(createElement(PreviewFrame, {
    options: { binding, title: "Preview", widths: [360, 768, 1280], initialWidth: 360 },
  }))
  expect(html).toContain('title="Preview"')
  expect(html).toContain("360 px")
  expect(html).toMatch(/color-scheme:\s*light dark/)
  expect(html).not.toContain("morpheus_load")
  expect(html).not.toMatch(/<iframe[^>]*\ssrc=/)
})

it("server-renders the typed error and no iframe for an invalid binding", async () => {
  const editor = await session()
  const html = renderToStaticMarkup(createElement(DesignEditor, {
    session: editor,
    preview: { ...binding, editorOrigin: binding.previewOrigin },
  }))
  expect(html).toContain('role="alert"')
  expect(html).not.toContain("<iframe")
})
