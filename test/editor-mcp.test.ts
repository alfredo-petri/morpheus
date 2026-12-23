import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { Client } from "@modelcontextprotocol/client"
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills"
import { McpServer, InMemoryTransport, fromJsonSchema } from "@modelcontextprotocol/server"
import { memorySkillFiles, SkillsExtension } from "@modelcontextprotocol/server/ext/skills"
import {
  designSkill,
  designToolDefinitions,
  DESIGN_TOOL_CATALOG,
  DESIGN_TOOL_NAMES,
  DesignToolRegistrationError,
  registerDesignTools,
} from "../src/mcp/index.ts"
import type { DesignMcpServer, SessionLookup, SessionResolution } from "../src/mcp/index.ts"
import { editorMessages, DESIGN_COMMANDS, type DesignToolName, type EditorSession } from "../src/editor/index.ts"
import {
  allowPolicy,
  deferred,
  makeEditor,
  samplePresets,
  seedDraft,
  seedPublished,
  spyRepository,
} from "./editor-helpers.ts"
import { context, capabilities, profiles } from "./fixtures.ts"
import { referenceManifest, resolveDesign } from "../src/core/index.ts"

function sdkAdapter(server: McpServer): DesignMcpServer {
  return {
    registerTool(name, config, handler) {
      server.registerTool(name, {
        ...(config.title === undefined ? {} : { title: config.title }),
        description: config.description,
        inputSchema: fromJsonSchema(config.inputSchema as never),
        ...(config.annotations === undefined ? {} : { annotations: config.annotations }),
      }, async (args, ctx) => {
        const extra = {
          ...(ctx?.sessionId === undefined ? {} : { sessionId: ctx.sessionId }),
          ...(ctx?.http?.authInfo === undefined ? {} : { authInfo: ctx.http.authInfo }),
        }
        return await handler(args, extra) as never
      })
    },
    registerToolDiscoveryFilter(filter) {
      server.server.use("tools/list", async (request, ctx, next) => {
        const result = await next(request, ctx) as { tools?: { name: string }[] }
        if (!result?.tools) return result as never
        const names = result.tools.map(tool => tool.name)
        const visible = await filter({
          ...(ctx?.sessionId === undefined ? {} : { sessionId: ctx.sessionId }),
          ...(ctx?.http?.authInfo === undefined ? {} : { authInfo: ctx.http.authInfo }),
        }, names)
        const keep = new Set(visible)
        return { ...result, tools: result.tools.filter(tool => keep.has(tool.name)) } as never
      })
    },
  }
}

interface McpWorld {
  readonly client: Client
  readonly server: McpServer
  readonly lookups: SessionLookup[]
  setActive(resolution: SessionResolution): void
  setReject(message: string | null): void
  close(): Promise<void>
}

