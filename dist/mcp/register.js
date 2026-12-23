import { commandOfToolName, DESIGN_COMMANDS, splitEnvelope } from "../editor/commands.js";
import { editorMessages, errorMessage } from "../editor/messages.js";
import { designSkill, DESIGN_TOOL_CATALOG, DESIGN_TOOL_NAMES } from "./tools.js";
import { DesignToolRegistrationError } from "./types.js";
const CANONICAL = new Set(DESIGN_TOOL_NAMES);
const COMMAND_ACTIONS = new Map(DESIGN_COMMANDS.map(definition => [definition.name, definition.actions]));
function localizedResult(result, messages) {
    if (result.ok) {
        return {
            content: [{ type: "text", text: messages["result.ok"] }],
            structuredContent: result,
        };
    }
    return {
        content: [{ type: "text", text: errorMessage(messages, result.error.code, "editor.config-invalid") }],
        structuredContent: result,
        isError: true,
    };
}
/** Typed refusal without a usable session, in the language the host fixed at registration. */
function refusal(command, error, messages) {
    return localizedResult({ ok: false, command, error }, messages);
}
/** Visible canonical names for discovery; shared catalog logic, never reads storage. */
function visibleNames(catalog) {
    return new Set(catalog.entries.filter(entry => entry.variants.some(variant => variant.available)).map(entry => entry.name));
}
export async function registerDesignTools(server, options) {
    if (typeof server?.registerTool !== "function")
        throw new TypeError("registerTool is required");
    const hideDisabled = options.hideDisabled === true;
    if (hideDisabled && typeof server.registerToolDiscoveryFilter !== "function") {
        throw new DesignToolRegistrationError();
    }
    const fallbackMessages = options.messages ?? editorMessages.en;
    for (const definition of DESIGN_TOOL_CATALOG) {
        const toolName = definition.name;
        const canonical = commandOfToolName(toolName);
        if (!canonical)
            throw new TypeError(`Unknown design tool ${toolName}`);
        server.registerTool(toolName, {
            title: toolName,
            description: definition.description,
            inputSchema: definition.inputSchema,
            annotations: { ...definition.annotations },
        }, async (args, extra = {}) => {
            const lookup = {
                kind: "call",
                toolName,
                ...(extra?.authInfo === undefined ? {} : { authInfo: extra.authInfo }),
                ...(extra?.sessionId === undefined ? {} : { sessionId: extra.sessionId }),
            };
            try {
                const resolution = await options.session(lookup);
                if (resolution?.status === "valid") {
                    const { input, envelope } = splitEnvelope(args);
                    const result = await resolution.session.execute(canonical, input, envelope);
                    return localizedResult(result, resolution.session.preferences().messages);
                }
                return resolution?.status === "expired"
                    ? refusal(canonical, { code: "editor.session-expired", reason: { writeDelivered: false } }, fallbackMessages)
                    : refusal(canonical, { code: "publication.unauthorized", reason: { action: COMMAND_ACTIONS.get(canonical)[0] } }, fallbackMessages);
            }
            catch {
                // A failing session lookup or session is a host failure, not a denial, and its message stays here.
                return refusal(canonical, { code: "editor.infrastructure-failed", reason: { source: "policy", phase: "authorize" } }, fallbackMessages);
            }
        });
    }
    let discoveryFilter = "none";
    if (hideDisabled) {
        const filter = async (request, toolNames) => {
            const lookup = {
                kind: "list",
                ...(request.authInfo === undefined ? {} : { authInfo: request.authInfo }),
                ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
            };
            let visible = new Set();
            try {
                const resolution = await options.session(lookup);
                if (resolution?.status === "valid")
                    visible = visibleNames(resolution.session.toolCatalog());
            }
            catch {
                // Without a session only the foreign tools are listed.
            }
            return toolNames.filter(name => !CANONICAL.has(name) || visible.has(name));
        };
        server.registerToolDiscoveryFilter(filter);
        discoveryFilter = "middleware";
    }
    if (options.skills)
        await options.skills.registerSkill(designSkill);
    return {
        tools: DESIGN_TOOL_NAMES,
        skill: { name: "morpheus-design", registered: options.skills !== undefined },
        discoveryFilter,
    };
}
