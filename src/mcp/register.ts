import { commandOfToolName, DESIGN_COMMANDS, envelopeFromArgs } from "../editor/commands.ts"
import { editorMessages, errorMessage, type EditorMessages } from "../editor/messages.ts"
import type { DesignToolName, EditorCommand, ExecuteResult, ToolCatalog } from "../editor/index.ts"
import type { PublicationAction } from "../publication/index.ts"
import { designSkill, DESIGN_TOOL_CATALOG, DESIGN_TOOL_NAMES } from "./tools.ts"
import { DesignToolRegistrationError } from "./types.ts"
import type {
  DesignMcpServer,
  DesignToolSummary,
  RegisterDesignToolsOptions,
  SessionLookup,
  SessionResolution,
  ToolDiscoveryFilter,
  ToolResult,
} from "./types.ts"

const CANONICAL = new Set<string>(DESIGN_TOOL_NAMES)
const COMMAND_ACTIONS = new Map<EditorCommand, readonly PublicationAction[]>(
  DESIGN_COMMANDS.map(definition => [definition.name, definition.actions]),
)

function localizedResult(result: ExecuteResult, messages: EditorMessages): ToolResult {
  if (result.ok) {
    return {
      content: [{ type: "text", text: messages["result.ok"] }],
      structuredContent: result,
    }
  }
  return {
    content: [{ type: "text", text: errorMessage(messages, result.error.code, "editor.config-invalid") }],
    structuredContent: result,
    isError: true,
  }
}

function resolutionFailure(command: EditorCommand, status: "expired" | "denied", messages: EditorMessages): ToolResult {
  const actions = COMMAND_ACTIONS.get(command) ?? []
  const error = status === "expired"
    ? { code: "editor.session-expired" as const, reason: { writeDelivered: false } }
    : { code: "publication.unauthorized" as const, reason: { action: actions[0]! } }
  return {
    content: [{ type: "text", text: errorMessage(messages, error.code, "editor.config-invalid") }],
    structuredContent: { ok: false, command, error },
    isError: true,
  }
}

type SessionLookupOutcome =
  | { readonly ok: true; readonly resolution: SessionResolution }
  | { readonly ok: false }

/** Session lookup failures stay distinct from access denial and never echo the original message. */
async function resolveSession(options: RegisterDesignToolsOptions, lookup: SessionLookup): Promise<SessionLookupOutcome> {
  try {
    return { ok: true, resolution: await options.session(lookup) }
  } catch {
    return { ok: false }
  }
}

function infrastructureFailure(command: EditorCommand, messages: EditorMessages): ToolResult {
  const error = {
    code: "editor.infrastructure-failed" as const,
    reason: { source: "policy" as const, phase: "authorize" as const },
  }
  return {
    content: [{ type: "text", text: errorMessage(messages, error.code, "editor.config-invalid") }],
    structuredContent: { ok: false, command, error },
    isError: true,
  }
}

/** Visible canonical names for discovery; shared catalog logic, never reads storage. */
function visibleNames(catalog: ToolCatalog): Set<string> {
  return new Set(catalog.entries.filter(entry => entry.variants.some(variant => variant.available)).map(entry => entry.name as string))
}

export async function registerDesignTools(server: DesignMcpServer, options: RegisterDesignToolsOptions): Promise<DesignToolSummary> {
  if (typeof server?.registerTool !== "function") throw new TypeError("registerTool is required")
  const hideDisabled = options.hideDisabled === true
  if (hideDisabled && typeof server.registerToolDiscoveryFilter !== "function") {
    throw new DesignToolRegistrationError()
  }
  const fallbackMessages = options.messages ?? editorMessages.en

  for (const definition of DESIGN_TOOL_CATALOG) {
    const toolName = definition.name as DesignToolName
    const canonical = commandOfToolName(toolName)
    if (!canonical) throw new TypeError(`Unknown design tool ${toolName}`)
    server.registerTool(toolName, {
      title: toolName,
      description: definition.description,
      inputSchema: definition.inputSchema,
      annotations: { ...definition.annotations },
    }, async (args: unknown, extra: { readonly authInfo?: unknown; readonly sessionId?: string } = {}) => {
      const lookup: SessionLookup = {
        kind: "call",
        toolName,
        ...(extra?.authInfo === undefined ? {} : { authInfo: extra.authInfo }),
        ...(extra?.sessionId === undefined ? {} : { sessionId: extra.sessionId }),
      }
      const outcome = await resolveSession(options, lookup)
      if (!outcome.ok) return infrastructureFailure(canonical, fallbackMessages)
      const resolution = outcome.resolution
      if (resolution.status !== "valid") return resolutionFailure(canonical, resolution.status, fallbackMessages)
      const parsed = envelopeFromArgs(args)
      if (!parsed.ok) {
        const result = {
          ok: false,
          command: canonical,
          error: { code: "schema.invalid", reason: { issue: "invalid-arguments" } },
        } as ExecuteResult
        return localizedResult(result, resolution.session.preferences().messages)
      }
      const result = await resolution.session.execute(canonical, parsed.input, parsed.envelope)
      return localizedResult(result, resolution.session.preferences().messages)
    })
  }

  let discoveryFilter: DesignToolSummary["discoveryFilter"] = "none"
  if (hideDisabled) {
    const filter: ToolDiscoveryFilter = async (request, toolNames) => {
      const lookup: SessionLookup = {
        kind: "list",
        ...(request.authInfo === undefined ? {} : { authInfo: request.authInfo }),
        ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
      }
      const outcome = await resolveSession(options, lookup)
      if (!outcome.ok) return toolNames.filter(name => !CANONICAL.has(name))
      const resolution = outcome.resolution
      if (resolution.status !== "valid") return toolNames.filter(name => !CANONICAL.has(name))
      const visible = visibleNames(resolution.session.toolCatalog())
      return toolNames.filter(name => !CANONICAL.has(name) || visible.has(name))
    }
    server.registerToolDiscoveryFilter!(filter)
    discoveryFilter = "middleware"
  }

  if (options.skills) await options.skills.registerSkill(designSkill)

  return {
    tools: DESIGN_TOOL_NAMES,
    skill: { name: "morpheus-design", registered: options.skills !== undefined },
    discoveryFilter,
  }
}
