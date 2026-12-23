import assert from "node:assert/strict"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { PreviewFrame, validateEditorPreviewBinding } from "@alfredo-petri/morpheus/react/editor"
import type { EditorPreviewBinding } from "@alfredo-petri/morpheus/react/editor"

const binding: EditorPreviewBinding = {
  editorOrigin: "https://editor.example.com:5173",
  previewOrigin: "https://preview.example.com:4443",
  previewPaths: ["/preview", "/published"],
  routeTargets: {
    "GET /preview": { kind: "draft" },
    "POST /preview": { kind: "draft" },
    "GET /published": { kind: "published" },
  },
  csrf: { field: "csrf", token: "t".repeat(32) },
  initial: { path: "/preview", target: { kind: "draft" } },
}

const checked = validateEditorPreviewBinding(binding)
assert.ok(checked.ok)
const html = renderToStaticMarkup(createElement(PreviewFrame, {
  options: { binding, title: "Preview", widths: [360, 768, 1280], initialWidth: 768 },
}))
assert.match(html, /sandbox="allow-scripts allow-forms allow-same-origin"/)
assert.match(html, /color-scheme:\s*light dark/)
assert.doesNotMatch(html, /morpheus_load/)
const missing = { ...binding, previewPaths: ["/other"], routeTargets: {}, initial: { path: "/preview", target: { kind: "draft" as const } } }
assert.equal(validateEditorPreviewBinding(missing).ok, false)
console.log("editor-ui example: PreviewFrame validated the binding without a URL correlation in server markup")
