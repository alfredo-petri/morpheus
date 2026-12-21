// Records 0.2.0 results: node test/compat/record.ts <checkout of v0.2.0>
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { capabilities, context } from "../fixtures.ts"
import { samples } from "./samples.ts"

const checkout = process.argv[2]
if (!checkout) throw new Error("Pass the path of a v0.2.0 checkout with dist/")
const core = await import(pathToFileURL(join(checkout, "dist/core/index.js")).href)
const css = await import(pathToFileURL(join(checkout, "dist/css/index.js")).href)
const recorded: Record<string, unknown> = {}
for (const [name, config] of Object.entries(samples)) {
  const result = core.resolveDesign({ context, capabilities, manifest: core.referenceManifest, config })
  recorded[name] = { result, css: result.ok ? css.toCssVariables(result.value) : null }
}
writeFileSync(join(import.meta.dirname, "0.2.0.json"), `${JSON.stringify(recorded, null, 2)}\n`)