async function startWorld(options: {
  session: EditorSession
  hideDisabled?: boolean
  messages?: typeof editorMessages.en
  foreign?: boolean
  skills?: { registerSkill(skill: { name: string; description: string; content: string }): unknown }
}): Promise<McpWorld> {
  const server = new McpServer({ name: "morpheus-test", version: "1.0.0" })
  const adapter = sdkAdapter(server)
  if (options.foreign) {
    adapter.registerTool("foreign_tool", {
      description: "A foreign tool",
      inputSchema: { type: "object", properties: {}, additionalProperties: false } as never,
    }, async () => ({ content: [{ type: "text", text: "foreign" }] }))
  }
  let active: SessionResolution = { status: "valid", session: options.session }
  let rejectMessage: string | null = null
  const lookups: SessionLookup[] = []
  await registerDesignTools(adapter, {
    session: async lookup => {
      lookups.push(lookup)
      if (rejectMessage !== null) throw new Error(rejectMessage)
      return active
    },
    ...(options.hideDisabled === undefined ? {} : { hideDisabled: options.hideDisabled }),
    ...(options.messages === undefined ? {} : { messages: options.messages }),
    ...(options.skills === undefined ? {} : { skills: options.skills }),
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  serverTransport.sessionId = "transport-session-1"
  await server.connect(serverTransport)
  const client = new Client({ name: "morpheus-client", version: "1.0.0" })
  await client.connect(clientTransport as never)
  return {
    client,
    server,
    lookups,
    setActive: resolution => { active = resolution },
    setReject: message => { rejectMessage = message },
    close: async () => { await client.close(); await server.close() },
  }
}

const textOf = (result: { content?: unknown }): string => {
  const content = result.content as { type: string; text?: string }[] | undefined
  return content?.[0]?.text ?? ""
}

describe("R7/C11: MCP tool definitions and registration", () => {
  it("derives definitions and the catalog from DESIGN_COMMANDS with strict JSON schemas and annotations", () => {
    const definitions = designToolDefinitions()
    expect(definitions).toBe(DESIGN_TOOL_CATALOG)
    expect(definitions.map(definition => definition.name)).toEqual(DESIGN_TOOL_NAMES)
    expect(DESIGN_TOOL_NAMES).toHaveLength(18)
    for (const definition of definitions) {
      const schema = definition.inputSchema as { type?: string; properties?: Record<string, unknown>; additionalProperties?: boolean }
      expect(schema.type).toBe("object")
      expect(schema.additionalProperties).toBe(false)
      expect(schema.properties).toHaveProperty("confirmation")
      expect(schema.properties).toHaveProperty("discard")
    }
    const byName = Object.fromEntries(definitions.map(definition => [definition.name, definition]))
    expect(byName.design_state?.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true })
    expect(byName.design_publish?.annotations).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: false })
    expect(byName.design_apply_preset?.annotations.destructiveHint).toBe(true)
    expect(byName.design_restore?.annotations.destructiveHint).toBe(true)
    expect(byName.design_migrate?.annotations.destructiveHint).toBe(true)
    expect(byName.design_save?.annotations.destructiveHint).toBe(false)
  })

  it("rejects hideDisabled without a discovery filter before registering any handler", async () => {
    const registered: string[] = []
    const server: DesignMcpServer = { registerTool: name => { registered.push(name); return undefined } }
    let error: unknown
    try {
      await registerDesignTools(server, {
        session: async () => ({ status: "denied" }),
        hideDisabled: true,
      })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(DesignToolRegistrationError)
    const failure = error as DesignToolRegistrationError
    expect(failure.name).toBe("DesignToolRegistrationError")
    expect(failure.code).toBe("editor.config-invalid")
    expect(failure.reason).toEqual({ reason: "missing-discovery-filter" })
    expect(registered).toEqual([])
  })

  it("awaits registerSkill, rejects on skill failure and reports the summary", async () => {
    const registered: string[] = []
    const server: DesignMcpServer = { registerTool: name => { registered.push(name); return undefined } }
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let settled = false
    const pending = registerDesignTools(server, {
      session: async () => ({ status: "denied" }),
      skills: { registerSkill: () => gate },
    })
    void pending.then(() => { settled = true })
    await Promise.resolve()
    await Promise.resolve()
    expect(registered).toHaveLength(18)
    expect(settled).toBe(false)
    release()
    const summary = await pending
    expect(summary).toEqual({
      tools: DESIGN_TOOL_NAMES,
      skill: { name: "morpheus-design", registered: true },
      discoveryFilter: "none",
    })
    await expect(registerDesignTools(server, {
      session: async () => ({ status: "denied" }),
      skills: { registerSkill: () => Promise.reject(new Error("skill failure")) },
    })).rejects.toThrow("skill failure")
    const noSkill = await registerDesignTools(server, { session: async () => ({ status: "denied" }) })
    expect(noSkill.skill).toEqual({ name: "morpheus-design", registered: false })
    expect(noSkill.discoveryFilter).toBe("none")
  })
})

