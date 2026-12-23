import { expect, it } from "vitest"
import { editorMessages } from "../src/editor/messages.ts"
import { labeledError } from "../src/react/editor/messages.ts"

it("formats the reason details of contrast errors with Intl in both catalogs", () => {
  const en = labeledError("contrast.insufficient", editorMessages.en, "en", { ratio: 3.12, minimum: 4.5 })
  expect(en).toContain("3.12")
  expect(en).toContain("4.5")
  const pt = labeledError("contrast.insufficient", editorMessages["pt-BR"], "pt-BR", { ratio: 3.12, minimum: 4.5 })
  expect(pt).toContain("3,12")
  expect(pt).toContain("4,5")
})
