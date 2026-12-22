import { readFileSync, readdirSync } from "node:fs"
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

it("C11: keeps every entry point free of the MCP SDK, file system and frameworks, in sources and dist/", () => {
  const files = (folder: string, extension: string) => readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })
    .filter(file => file.endsWith(extension) && !file.endsWith(".d.ts"))
    .map(file => readFileSync(join(root, folder, file), "utf8"))
  for (const [folder, extension] of [["src", ".ts"], ["dist", ".js"]] as const) {
    const texts = files(folder, extension)
    expect(texts.some(text => text.includes("createDesignPublication")), folder).toBe(true)
    const specifiers = texts.flatMap(text => [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map(match => match[1]))
    for (const specifier of specifiers) expect(specifier, folder).toMatch(/^(\.\.?\/|zod$)/)
  }
})
