import { commandOfToolName, DESIGN_COMMANDS, envelopeFromArgs } from "../editor/commands.js";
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
function resolutionFailure(command, status, messages) {
    const actions = COMMAND_ACTIONS.get(command) ?? [];
    const error = status === "expired"
        ? { code: "editor.session-expired", reason: { writeDelivered: false } }
        : { code: "publication.unauthorized", reason: { action: actions[0] } };
    return {
        content: [{ type: "text", text: errorMessage(messages, error.code, "editor.config-invalid") }],
        structuredContent: { ok: false, command, error },
        isError: true,
    };
}
/** Session lookup failures stay distinct from access denial and never echo the original message. */
async function resolveSession(options, lookup) {
    try {
        return { ok: true, resolution: await options.session(lookup) };
    }
    catch {
        return { ok: false };
    }
}
function infrastructureFailure(command, messages) {
    const error = {
        code: "editor.infrastructure-failed",
        reason: { source: "policy", phase: "authorize" },
    };
    return {
        content: [{ type: "text", text: errorMessage(messages, error.code, "editor.config-invalid") }],
        structuredContent: { ok: false, command, error },
        isError: true,
    };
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
            const outcome = await resolveSession(options, lookup);
            if (!outcome.ok)
                return infrastructureFailure(canonical, fallbackMessages);
            const resolution = outcome.resolution;
            if (resolution.status !== "valid")
                return resolutionFailure(canonical, resolution.status, fallbackMessages);
            const parsed = envelopeFromArgs(args);
            if (!parsed.ok) {
                const result = {
                    ok: false,
                    command: canonical,
                    error: { code: "schema.invalid", reason: { issue: "invalid-arguments" } },
                };
                return localizedResult(result, resolution.session.preferences().messages);
            }
            const result = await resolution.session.execute(canonical, parsed.input, parsed.envelope);
            return localizedResult(result, resolution.session.preferences().messages);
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
            const outcome = await resolveSession(options, lookup);
            if (!outcome.ok)
                return toolNames.filter(name => !CANONICAL.has(name));
            const resolution = outcome.resolution;
            if (resolution.status !== "valid")
                return toolNames.filter(name => !CANONICAL.has(name));
            const visible = visibleNames(resolution.session.toolCatalog());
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
