# Design MCP tools and skill

Available since v0.8.0. `@alfredo-petri/morpheus/mcp` exposes the canonical design commands to MCP clients and embeds the `morpheus-design` skill. The same `DESIGN_COMMANDS` and `EditorSession` rules used by the editor guide run here: every tool accepts the strict command input plus optional `confirmation` and `discard` envelope fields, and every result reuses `CommandResult` in `structuredContent`. The documentation server in [mcp.md](mcp.md) remains separate and read-only.

## Imports

| Entry point | Exports |
| --- | --- |
| `@alfredo-petri/morpheus/mcp` | `registerDesignTools`, `designToolDefinitions`, `DESIGN_TOOL_NAMES`, `DESIGN_TOOL_CATALOG`, `designSkill`, `DesignToolRegistrationError`; types `JsonSchema`, `ToolAnnotations`, `ToolResult`, `DesignSkill`, `DesignSkillRegistry`, `DesignToolSummary`, `DesignMcpServer`, `SessionLookup`, `SessionResolution`, `ToolDiscoveryFilter` |
| `@alfredo-petri/morpheus/editor` | Session, commands, preferences and command results consumed by the tools; see [editor.md](editor.md) |

`./mcp` imports only relative modules and `zod`; it never imports an MCP server SDK at runtime and never reads files once built. The skill is embedded from generated source.

## Example

Register the tools against a structural server and invoke one tool.

```ts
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
```

## Tool list

`designToolDefinitions()` returns the static definitions for hosts using any MCP SDK. Each definition has `name`, `description`, a strict exportable JSON Schema (`additionalProperties: false`, optional `confirmation` and `discard` on every tool) and annotations: `readOnlyHint` and `idempotentHint` follow `risk`, while `destructiveHint` is conservatively true for every command that has a sensitive variant (`design_apply_preset`, `design_restore`, `design_migrate`, `design_publish`) even on non-sensitive calls, and false otherwise. `DESIGN_TOOL_CATALOG` is the same frozen list and `designToolDefinitions()` returns it.

| Tool | Command | Variants |
| --- | --- | --- |
| `design_options` | `design.options` | standard |
| `design_state` | `design.state` | standard |
| `design_compare` | `design.compare` | standard |
| `design_revisions` | `design.revisions` | standard |
| `design_revision` | `design.revision` | standard |
| `design_set_identity` | `design.setIdentity` | standard |
| `design_set_pattern` | `design.setPattern` | standard |
| `design_set_control` | `design.setControl` | standard |
| `design_set_section` | `design.setSection` | standard |
| `design_reset` | `design.reset` | standard |
| `design_undo` | `design.undo` | standard |
| `design_redo` | `design.redo` | standard |
| `design_reload` | `design.reload` | standard |
| `design_save` | `design.save` | standard |
| `design_apply_preset` | `design.applyPreset` | merge, replace |
| `design_publish` | `design.publish` | publish |
| `design_restore` | `design.restore` | keep, replace |
| `design_migrate` | `design.migrate` | lossless, withLosses |

`registerDesignTools(server, options)` is asynchronous and returns `Promise<DesignToolSummary>`. It registers handlers statically for all 18 canonical tools before resolving (no session or storage access during registration), awaits `options.skills.registerSkill(designSkill)` when a skill registry is given (rejecting if it fails), and reports `{ tools, skill: { name: "morpheus-design", registered }, discoveryFilter: "none" | "middleware" }`. Each handler resolves the authenticated request session through `options.session(lookup)` with `lookup.kind: "call"` and `lookup.toolName`, strips `confirmation`/`discard` from the validated arguments into the envelope, calls `session.execute(command, input, envelope)` and maps the result: `content` has two text blocks, the first with the localized text from the session's resolved catalog (`session.preferences().messages`), the second with the JSON of `structuredContent` and nothing else, challenges and summaries included, for clients that only read `content`; `structuredContent` remains the exact `CommandResult` discriminated by canonical `command`, and failures set `isError: true`. Unknown fields in a tool call are rejected before the handler by the real SDK as a tool result `isError: true` with `Input validation error: Invalid arguments for tool <name>: ...`, without `structuredContent` and without session lookup or effect. Unknown tool names receive the SDK's own unknown-tool response, not `editor.invalid-command`; only `EditorSession.execute(string)` returns the typed unknown-command result.

## Session resolution and languages

