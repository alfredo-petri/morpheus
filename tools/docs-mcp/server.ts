import { lstatSync, readFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { McpServer } from "@modelcontextprotocol/server"
import { memorySkillFiles, SkillsExtension } from "@modelcontextprotocol/server/ext/skills"
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio"
import { marked } from "marked"
import { z } from "zod"

const root = resolve(process.argv[2] ?? join(import.meta.dirname, "../.."))
const { name, version } = z.object({
  name: z.string().transform(value => value.split("/").pop()).pipe(z.string().regex(/^[a-z][a-z0-9-]*$/)),
  version: z.string().min(1),
}).parse(JSON.parse(readFileSync(join(root, "package.json"), "utf8")))

// Keep the public catalog separate from contributor guides and unrelated local skills.
function readPublicFile(path: string) {
  let current = root
  for (const part of path.split("/")) {
    current = join(current, part)
    if (lstatSync(current).isSymbolicLink()) throw new Error(`Unexpected symlink: ${path}`)
  }
  return readFileSync(current, "utf8")
}

const skill = `${name}-docs/SKILL.md`
const skills = await SkillsExtension.load(memorySkillFiles({
  [skill]: readPublicFile(`.agents/skills/${skill}`),
}), { strict: true })
const server = new McpServer({ name: `${name}-docs`, version }, { extensions: [skills] })

function parseGuide(path: string) {
  const id = path.slice(0, -3).toLowerCase()
  if (!/^[a-z0-9-]+(\/[a-z0-9-]+)*$/.test(id)) throw new Error(`Invalid guide ID: ${id}`)
  const text = readPublicFile(`docs/${path}`)
  const sections = new Map<string, string>()
  let section = ""
  let title = ""
  for (const token of marked.lexer(text)) {
    if (token.type === "heading" && token.depth === 1) title = token.text
    if (token.type === "heading" && token.depth === 2) {
      section = token.text
      if (sections.has(section)) throw new Error(`Duplicate heading in ${id}: ${section}`)
    }
    if (section) sections.set(section, (sections.get(section) ?? "") + token.raw)
  }
  if (!title) throw new Error(`Missing title: ${id}`)
  return { id, uri: `${name}://docs/${id}`, title, sections, text }
}

// Resolve files once at startup. Requests only look up IDs in this immutable snapshot.
const guides = new Map<string, ReturnType<typeof parseGuide>>()
const docs = join(root, "docs")
for (const file of readdirSync(docs, { recursive: true, encoding: "utf8" }).sort()) {
  if (!file.endsWith(".md")) continue
  const guide = parseGuide(file.replaceAll("\\", "/"))
  const { id, uri, title, text } = guide
  if (guides.has(id)) throw new Error(`Duplicate ID: ${id}`)
  guides.set(id, guide)
  const mimeType = "text/markdown"
  server.registerResource(id, uri, { title, mimeType }, () => ({
    contents: [{ uri, text, mimeType }],
  }))
}
if (!guides.has("index")) throw new Error("Missing docs/INDEX.md")

const index = Array.from(guides.values(), ({ id, uri, title, sections }) => ({
  id, uri, title, sections: [...sections.keys()],
}))
const annotations = { readOnlyHint: true, openWorldHint: false }
const result = (text: string, isError = false) => ({
  content: [{ type: "text" as const, text }], isError,
})
const id = z.string().min(1)
const read = (text?: string) => text === undefined
  ? result("Unknown document or section. Check docs_index for exact names.", true)
  : result(text)

server.registerTool("docs_version", {
  description: "Identify the selected documentation release.", annotations,
}, () => result(JSON.stringify({ name, version })))
server.registerTool("docs_index", {
  description: "List guides, section names and Markdown resource URIs.", annotations,
}, () => result(JSON.stringify(index)))
server.registerTool("docs_search", {
  description: "Find guides by literal text, ignoring case.", annotations,
  inputSchema: z.object({ query: z.string().trim().min(1) }),
}, ({ query }) => {
  const term = query.toLowerCase()
  return result(JSON.stringify(index.filter(item => guides.get(item.id)?.text.toLowerCase().includes(term))))
})
server.registerTool("docs_read", {
  description: "Read the full Markdown of a guide by ID.", annotations,
  inputSchema: z.object({ id }),
}, ({ id }) => read(guides.get(id)?.text))
server.registerTool("docs_read_section", {
  description: "Read one section using the exact heading from docs_index.", annotations,
  inputSchema: z.object({ id, section: z.string().min(1) }),
}, ({ id, section }) => read(guides.get(id)?.sections.get(section)))

await server.connect(new StdioServerTransport())
