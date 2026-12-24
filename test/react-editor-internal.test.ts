import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { editorMessages } from "../src/editor/messages.ts"
import { errorMessage, labeledError } from "../src/react/editor/messages.ts"
import { PREVIEW_ERROR_CODES } from "../src/preview/index.ts"

it("formats the reason details of contrast errors with Intl in both catalogs", () => {
  const en = labeledError("contrast.insufficient", editorMessages.en, "en", { ratio: 3.12, minimum: 4.5 })
  expect(en).toContain("3.12")
  expect(en).toContain("4.5")
  const pt = labeledError("contrast.insufficient", editorMessages["pt-BR"], "pt-BR", { ratio: 3.12, minimum: 4.5 })
  expect(pt).toContain("3,12")
  expect(pt).toContain("4,5")
})


const root = join(import.meta.dirname, "..")

function exportsOf(source: string, kind: "value" | "type"): string[] {
  const pattern = kind === "value" ? /export\s*\{([^}]*)\}\s*from/g : /export\s+type\s*\{([^}]*)\}\s*from/g
  return [...source.matchAll(pattern)].flatMap(match =>
    match[1]!.split(",").map(entry => entry.trim().replace(/^type\s+/, "")).filter(Boolean)).sort()
}

it("exports exactly the editor values and types listed in the public guide", () => {
  const source = readFileSync(join(root, "src/react/editor/index.ts"), "utf8")
  const values = exportsOf(source, "value")
  const types = exportsOf(source, "type")
  expect(values).toEqual([
    "DesignEditor", "EditorButton", "EditorDialog", "EditorRadioGroup", "EditorSelect", "PreviewFrame",
    "RangeControl", "choosePreviewTarget", "nativeEditorComponents", "validateEditorPreviewBinding",
  ])
  expect(types).toEqual([
    "DesignEditorChromeApi", "DesignEditorComponents", "DesignEditorProps", "EditorPreviewBinding", "EditorSlotOption",
    "EditorSlotProps", "PreviewErrorState", "PreviewFrameOptions", "PreviewFrameProps", "PreviewHostCallbacks", "PreviewWorkingGetters",
  ])
  const guide = readFileSync(join(root, "docs/editor-ui.md"), "utf8")
  const row = guide.split("\n").find(line => line.startsWith("| `@alfredo-petri/morpheus/react/editor` |"))
  expect(row).toBeTruthy()
  const documented = [...row!.matchAll(/`([A-Za-z0-9_]+)`/g)].map(match => match[1]!).filter(name => name !== "@alfredo-petri/morpheus/react/editor").sort()
  expect([...values, ...types].sort()).toEqual(documented)
})

it("records that the visual editor UI is delivered instead of a future step", () => {
  const index = readFileSync(join(root, "aicontext/INDEX.md"), "utf8")
  expect(index).not.toMatch(/UI do editor (?:no passo seguinte|em seguida|no seguinte)/i)
  expect(index).toMatch(/UI do editor entregue/i)
})


it("localizes every preview error code in both catalogs (round 3 item 12)", () => {
  const fallbackEn = editorMessages.en["error.editor.config-invalid"]
  const fallbackPt = editorMessages["pt-BR"]["error.editor.config-invalid"]
  for (const code of PREVIEW_ERROR_CODES) {
    const en = errorMessage(editorMessages.en, code)
    const pt = errorMessage(editorMessages["pt-BR"], code)
    expect(en, code).not.toBe(fallbackEn)
    expect(pt, code).not.toBe(fallbackPt)
    expect((editorMessages.en as Record<string, string | undefined>)[`error.${code}`], code).toBeTruthy()
    expect((editorMessages["pt-BR"] as Record<string, string | undefined>)[`error.${code}`], code).toBeTruthy()
  }
})