`options.session(lookup)` receives `{ kind: "list", authInfo?, sessionId? }` for discovery without `toolName` and `{ kind: "call", toolName, authInfo?, sessionId? }` for calls. It returns `{ status: "valid", session }`, `{ status: "expired" }` only for the caller's own expired session, or `{ status: "denied" }` for missing/unknown/foreign sessions, which never reveals another session's existence. A rejected lookup promise is a host infrastructure failure, not an access denial: in `call` the result is typed and localized `editor.infrastructure-failed` with `reason: { source: "policy", phase: "authorize" }` and never echoes the original exception message; in `list` discovery stays restrictive (only foreign tools are returned), without reading the session, policy or repository. The package's sessions never reject `execute`. If a session of your own, such as a proxy, does, the result is `editor.infrastructure-failed` with `source: "publication"` and `phase: "read"` for a read command or `"write"` for an edit command, whose outcome is unknown until `design_reload`; its message is not echoed either. TTL, isolation and affinity/shared state by `{ organization, surface, actor, sessionId }` belong to the host. `actor` is an opaque identifier supplied by the host, never a person's name or e-mail address, and reaches the model in revision results (`design_revision`, `design_revisions`, publication snapshots).

An invalid session never reads policy or storage. For `call`:

- `expired` returns `{ isError: true, content: [{ type: "text", text: <localized editor.session-expired> }, { type: "text", text: <JSON of structuredContent> }], structuredContent: { ok: false, command: <canonical>, error: { code: "editor.session-expired", reason: { writeDelivered: false } } } }`.
- `denied` returns the same envelope with `publication.unauthorized` and `reason: { action: <first declared action of the command> }`, identical for unknown, unlinked or foreign callers and without revealing existence.
- Without a session there are no preferences to read: both use `options.messages` (a complete catalog fixed by the host at registration) or `editorMessages.en`; the language is identical for both cases and every caller. With a valid session, results use the same catalog resolved in `session.preferences()`, including host additional catalogs and `locale-fallback`, so editor UI and MCP share one language source.

## Host SDK adapter

`DesignMcpServer` is a minimal structural interface: `registerTool(name, config, handler)` and an optional `registerToolDiscoveryFilter(filter)`. The handler extra is `{ authInfo?, sessionId? }`. For `@modelcontextprotocol/server@2.6.0` the host adapter wraps `McpServer`:

```ts
import { McpServer, fromJsonSchema } from "@modelcontextprotocol/server"
import { registerDesignTools, type DesignMcpServer } from "@alfredo-petri/morpheus/mcp"

function addDesignTools(mcp: McpServer): DesignMcpServer {
  return {
    registerTool(name, config, handler) {
      mcp.registerTool(name, {
        title: config.title,
        description: config.description,
        inputSchema: fromJsonSchema(config.inputSchema as never),
        annotations: config.annotations,
      }, async (args, ctx) => handler(args, {
        ...(ctx.http?.authInfo === undefined ? {} : { authInfo: ctx.http.authInfo }),
        ...(ctx.sessionId === undefined ? {} : { sessionId: ctx.sessionId }),
      }) as never)
    },
    registerToolDiscoveryFilter(filter) {
      // Experimental middleware over tools/list; there is no native discovery-filter API.
      mcp.server.use("tools/list", async (request, ctx, next) => {
        const result = await next(request, ctx) as { tools?: { name: string }[] }
        if (!result?.tools) return result as never
        const visible = await filter({
          ...(ctx.http?.authInfo === undefined ? {} : { authInfo: ctx.http.authInfo }),
          ...(ctx.sessionId === undefined ? {} : { sessionId: ctx.sessionId }),
        }, result.tools.map(tool => tool.name))
        const keep = new Set(visible)
        return { ...result, tools: result.tools.filter(tool => keep.has(tool.name)) } as never
      })
    },
  }
}
```