describe("C11/C12: real MCP SDK 2.6.0 parity", () => {
  it("registers statically and resolves the session per request through list and call lookups", async () => {
    const { session } = await makeEditor({ repository: await seedDraft() })
    const world = await startWorld({ session, foreign: true })
    try {
      expect(world.lookups).toEqual([])
      const { tools } = await world.client.listTools()
      expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining(["foreign_tool", ...DESIGN_TOOL_NAMES]))
      expect(world.lookups).toEqual([])
      const call = await world.client.callTool({ name: "design_state", arguments: {} })
      expect(call.isError).not.toBe(true)
      expect(textOf(call)).toBe(editorMessages.en["result.ok"])
      expect(call.structuredContent).toMatchObject({
        ok: true, command: "design.state", value: { origin: "draft", config: profiles },
      })
      expect(world.lookups).toEqual([{
        kind: "call",
        toolName: "design_state",
        sessionId: "transport-session-1",
      }])
    } finally {
      await world.close()
    }
  })

  it("extracts the envelope, supports sensitive publish with confirmation, discard and invalid commands", async () => {
    const harness = await makeEditor({
      repository: await seedDraft(),
      tools: { sensitive: { publish: true } },
    })
    const world = await startWorld({ session: harness.session })
    try {
      const extra = await world.client.callTool({ name: "design_state", arguments: { bogus: true } })
      expect(extra.isError).toBe(true)
      expect(textOf(extra)).toMatch(/^Input validation error: Invalid arguments for tool design_state: /)
      expect(extra.structuredContent).toBeUndefined()
      expect(world.lookups).toEqual([])
      expect(harness.session.state().dirty).toBe(false)

      const challenge = await world.client.callTool({ name: "design_publish", arguments: {} })
      expect(challenge.isError).toBe(true)
      expect(challenge.structuredContent).toMatchObject({
        ok: false, command: "design.publish", error: { code: "editor.confirmation-required" },
      })
      const token = (challenge.structuredContent as { error: { confirmation: string } }).error.confirmation
      expect(typeof token).toBe("string")
      expect((await harness.repository.draft(context))?.draftVersion).toBe(1)
      const published = await world.client.callTool({ name: "design_publish", arguments: { confirmation: token } })
      expect(published.isError).not.toBe(true)
      expect(published.structuredContent).toMatchObject({
        ok: true, command: "design.publish", value: { origin: "head", head: 1 },
      })

      const discarded = await world.client.callTool({ name: "design_publish", arguments: { discard: true } })
      expect(discarded.isError).toBe(true)
      expect(discarded.structuredContent).toMatchObject({
        ok: false, command: "design.publish", error: { code: "editor.invalid-command" },
      })

      const mergeConfirmation = await world.client.callTool({
        name: "design_apply_preset",
        arguments: { preset: { id: "n", version: "1.0.0" }, mode: "merge", confirmation: "x" },
      })
      expect(mergeConfirmation.isError).toBe(true)
      expect(mergeConfirmation.structuredContent).toMatchObject({
        ok: false, command: "design.applyPreset", error: { code: "editor.invalid-command" },
      })

      const extraInput = await world.client.callTool({ name: "design_state", arguments: { confirmation: "x", discard: true } })
      expect(extraInput.isError).toBe(true)
      expect(extraInput.structuredContent).toMatchObject({
        ok: false, command: "design.state", error: { code: "editor.invalid-command" },
      })
    } finally {
      await world.close()
    }
  })

  it("runs reload with discard, rejects dirty reload, and localizes results with the session catalog", async () => {
    const harness = await makeEditor({
      repository: await seedDraft(),
      preferences: { host: { locale: "pt-BR" } },
    })
    await harness.session.execute("design.setControl", { control: "readingWidth", value: 70 })
    const world = await startWorld({ session: harness.session })
    try {
      const refused = await world.client.callTool({ name: "design_reload", arguments: {} })
      expect(refused.isError).toBe(true)
      expect(refused.structuredContent).toMatchObject({
        ok: false, command: "design.reload", error: { code: "editor.unsaved-changes" },
      })
      expect(textOf(refused)).toBe(editorMessages["pt-BR"]["error.editor.unsaved-changes"])
      const reloaded = await world.client.callTool({ name: "design_reload", arguments: { discard: true } })
      expect(reloaded.isError).not.toBe(true)
      expect(textOf(reloaded)).toBe(editorMessages["pt-BR"]["result.ok"])
      expect(reloaded.structuredContent).toMatchObject({
        ok: true, command: "design.reload", value: { dirty: false, localRevision: 2 },
      })
      const invalid = await world.client.callTool({ name: "design_set_control", arguments: { control: "missing", value: "x" } })
      expect(invalid.isError).toBe(true)
      expect(textOf(invalid)).toBe(editorMessages["pt-BR"]["error.control.unknown"])
      expect(invalid.structuredContent).toMatchObject({
        ok: false, command: "design.setControl", error: { code: "control.unknown" },
      })
    } finally {
      await world.close()
    }
  })

  it("returns exact localized expired and denied results without session reads", async () => {
    const spy = spyRepository(await seedDraft())
    const policy = allowPolicy()
    const harness = await makeEditor({
      repository: spy.repository,
      policy,
      tools: { enabled: ["design_options"] },
      preferences: { host: { locale: "pt-BR" } },
    })
    spy.calls.length = 0
    policy.calls.length = 0
    const world = await startWorld({
      session: harness.session,
      messages: editorMessages["pt-BR"],
      hideDisabled: true,
      foreign: true,
    })
    try {
      const visible = await world.client.listTools()
      expect(visible.tools.map(tool => tool.name)).toEqual(["foreign_tool", "design_options"])
      expect(world.lookups.at(-1)).toEqual({ kind: "list", sessionId: "transport-session-1" })
      const disabled = await world.client.callTool({ name: "design_state", arguments: {} })
      expect(disabled.isError).toBe(true)
      expect(disabled.structuredContent).toMatchObject({
        ok: false, command: "design.state", error: { code: "editor.action-disabled" },
      })
      expect(spy.calls).toEqual([])
      expect(policy.calls).toEqual([])

      world.setActive({ status: "expired" })
      const expired = await world.client.callTool({ name: "design_state", arguments: {} })
      expect(expired.isError).toBe(true)
      expect(textOf(expired)).toBe(editorMessages["pt-BR"]["error.editor.session-expired"])
      expect(expired.structuredContent).toEqual({
        ok: false,
        command: "design.state",
        error: { code: "editor.session-expired", reason: { writeDelivered: false } },
      })
      expect(spy.calls).toEqual([])
      expect(policy.calls).toEqual([])
      const expiredList = await world.client.listTools()
      expect(expiredList.tools.map(tool => tool.name)).toEqual(["foreign_tool"])
      expect(spy.calls).toEqual([])
      expect(policy.calls).toEqual([])

      world.setActive({ status: "denied" })
      const denied = await world.client.callTool({ name: "design_state", arguments: {} })
      expect(denied.isError).toBe(true)
      expect(textOf(denied)).toBe(editorMessages["pt-BR"]["error.publication.unauthorized"])
      expect(denied.structuredContent).toEqual({
        ok: false,
        command: "design.state",
        error: { code: "publication.unauthorized", reason: { action: "draft.read" } },
      })
      expect(spy.calls).toEqual([])
      expect(policy.calls).toEqual([])
      const deniedList = await world.client.listTools()
      expect(deniedList.tools.map(tool => tool.name)).toEqual(["foreign_tool"])
      expect(spy.calls).toEqual([])
      expect(policy.calls).toEqual([])
    } finally {
      await world.close()
    }
  })

  it("maps session lookup rejections to localized infrastructure failures in call and stays restrictive in list", async () => {
    const spy = spyRepository(await seedDraft())
    const policy = allowPolicy()
    const harness = await makeEditor({
      repository: spy.repository,
      policy,
      tools: { enabled: ["design_options"] },
      preferences: { host: { locale: "pt-BR" } },
    })
    spy.calls.length = 0
    policy.calls.length = 0
    const world = await startWorld({
      session: harness.session,
      messages: editorMessages["pt-BR"],
      hideDisabled: true,
      foreign: true,
    })
    try {
      const sentinel = "lookup-secret-sentinel-9f2a"
      world.setReject(sentinel)
      const call = await world.client.callTool({ name: "design_state", arguments: {} })
      expect(call.isError).toBe(true)
      expect(textOf(call)).toBe(editorMessages["pt-BR"]["error.editor.infrastructure-failed"])
      expect(JSON.stringify(call)).not.toContain(sentinel)
      expect(call.structuredContent).toEqual({
        ok: false,
        command: "design.state",
        error: { code: "editor.infrastructure-failed", reason: { source: "policy", phase: "authorize" } },
      })
      expect(spy.calls).toEqual([])
      expect(policy.calls).toEqual([])
      const listed = await world.client.listTools()
      expect(listed.tools.map(tool => tool.name)).toEqual(["foreign_tool"])
      expect(JSON.stringify(listed)).not.toContain(sentinel)
      expect(spy.calls).toEqual([])
      expect(policy.calls).toEqual([])
    } finally {
      await world.close()
    }
  })

  it("keeps hideDisabled false listing every canonical tool for two sessions with different configurations", async () => {
    const first = await makeEditor({ repository: await seedDraft(), tools: { enabled: ["design_options", "design_publish"], sensitive: { publish: true } } })
    const spy = spyRepository(await seedDraft())
    const policy = allowPolicy()
    const second = await makeEditor({ repository: spy.repository, policy, tools: { enabled: ["design_state"] } })
    spy.calls.length = 0
    policy.calls.length = 0
    const world = await startWorld({ session: first.session })
    try {
      const all = await world.client.listTools()
      expect(all.tools.map(tool => tool.name).sort()).toEqual([...DESIGN_TOOL_NAMES].sort())
      expect(world.lookups).toEqual([])
      world.setActive({ status: "valid", session: second.session })
      const secondResult = await world.client.callTool({ name: "design_publish", arguments: {} })
      expect(secondResult.isError).toBe(true)
      expect(secondResult.structuredContent).toMatchObject({
        ok: false, command: "design.publish", error: { code: "editor.action-disabled" },
      })
      expect(spy.calls).toEqual([])
      expect(policy.calls).toEqual([])
      const state = await world.client.callTool({ name: "design_state", arguments: {} })
      expect(state.isError).not.toBe(true)
      expect(spy.calls).toEqual([])
    } finally {
      await world.close()
    }
  })

  it("executes all 18 canonical commands through the real SDK 2.6.0 server", async () => {
    const inputs: Record<string, Record<string, unknown>> = {
      design_options: {},
      design_state: {},
      design_compare: { from: 1, to: "head" },
      design_revisions: { limit: 5 },
      design_revision: { number: 1 },
      design_set_identity: {},
      design_set_pattern: { pattern: "editorial", version: "1.0.0" },
      design_set_control: { control: "readingWidth", value: 70 },
      design_set_section: { section: "notes", variant: "list" },
      design_reset: {},
      design_undo: {},
      design_redo: {},
      design_reload: { discard: true },
      design_save: {},
      design_apply_preset: { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "merge", discard: true },
      design_publish: {},
      design_restore: { revision: 1 },
      design_migrate: {},
    }
    const { session } = await makeEditor({ repository: await seedDraft() })
    const world = await startWorld({ session, hideDisabled: false })
    try {
      for (const [index, definition] of DESIGN_COMMANDS.entries()) {
        const toolName = DESIGN_TOOL_NAMES[index]!
        const args = { ...inputs[toolName]! }
        const harness = await makeEditor({
          repository: await seedDraft(),
          presets: samplePresets,
          tools: { enabled: DESIGN_TOOL_NAMES, sensitive: { publish: true, presetReplace: true, restoreReplace: true, migrationLosses: true } },
        })
        if (toolName === "design_set_identity") {
          const config = harness.session.state().config
          if (!config) throw new Error("expected config")
          args.identity = { ...config.identity }
        }
        world.setActive({ status: "valid", session: harness.session })
        const result = await world.client.callTool({ name: toolName, arguments: args })
        const structured = result.structuredContent as { command?: string } | undefined
        expect(structured, `${toolName} ${JSON.stringify(result)}`).toBeTruthy()
        expect(structured!.command, toolName).toBe(definition.name)
        expect(textOf(result).length, toolName).toBeGreaterThan(0)
      }
    } finally {
      await world.close()
    }
  })

  it("shares the FIFO queue between editor and MCP on the same session", async () => {
    const base = await seedDraft()
    const gate = deferred<void>()
    let saveStarted = false
    const repo = {
      ...base,
      saveDraft: async (...args: Parameters<typeof base.saveDraft>) => {
        saveStarted = true
        await gate.promise
        return base.saveDraft(...args)
      },
    }
    const { session } = await makeEditor({ repository: repo })
    const world = await startWorld({ session })
    try {
      const editorSave = session.execute("design.save", {})
      while (!saveStarted) await Promise.resolve()
      let mcpDone = false
      const mcpCall = world.client.callTool({ name: "design_set_control", arguments: { control: "readingWidth", value: 70 } })
        .then(result => { mcpDone = true; return result })
      await Promise.resolve()
      await Promise.resolve()
      await new Promise(resolve => setTimeout(resolve, 10))
      expect(mcpDone).toBe(false)
      gate.resolve()
      const saved = await editorSave
      const mcpResult = await mcpCall
      expect(saved.ok).toBe(true)
      expect(mcpResult.isError).not.toBe(true)
      expect(mcpResult.structuredContent).toMatchObject({
        ok: true, command: "design.setControl",
        value: { draft: { draftVersion: 2, open: true }, localRevision: 1, dirty: true },
      })
      expect(session.state()).toMatchObject({
        draft: { draftVersion: 2, open: true }, localRevision: 1, dirty: true,
      })
      expect(session.state().config?.preferences.editorial?.controls?.readingWidth).toBe(70)
      expect((await base.draft((await import("./fixtures.ts")).context))?.draftVersion).toBe(2)
    } finally {
      await world.close()
    }
  })
})

