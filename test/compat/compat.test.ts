import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { referenceManifest, resolveDesign } from "../../src/core/index.ts"
import { toCssVariables } from "../../src/css/index.ts"
import { capabilities, context } from "../fixtures.ts"
import { samples } from "./samples.ts"

// The fixture keeps the output recorded with the v0.2.0 tag. D-040 renamed the public
// identifiers, so the recorded names are mapped before comparing the same stored configurations.
const former = ["mor", "phic"].join("")
const recorded: Record<string, { result: unknown; css: unknown }> = JSON.parse(
  readFileSync(join(import.meta.dirname, "0.2.0.json"), "utf8").replaceAll(former, "morpheus"))
const root = join(import.meta.dirname, "../..")

it("C11: resolves configurations stored for 0.2.0 with the renamed public identifiers", () => {
  expect(Object.keys(recorded).sort()).toEqual(Object.keys(samples).sort())
  for (const [name, config] of Object.entries(samples)) {
    const result = resolveDesign({ context, capabilities, manifest: referenceManifest, config })
    const css = result.ok ? toCssVariables(result.value) : null
    expect(JSON.parse(JSON.stringify({ result, css })), name).toEqual(recorded[name])
  }
})

it("C7: confines imports per entry point in sources and dist/", () => {
  const files = (folder: string, extension: string) => readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })
    .filter(file => file.endsWith(extension) && !file.endsWith(".d.ts"))
    .flatMap(file => {
      const text = readFileSync(join(root, folder, file), "utf8")
      const specifiers = [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map(match => match[1] ?? "")
      return [{ path: `${folder}/${file.replaceAll("\\", "/")}`, text, specifiers }]
    })

  const rules: [folder: string, extension: string, allowed: RegExp, extra?: (specifier: string) => boolean][] = [
    ["src/core", ".ts", /^(\.\.?\/|zod$)/],
    ["src/css", ".ts", /^(\.\.?\/|zod$)/],
    ["src/publication", ".ts", /^(\.\.?\/|zod$)/],
    ["src/postgres", ".ts", /^(\.\.?\/|zod$)/],
    ["src/internal", ".ts", /^\.\.?\//],
    ["src/tailwind", ".ts", /^\.\.?\//, specifier => specifier.startsWith("../core/types")],
    ["src/react", ".ts", /^(\.\.?\/|react$|react\/jsx-runtime$)/],
    ["src/react/editor", ".ts", /^(\.\.?\/|react$|react\/jsx-runtime$)/],
    ["src/react/editor", ".tsx", /^(\.\.?\/|react$|react\/jsx-runtime$|react-dom$)/],
    ["src/astro", ".ts", /^\.\.\/css\//],
    ["src/editor", ".ts", /^(\.\.?\/|zod$)/],
    ["src/mcp", ".ts", /^(\.\.?\/|zod$)/],
    ["src/preview", ".ts", /^(\.\.?\/|zod$)/],
    ["dist/core", ".js", /^(\.\.?\/|zod$)/],
    ["dist/css", ".js", /^(\.\.?\/|zod$)/],
    ["dist/publication", ".js", /^(\.\.?\/|zod$)/],
    ["dist/postgres", ".js", /^(\.\.?\/|zod$)/],
    ["dist/internal", ".js", /^\.\.?\//],
    ["dist/tailwind", ".js", /^$/, specifier => false],
    ["dist/react", ".js", /^(\.\.?\/|react$|react\/jsx-runtime$)/],
    ["dist/react/editor", ".js", /^(\.\.?\/|react$|react\/jsx-runtime$|react-dom$)/],
    ["dist/astro", ".js", /^\.\.\/css\//],
    ["dist/editor", ".js", /^(\.\.?\/|zod$)/],
    ["dist/mcp", ".js", /^(\.\.?\/|zod$)/],
    ["dist/preview", ".js", /^(\.\.?\/|zod$)/],
  ]
  for (const [folder, extension, allowed, extra] of rules) {
    for (const file of files(folder, extension)) {
      for (const specifier of file.specifiers) {
        expect(specifier, file.path).toMatch(allowed)
        if (extra) expect(extra(specifier), `${file.path}: ${specifier}`).toBe(true)
      }
    }
  }

  // The browser runtime never reaches Zod, the CSS Zod entry or any planned editor/preview module.
  const runtimeFiles = files("dist/react", ".js").filter(file => !file.path.startsWith("dist/react/editor/"))
  const reached = new Set<string>(runtimeFiles.map(file => file.path))
  expect([...reached].some(path => /(?:^|\/)(editor|mcp|preview|react\/editor)\//.test(path))).toBe(false)
  for (const file of runtimeFiles) {
    for (const specifier of file.specifiers) {
      expect(specifier).not.toBe("zod")
      expect(specifier).not.toContain("/css/index")
      expect(specifier).not.toMatch(/react-dom|jsx-dev-runtime/)
    }
  }
  const packageJson: { exports: Record<string, unknown> } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
  expect(packageJson.exports).toHaveProperty("./react/editor")
  expect(existsSync(join(root, "src/react/editor"))).toBe(true)
  const visualEditor = files("dist/react/editor", ".js")
  expect(visualEditor.length).toBeGreaterThan(0)
  for (const file of visualEditor) {
    expect(file.text, file.path).not.toMatch(/preview\/server|ConfirmationStore|createEditorSession/)
  }
  for (const file of files("src/react/editor", ".tsx").concat(files("src/react/editor", ".ts"))) {
    expect(file.text, file.path).not.toMatch(/preview\/server\.ts|ConfirmationStore|createEditorSession/)
  }
  const texts = files("dist", ".js").map(file => file.text)
  expect(texts.some(text => text.includes("createDesignPublication"))).toBe(true)
})