Dependency versions: the package is validated against `@modelcontextprotocol/server` and `@modelcontextprotocol/client` exact versions `2.6.0` and `2.5.0`. The full 18-command catalogue parity suite runs with the pinned SDK 2.6.0; the exact 2.5.0 rehearsal covers registration, discovery filtering, calls, validation errors, confirmation, lookup failures and Skills, not the full 18-command catalogue. The adapter reads `ctx.http?.authInfo` and `ctx.sessionId` for the session callback and converts each tool `inputSchema` with `fromJsonSchema` (or the version's equivalent JSON-Schema mapper). Passing `hideDisabled: true` requires the host adapter's explicit `registerToolDiscoveryFilter`; its callback runs `server.server.use("tools/list", ...)` (or the equivalent `ServerExtensionContext.use` in a host extension) as experimental middleware. If `hideDisabled: true` and the structural server has no `registerToolDiscoveryFilter`, `registerDesignTools` rejects with `DesignToolRegistrationError` (`name: "DesignToolRegistrationError"`, `code: "editor.config-invalid"`, `reason: { reason: "missing-discovery-filter" }`) before registering any handler. The same middleware contract works with 2.5.0; the Skills wiring differs as described below.

## Discovery, disabled tools and the per-variant catalog

`tools.enabled` and `tools.sensitive` are configured only once in `createEditorSession({ tools })`, never in `registerDesignTools`. `EditorSession.toolCatalog()` is synchronous, never reads storage and returns a frozen per-variant catalog (with `catalog.has(name)` to check canonical tool membership); each variant reports `sensitive`, `configured` (configured by host tools), `dependsOnPlan` (`true` only for `withLosses`) and static `available`. Default `tools.enabled` includes all commands and default `tools.sensitive` values are all false, so sensitive variants are disabled by default. The `withLosses` variant always has `available: false` and `dependsOnPlan: true` (its real availability depends on the migration plan calculated on the call; configured reflects `tools.sensitive.migrationLosses`).

- `hideDisabled: false` (default): `tools/list` lists all canonical tools plus foreign tools; no session lookup occurs for discovery. Calls validate the effective variant before any port access: variants determinable from input (`merge`/`replace`, `keep`/`replace`, `publish`, `standard`) return `editor.action-disabled` when unavailable without consulting policy or storage; `design_migrate` authorizes all declared actions, reads and computes the real plan on the server, and if `withLosses` is disabled returns `editor.action-disabled` without writing, issuing a token or effect (reads already authorized may have occurred); `withLosses` enabled follows the normal sensitive confirmation flow tied to the real plan, never a client loss claim.
- `hideDisabled: true`: the middleware calls the callback registered through `registerToolDiscoveryFilter`; the callback resolves `{ kind: "list" }` with the same session lookup and synchronous `toolCatalog()` used by calls (one shared function, no duplicated logic or storage), hides only tools where every variant is unavailable (`variants.every(v => !v.available)`; for example `design_apply_preset` stays listed while `merge` is available, and `design_migrate` stays listed with `lossless`), preserves foreign tool names in the same server, and keeps handlers registered: calling a hidden tool still validates the effective variant and returns `editor.action-disabled` without port access. For `expired`, `denied` or rejected lookup, discovery returns only foreign `toolNames` with no error, throw or storage read, and `tools/list` succeeds with the foreign tools. Registering more than one design server on the same `McpServer` connection is not supported; use distinct servers from the same factory or sequential sessions.

## Skill and single source

`designSkill` is exported from `./mcp` as `{ name: "morpheus-design", description, content }` and is embedded in `dist/skills/morpheus-design/SKILL.md` with valid YAML frontmatter. The file `src/mcp/skills/morpheus-design/SKILL.md` is the single source: `tools/build/generate-skill.ts` runs before `tsc` during `pnpm build`, validates the frontmatter and generates `src/mcp/skill.generated.ts` (versioned, never edited by hand) containing `designSkill.content` byte-for-byte; it also copies the same file to `dist/skills/morpheus-design/SKILL.md`. `pnpm release:check` regenerates in memory and fails if either the generated module or copied asset differs from `SKILL.md`. Without `options.skills`, `designSkill` is still exported and shipped but not registered on the server; with it, `registerDesignTools` awaits `options.skills.registerSkill(designSkill)` and rejects the Promise if registration fails. The host adapter connects `DesignSkillRegistry` to the SDK Skills extension: in 2.6.0 create `const skills = await SkillsExtension.load(memorySkillFiles(files), { strict: true })` and `new McpServer(info, { extensions: [skills] })`; in 2.5.0 load the catalog the same way and call its instance method `skills.attach(server)`, passing the `McpServer` instance (the rehearsal creates the server without `extensions` and attaches the loaded catalog to it). A structural adapter can write the file into the catalog storage and await `SkillCatalog.reload()`; `listChanged` from reload is reflected as `resources/list_changed` where the SDK notifies connected servers. The MCP server requires no sleeps: after `registerDesignTools` resolves and the client connects, `skills/list` and reading the skill return the embedded content. The documentation reader skill `morpheus-docs` remains separate.

## Results and telemetry

Results preserve exact structured command output: `design.options` returns `DesignOptions`, `design.state` returns `EditorState`, `design.compare` returns changes, `design.revisions` returns summaries, `design.revision` returns one revision, and mutations return the updated `EditorState`. Editor and MCP share the same errors, `editor.unsaved-changes`, `editor.invalid-command`, `editor.action-disabled`, confirmation challenges, `discard` semantics and queue; a disabled variant via `hideDisabled` still dispatches and is refused with `editor.action-disabled`. Infrastructure exceptions during `execute` become the typed `editor.infrastructure-failed` result with `reason: { source, phase }` and never leak the original exception message into MCP text, structured content or telemetry. See [editor.md](editor.md) for command actions, confirmations, preferences, session lifecycle and the browser hosting contract.
