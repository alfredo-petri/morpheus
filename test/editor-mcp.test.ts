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
import { context, capabilities, identity, profiles } from "./fixtures.ts"
import { referenceManifest } from "../src/core/index.ts"
import type { DesignConfig, DesignManifest, MigrationRegistry } from "../src/core/index.ts"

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

/** The second block repeats the structured result for clients that only read `content`. */
const jsonOf = (result: { content?: unknown }): unknown => {
  const content = result.content as { type: string; text: string }[]
  expect(content).toHaveLength(2)
  expect(content[1]!.type).toBe("text")
  return JSON.parse(content[1]!.text)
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
      expect(jsonOf(expired)).toEqual(expired.structuredContent)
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
      expect(jsonOf(denied)).toEqual(denied.structuredContent)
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

  it("hideDisabled keeps tools with at least one enabled variant and hides fully disabled tools", async () => {
    const { session } = await makeEditor({
      repository: await seedDraft(),
      tools: {
        enabled: ["design_options", "design_publish", "design_apply_preset", "design_migrate", "design_restore"],
        sensitive: { publish: false, presetReplace: false, restoreReplace: true, migrationLosses: false },
      },
    })
    const world = await startWorld({ session, hideDisabled: true, foreign: true })
    try {
      const listed = await world.client.listTools()
      expect(listed.tools.map(tool => tool.name).sort()).toEqual([
        "design_apply_preset", "design_migrate", "design_options", "design_restore", "foreign_tool",
      ])
      const hidden = await world.client.callTool({ name: "design_publish", arguments: {} })
      expect(hidden.isError).toBe(true)
      expect(hidden.structuredContent).toMatchObject({ ok: false, command: "design.publish", error: { code: "editor.action-disabled" } })
      const disabledVariant = await world.client.callTool({
        name: "design_apply_preset",
        arguments: { preset: { id: "any", version: "1.0.0" }, mode: "replace" },
      })
      expect(disabledVariant.isError).toBe(true)
      expect(disabledVariant.structuredContent).toMatchObject({ ok: false, command: "design.applyPreset", error: { code: "editor.action-disabled" } })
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

  it("executes all 18 canonical commands through the real SDK 2.6.0 server with the expected result of each", async () => {
    const width = (readingWidth: number): DesignConfig => ({ ...profiles, preferences: { ...profiles.preferences, editorial: { controls: { readingWidth } } } })
    /** Revision 1 holds 72 and revision 2 holds 64; `draft` leaves 66 in an open draft (version 5). */
    async function seed(start: "head" | "draft") {
      const { repository, service } = await seedPublished()
      const request = { context, actor: "ana" }
      expect((await service.saveDraft({ ...request, config: width(64), expectedDraftVersion: 2 })).ok).toBe(true)
      expect((await service.publish({ ...request, capabilities, expectedHead: 1, expectedDraftVersion: 3 })).ok).toBe(true)
      if (start === "draft") expect((await service.saveDraft({ ...request, config: width(66), expectedDraftVersion: 4 })).ok).toBe(true)
      return repository
    }
    const edited = (config: DesignConfig, extra: Record<string, unknown> = {}) => ({ origin: "draft", config, dirty: true, localRevision: 1, canUndo: true, ...extra })
    const stored = (config: DesignConfig, draftVersion: number, extra: Record<string, unknown> = {}) =>
      ({ origin: "draft", head: 2, draft: { draftVersion, open: true }, config, baseline: config, dirty: false, ...extra })
    const change = (before: number, after: number) => ({ path: ["preferences", "editorial", "controls", "readingWidth"], kind: "changed", before, after, effective: true })
    interface Case {
      readonly args: Record<string, unknown>
      readonly start?: "head"
      /** Local edits made before the call. */
      readonly edits?: readonly (readonly [string, unknown])[]
      readonly value: unknown
      readonly challenge?: unknown
    }
    const edit = ["design.setControl", { control: "readingWidth", value: 70 }] as const
    const radius = { ...identity, radius: 8 }
    const cases: Record<DesignToolName, Case> = {
      design_options: { args: {}, value: { controls: { readingWidth: { kind: "range", effective: 66, stored: 66, unit: "ch" } }, sections: { notes: { effective: "list" } } } },
      design_state: { args: {}, value: { ...stored(width(66), 5), published: { revision: 2, config: width(64) }, localRevision: 0 } },
      design_compare: { args: { from: 1, to: 2 }, value: [change(72, 64)] },
      design_revisions: { args: { limit: 5 }, value: [{ number: 2, previous: 1 }, { number: 1, previous: null }] },
      design_revision: { args: { number: 1 }, value: { number: 1, config: profiles, actor: "ana" } },
      design_set_identity: { args: { identity: radius }, value: edited({ ...width(66), identity: radius }) },
      design_set_pattern: { args: { pattern: "product", version: "1.0.0" }, value: edited({ ...width(66), activePattern: "product" }) },
      design_set_control: { args: { control: "readingWidth", value: 70 }, value: edited(width(70)) },
      design_set_section: { args: { section: "notes", variant: "list" }, value: edited({ ...width(66), preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 66 }, sections: { notes: { variant: "list" } } } } }) },
      design_reset: { args: {}, edits: [edit], value: { config: width(66), dirty: false, localRevision: 2, canUndo: true } },
      design_undo: { args: {}, edits: [edit], value: { config: width(66), dirty: false, localRevision: 2, canUndo: false, canRedo: true } },
      design_redo: { args: {}, edits: [edit, ["design.undo", {}]], value: { config: width(70), dirty: true, localRevision: 3, canRedo: false } },
      design_reload: { args: { discard: true }, edits: [edit], value: stored(width(66), 5, { localRevision: 2, canUndo: false }) },
      design_save: { args: {}, edits: [edit], value: stored(width(70), 6, { localRevision: 1, canUndo: true }) },
      design_apply_preset: {
        args: { preset: { id: "editorial-focus", version: "1.0.0" }, mode: "replace" },
        challenge: { command: "design.applyPreset", draftVersion: 5, head: 2 },
        value: stored({ ...profiles, preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 72, motion: "none" } } } }, 6),
      },
      design_publish: {
        args: {},
        challenge: { command: "design.publish", draftVersion: 5, head: 2, changes: [change(64, 66)] },
        value: { origin: "head", head: 3, draft: { draftVersion: 6, open: false }, published: { revision: 3, config: width(66) }, config: width(66), dirty: false },
      },
      design_restore: { args: { revision: 1 }, start: "head", value: stored(profiles, 5, { localRevision: 1 }) },
      design_migrate: { args: {}, value: { ...stored(width(66), 5), localRevision: 0 } },
    }
    const { session } = await makeEditor({ repository: await seed("draft") })
    const world = await startWorld({ session })
    try {
      for (const [index, definition] of DESIGN_COMMANDS.entries()) {
        const toolName = DESIGN_TOOL_NAMES[index]!
        const { args, start = "draft", edits = [], value, challenge } = cases[toolName]
        const repository = await seed(start)
        const harness = await makeEditor({
          repository, presets: samplePresets,
          tools: { sensitive: { publish: true, presetReplace: true, restoreReplace: true, migrationLosses: true } },
        })
        for (const [command, input] of edits) expect((await harness.session.execute(command, input)).ok, toolName).toBe(true)
        world.setActive({ status: "valid", session: harness.session })
        let result = await world.client.callTool({ name: toolName, arguments: args })
        if (challenge) {
          expect(result.isError, toolName).toBe(true)
          expect(textOf(result), toolName).toBe(editorMessages.en["error.editor.confirmation-required"])
          expect(result.structuredContent, toolName).toMatchObject({ ok: false, command: definition.name, error: { code: "editor.confirmation-required", summary: challenge } })
          expect(jsonOf(result), toolName).toEqual(result.structuredContent)
          const { confirmation } = (jsonOf(result) as { error: { confirmation: string } }).error
          result = await world.client.callTool({ name: toolName, arguments: { ...args, confirmation } })
        }
        expect(result.isError, `${toolName} ${JSON.stringify(result.structuredContent)}`).not.toBe(true)
        expect(textOf(result), toolName).toBe(editorMessages.en["result.ok"])
        expect(jsonOf(result), toolName).toEqual(result.structuredContent)
        expect(result.structuredContent, toolName).toMatchObject({ ok: true, command: definition.name, value })
        if (definition.risk === "edit") expect((result.structuredContent as { value: unknown }).value, toolName).toEqual(harness.session.state())
        const persisted = (value as { draft?: { draftVersion: number } }).draft?.draftVersion
        if (persisted !== undefined) expect((await repository.draft(context))?.draftVersion, toolName).toBe(persisted)
      }
    } finally {
      await world.close()
    }
  })

  it("runs design_restore with replace and a lossy design_migrate through the real SDK", async () => {
    const width = (readingWidth: number): DesignConfig => ({ ...profiles, preferences: { ...profiles.preferences, editorial: { controls: { readingWidth } } } })
    const manifest: DesignManifest = { patterns: referenceManifest.patterns.map(pattern => pattern.id === "editorial" ? { ...pattern, version: "1.1.0" } : pattern) }
    const migrations: MigrationRegistry = { patterns: [{ pattern: "editorial", from: "1.0.0", to: "1.1.0", steps: [{ op: "dropControl", control: "readingWidth" }] }] }
    const cases = [
      {
        tool: "design_restore", args: { revision: 1, replace: true }, options: { tools: { sensitive: { restoreReplace: true } } },
        summary: { command: "design.restore", draftVersion: 3, head: 1, changes: [{ before: 66, after: 72 }] }, config: profiles, origin: "restore",
      },
      {
        tool: "design_migrate", args: {}, options: { manifest, migrations, tools: { sensitive: { migrationLosses: true } } },
        summary: { command: "design.migrate", draftVersion: 3, head: 1, losses: [{ pattern: "editorial", kind: "control", id: "readingWidth", value: 66 }] },
        config: { ...profiles, patterns: { ...profiles.patterns, editorial: "1.1.0" }, preferences: { ...profiles.preferences, editorial: { controls: {} } } }, origin: "migration",
      },
    ]
    const world = await startWorld({ session: (await makeEditor({ repository: await seedDraft() })).session })
    try {
      for (const { tool, args, options, summary, config, origin } of cases) {
        const { repository, service } = await seedPublished()
        expect((await service.saveDraft({ context, actor: "ana", config: width(66), expectedDraftVersion: 2 })).ok).toBe(true)
        world.setActive({ status: "valid", session: (await makeEditor({ repository, ...options })).session })
        const challenge = await world.client.callTool({ name: tool, arguments: args })
        expect(jsonOf(challenge), tool).toEqual(challenge.structuredContent)
        expect(challenge.structuredContent, tool).toMatchObject({ ok: false, error: { code: "editor.confirmation-required", summary } })
        expect((await repository.draft(context))?.draftVersion, tool).toBe(3)
        const { confirmation } = (jsonOf(challenge) as { error: { confirmation: string } }).error
        const done = await world.client.callTool({ name: tool, arguments: { ...args, confirmation } })
        expect(done.structuredContent, tool).toMatchObject({ ok: true, value: { origin: "draft", dirty: false, config, draft: { draftVersion: 4, open: true } } })
        expect(await repository.draft(context), tool).toMatchObject({ config, origin, draftVersion: 4 })
        const reused = await world.client.callTool({ name: tool, arguments: { ...args, confirmation } })
        expect(reused.isError, tool).toBe(true)
      }
    } finally {
      await world.close()
    }
  })

  it("tells a failing lookup from a session that fails while it executes, without echoing the message", async () => {
    const { session } = await makeEditor({ repository: await seedDraft() })
    const world = await startWorld({ session, hideDisabled: true, foreign: true })
    const failing = () => { throw new Error("proxy-secret") }
    try {
      world.setActive({ status: "valid", session: { ...session, execute: async () => failing(), toolCatalog: failing } })
      for (const [name, args, command, phase] of [["design_state", {}, "design.state", "read"], ["design_save", {}, "design.save", "write"]] as const) {
        const failed = await world.client.callTool({ name, arguments: args })
        expect(failed.structuredContent).toEqual({ ok: false, command, error: { code: "editor.infrastructure-failed", reason: { source: "publication", phase } } })
        expect(JSON.stringify(failed)).not.toContain("proxy-secret")
      }
      expect((await world.client.listTools()).tools.map(tool => tool.name)).toEqual(["foreign_tool"])
      // A command that ran is reported even when the language of the session cannot be read.
      world.setActive({ status: "valid", session: { ...session, preferences: failing } })
      const answered = await world.client.callTool({ name: "design_state", arguments: {} })
      expect(answered.structuredContent).toMatchObject({ ok: true, command: "design.state" })
      expect(textOf(answered)).toBe(editorMessages.en["result.ok"])
      world.setActive(undefined as never)
      expect((await world.client.callTool({ name: "design_state", arguments: {} })).structuredContent).toEqual({ ok: false, command: "design.state", error: { code: "publication.unauthorized", reason: { action: "draft.read" } } })
      expect((await world.client.listTools()).tools.map(tool => tool.name)).toEqual(["foreign_tool"])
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
  it("documents confirmation approval, unexpected-result sessions, state before reload and opaque actor in the skill", () => {
    const source = readFileSync(join(root, "src/mcp/skills/morpheus-design/SKILL.md"), "utf8")
    expect(source).toMatch(/replace preset[^\n]*replace restore[^\n]*lossy migration[^\n]*publish[^\n]*show[^\n]*summary[^\n]*approval/i)
    expect(source).toMatch(/confirmation summary and approval rule/i)
    expect(source).toMatch(/unexpected-result[^\n]*new session/i)
    expect(source).toMatch(/design_state[^\n]*before[^\n]*design_reload/i)
    expect(source).toMatch(/actor[^\n]*opaque identifier[^\n]*never[^\n]*(name|e-mail)/i)
    expect(readFileSync(join(root, "docs/design-mcp.md"), "utf8")).toMatch(/actor[^\n]*opaque identifier[^\n]*(name|e-mail)/i)
  })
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