describe("C12: skill source, generated module and real Skills extension", () => {
  const root = join(import.meta.dirname, "..")
  it("keeps designSkill content identical to SKILL.md and the copied dist asset", () => {
    const source = readFileSync(join(root, "src/mcp/skills/morpheus-design/SKILL.md"), "utf8")
    expect(designSkill.name).toBe("morpheus-design")
    expect(designSkill.content).toBe(source)
    expect(source.startsWith("---\nname: morpheus-design\n")).toBe(true)
    expect(readFileSync(join(root, "dist/skills/morpheus-design/SKILL.md"), "utf8")).toBe(source)
  })

  it("registers the skill through the real SkillsExtension and SkillCatalog.reload without sleeps", async () => {
    const record: Record<string, string> = {}
    const catalog = await SkillsExtension.load(memorySkillFiles(record), { strict: true })
    const server = new McpServer({ name: "morpheus-skill", version: "1.0.0" }, { extensions: [catalog] })
    const adapter = sdkAdapter(server)
    let reloadChanges: unknown
    const summary = await registerDesignTools(adapter, {
      session: async () => ({ status: "denied" }),
      skills: {
        registerSkill: async skill => {
          record[`${skill.name}/SKILL.md`] = skill.content
          reloadChanges = await catalog.reload()
          return reloadChanges
        },
      },
    })
    expect(summary.skill).toEqual({ name: "morpheus-design", registered: true })
    expect(reloadChanges).toMatchObject({ listChanged: true, added: ["skill://morpheus-design/SKILL.md"] })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    const client = new Client({ name: "skill-client", version: "1.0.0" })
    const skills = new SkillsClient(client)
    await client.connect(clientTransport as never)
    try {
      const listed = await skills.list()
      expect(listed.skills).toHaveLength(1)
      const read = await skills.read(listed.skills[0])
      expect(read.verified).toBe(true)
      expect(read.text).toBe(designSkill.content)
    } finally {
      await client.close()
      await server.close()
    }
  })
})
