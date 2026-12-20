import { globSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { Client } from "@modelcontextprotocol/client"
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import { afterAll, beforeAll, expect, it } from "vitest"

const root = resolve(process.env.DOCS_ROOT ?? ".")
const read = (path: string) => readFileSync(join(root, path), "utf8")
const pkg: { name: string; version: string } = JSON.parse(read("package.json"))
const name = pkg.name.split("/").pop()
const client = new Client({ name: "docs-contract", version: "1.0.0" })
const skills = new SkillsClient(client)

beforeAll(async () => {
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [resolve(import.meta.dirname, "server.ts"), root],
  }))
})
afterAll(async () => { await client.close() })

async function call(tool: string, args: Record<string, string> = {}) {
  const result = await client.callTool({ name: tool, arguments: args })
  const block = result.content[0]
  if (result.isError || block?.type !== "text") throw new Error(JSON.stringify(result.content))
  return block.text
}

it("publishes every guide in full through tools and resources, with the host version", async () => {
  expect(JSON.parse(await call("docs_version"))).toEqual({ name, version: pkg.version })
  const index: { id: string; uri: string }[] = JSON.parse(await call("docs_index"))
  const files = globSync("docs/**/*.md", { cwd: root })
  expect(files).toContain("docs/INDEX.md")
  expect(index).toHaveLength(files.length)
  const { resources } = await client.listResources()
  for (const file of files) {
    const id = file.slice(5, -3).toLowerCase()
    const uri = `${name}://docs/${id}`
    expect(index).toContainEqual(expect.objectContaining({ id, uri }))
    expect(resources.some(item => item.uri === uri)).toBe(true)
    expect(await call("docs_read", { id })).toBe(read(file))
    const { contents } = await client.readResource({ uri })
    expect(contents[0]).toMatchObject({ text: read(file) })
  }
})

it("searches by topic, returns a single section and rejects missing sections", async () => {
  const hits = JSON.parse(await call("docs_search", { query: "tOoLs" }))
  expect(hits).toContainEqual(expect.objectContaining({ id: "mcp" }))
  expect(JSON.parse(await call("docs_search", { query: "no-such-topic-398" }))).toEqual([])
  const section = await call("docs_read_section", { id: "mcp", section: "Tools" })
  expect(section).toContain("docs_read")
  expect(section).not.toContain("## Setup")
  expect(section.match(/^## /gm)).toHaveLength(1)
  await expect(call("docs_read_section", { id: "mcp", section: "Missing" })).rejects.toThrow()
})

it("does not offer non-manual documents", async () => {
  await expect(call("docs_read", { id: "../constitution" })).rejects.toThrow()
  await expect(client.readResource({ uri: `${name}://docs/constitution` })).rejects.toThrow()
})

it("delivers exactly the reading skill and verifies its digest", async () => {
  const entries = (await skills.list()).skills
  expect(entries).toHaveLength(1)
  const skill = await skills.read(entries[0])
  expect(skill.verified).toBe(true)
  expect(skill.text).toBe(read(`.agents/skills/${name}-docs/SKILL.md`))
})
