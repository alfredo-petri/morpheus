import { commandDefinition, commandOfToolName, splitEnvelope } from "../editor/commands.ts"
import { editorMessages, errorMessage, type EditorMessages } from "../editor/messages.ts"
import type { DesignToolName, EditorCommand, EditorSession, ExecuteResult, ToolCatalog } from "../editor/index.ts"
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

/** Localized text, then the same result as JSON for clients that only read `content`. */
function localizedResult(result: ExecuteResult, messages: EditorMessages): ToolResult {
  const text = result.ok ? messages["result.ok"] : errorMessage(messages, result.error.code, "editor.config-invalid")
  return {
    content: [{ type: "text", text }, { type: "text", text: JSON.stringify(result) }],
    structuredContent: result,
    ...(result.ok ? {} : { isError: true }),
  }
}

function sessionMessages(session: EditorSession, fallback: EditorMessages): EditorMessages {
  try {
    return session.preferences().messages
  } catch {
    return fallback
  }
}

type Refused = Extract<ExecuteResult, { readonly ok: false }>["error"]

/** Typed refusal without a usable session, in the language the host fixed at registration. */
function refusal(command: EditorCommand, error: Pick<Refused, "code" | "reason">, messages: EditorMessages): ToolResult {
  return localizedResult({ ok: false, command, error } as ExecuteResult, messages)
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
      // Host failures are not denials, and their messages stay here.
      const failed = (source: "policy" | "publication", phase: "authorize" | "read" | "write") =>
        refusal(canonical, { code: "editor.infrastructure-failed", reason: { source, phase } }, fallbackMessages)
      let resolution: SessionResolution
      try {
        resolution = await options.session(lookup)
      } catch {
        return failed("policy", "authorize")
      }
      if (resolution?.status === "expired") return refusal(canonical, { code: "editor.session-expired", reason: { writeDelivered: false } }, fallbackMessages)
      const { actions, risk } = commandDefinition(canonical)!
      if (resolution?.status !== "valid") return refusal(canonical, { code: "publication.unauthorized", reason: { action: actions[0]! } }, fallbackMessages)
      const { session } = resolution
      const { input, envelope } = splitEnvelope(args)
      try {
        return localizedResult(await session.execute(canonical, input, envelope), sessionMessages(session, fallbackMessages))
      } catch {
        // Only a session that is not the package's own rejects; what an edit wrote by then is unknown.
        return failed("publication", risk === "read" ? "read" : "write")
      }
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
      let visible = new Set<string>()
      try {
        const resolution = await options.session(lookup)
        if (resolution?.status === "valid") visible = visibleNames(resolution.session.toolCatalog())
      } catch {
        // Without a session only the foreign tools are listed.
      }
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
