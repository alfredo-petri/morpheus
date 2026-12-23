import assert from "node:assert/strict"
import { referenceManifest, type DesignConfig, type HostCapabilities } from "@alfredo-petri/morpheus/core"
import { createDesignPublication, createInMemoryDesignRepository } from "@alfredo-petri/morpheus/publication"
import { createEditorSession } from "@alfredo-petri/morpheus/editor"
import {
  designSkill,
  designToolDefinitions,
  DESIGN_TOOL_NAMES,
  registerDesignTools,
  type DesignMcpServer,
  type JsonSchema,
  type ToolAnnotations,
  type ToolResult,
} from "@alfredo-petri/morpheus/mcp"

const context = { organization: "example-org", surface: "public" } as const
const capabilities: HostCapabilities = {
  sections: [{ id: "intro", type: "hero" }, { id: "notes", type: "articles" }, { id: "work", type: "projects" }],
  renderers: { hero: ["typographic", "showcase"], articles: ["list", "cards"], projects: ["list", "grid", "bento"] },
  fonts: { editorial: { heading: ["Fraunces", "serif"], body: ["Inter", "sans-serif"] } },
}
const config: DesignConfig = {
  schemaVersion: 1,
  context,
  identity: { brand: { l: 0.55, c: 0.15, h: 220 }, contrast: "standard", fonts: "editorial", space: 4, radius: 6, motion: 200 },
  activePattern: "editorial",
  patterns: { editorial: "1.0.0", product: "1.0.0" },
  preferences: { editorial: { controls: { readingWidth: 72 } } },
}

const policy = { authorize: async () => ({ allowed: true }) }
const clock = { now: () => new Date("2026-12-23T12:00:00.000Z") }
const publication = createDesignPublication({
  repository: createInMemoryDesignRepository(),
  policy,
  clock,
  events: { deliver: async () => {} },
  manifest: referenceManifest,
})
const session = await createEditorSession({
  publication, policy, clock, context, actor: "editor", sessionId: "tab-1",
  capabilities, manifest: referenceManifest,
})

// The host adapter exposes the structural server expected by registerDesignTools.
type Handler = (args: unknown, extra: { authInfo?: unknown; sessionId?: string }) => Promise<ToolResult>
const handlers = new Map<string, Handler>()
let registeredSkill: string | undefined
const server: DesignMcpServer = {
  registerTool(name: string, _config: { description: string; inputSchema: JsonSchema; annotations?: ToolAnnotations }, handler: Handler) {
    handlers.set(name, handler)
    return undefined
  },
}

const summary = await registerDesignTools(server, {
  session: async lookup => lookup.kind === "call" || lookup.kind === "list"
    ? { status: "valid", session }
    : { status: "denied" },
  skills: {
    registerSkill: async skill => {
      registeredSkill = skill.name
      assert.equal(skill.content, designSkill.content)
    },
  },
})
assert.equal(summary.tools.length, DESIGN_TOOL_NAMES.length)
assert.equal(designToolDefinitions().length, 18)
assert.equal(registeredSkill, "morpheus-design")
const state = await handlers.get("design_state")!({}, { sessionId: "transport-1" })
assert.equal(state.isError, undefined)
assert.ok(state.structuredContent)
console.log(`design-mcp example: ${summary.tools.length} tools, skill ${registeredSkill}`)
