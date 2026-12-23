import { z } from "zod";
import { MAX_PAGE, identitySchema } from "../core/schema.js";
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const id = z.string().regex(ID);
const version = z.string().regex(VERSION);
const controlValue = z.union([id, z.number().finite()]);
const revisionRef = z.union([z.literal("draft"), z.literal("head"), z.number().int().min(1)]);
export const ENVELOPE_SCHEMA = z.strictObject({
    confirmation: z.string().min(1).optional(),
    discard: z.boolean().optional(),
});
const inputSchemas = {
    "design.options": z.strictObject({}),
    "design.state": z.strictObject({}),
    "design.compare": z.strictObject({ from: revisionRef, to: revisionRef }),
    "design.revisions": z.strictObject({
        before: z.number().int().min(1).optional(),
        limit: z.number().int().min(1).max(MAX_PAGE),
    }),
    "design.revision": z.strictObject({ number: z.number().int().min(1) }),
    "design.setIdentity": z.strictObject({ identity: identitySchema }),
    "design.setPattern": z.strictObject({ pattern: id, version }),
    "design.setControl": z.strictObject({ control: id, value: controlValue }),
    "design.setSection": z.strictObject({ section: id, variant: id, pattern: id.optional() }),
    "design.reset": z.strictObject({}),
    "design.undo": z.strictObject({}),
    "design.redo": z.strictObject({}),
    "design.reload": z.strictObject({}),
    "design.save": z.strictObject({}),
    "design.applyPreset": z.strictObject({
        preset: z.strictObject({ id, version }),
        mode: z.enum(["merge", "replace"]),
    }),
    "design.publish": z.strictObject({}),
    "design.restore": z.strictObject({ revision: z.number().int().min(1), replace: z.boolean().optional() }),
    "design.migrate": z.strictObject({}),
};
const ACTIONS = {
    "design.options": ["draft.read", "published.read"],
    "design.state": ["draft.read", "published.read"],
    "design.compare": ["compare"],
    "design.revisions": ["revision.list"],
    "design.revision": ["revision.read"],
    "design.setIdentity": ["draft.read", "published.read"],
    "design.setPattern": ["draft.read", "published.read"],
    "design.setControl": ["draft.read", "published.read"],
    "design.setSection": ["draft.read", "published.read"],
    "design.reset": ["draft.read", "published.read"],
    "design.undo": ["draft.read", "published.read"],
    "design.redo": ["draft.read", "published.read"],
    "design.reload": ["draft.read", "published.read"],
    "design.save": ["draft.read", "published.read", "draft.write"],
    "design.applyPreset": ["preset.apply", "draft.read", "published.read"],
    "design.publish": ["publish", "revision.read", "draft.read", "published.read"],
    "design.restore": ["restore", "revision.read", "draft.read", "published.read"],
    "design.migrate": ["draft.read", "published.read", "draft.write"],
};
const RISK = {
    "design.options": "read",
    "design.state": "read",
    "design.compare": "read",
    "design.revisions": "read",
    "design.revision": "read",
    "design.setIdentity": "edit",
    "design.setPattern": "edit",
    "design.setControl": "edit",
    "design.setSection": "edit",
    "design.reset": "edit",
    "design.undo": "edit",
    "design.redo": "edit",
    "design.reload": "edit",
    "design.save": "edit",
    "design.applyPreset": "edit",
    "design.publish": "edit",
    "design.restore": "edit",
    "design.migrate": "edit",
};
const VARIANTS = {
    "design.options": ["standard"],
    "design.state": ["standard"],
    "design.compare": ["standard"],
    "design.revisions": ["standard"],
    "design.revision": ["standard"],
    "design.setIdentity": ["standard"],
    "design.setPattern": ["standard"],
    "design.setControl": ["standard"],
    "design.setSection": ["standard"],
    "design.reset": ["standard"],
    "design.undo": ["standard"],
    "design.redo": ["standard"],
    "design.reload": ["standard"],
    "design.save": ["standard"],
    "design.applyPreset": ["merge", "replace"],
    "design.publish": ["publish"],
    "design.restore": ["keep", "replace"],
    "design.migrate": ["lossless", "withLosses"],
};
const SENSITIVE = {
    "design.options": false,
    "design.state": false,
    "design.compare": false,
    "design.revisions": false,
    "design.revision": false,
    "design.setIdentity": false,
    "design.setPattern": false,
    "design.setControl": false,
    "design.setSection": false,
    "design.reset": false,
    "design.undo": false,
    "design.redo": false,
    "design.reload": false,
    "design.save": false,
    "design.applyPreset": true,
    "design.publish": true,
    "design.restore": true,
    "design.migrate": true,
};
export const ORDERED_COMMANDS = [
    "design.options", "design.state", "design.compare", "design.revisions", "design.revision",
    "design.setIdentity", "design.setPattern", "design.setControl", "design.setSection",
    "design.reset", "design.undo", "design.redo", "design.reload", "design.save",
    "design.applyPreset", "design.publish", "design.restore", "design.migrate",
];
const definitions = ORDERED_COMMANDS.map(name => ({
    name,
    input: inputSchemas[name],
    envelope: ENVELOPE_SCHEMA,
    actions: [...ACTIONS[name]],
    risk: RISK[name],
    sensitive: SENSITIVE[name],
    variants: [...VARIANTS[name]],
}));
export const DESIGN_COMMANDS = Object.freeze(definitions);
const commandByName = new Map(DESIGN_COMMANDS.map(definition => [definition.name, definition]));
export function commandDefinition(command) {
    return commandByName.get(command);
}
export function isEditorCommand(value) {
    return commandByName.has(value);
}
const TOOL_NAME_BY_COMMAND = {
    "design.options": "design_options",
    "design.state": "design_state",
    "design.compare": "design_compare",
    "design.revisions": "design_revisions",
    "design.revision": "design_revision",
    "design.setIdentity": "design_set_identity",
    "design.setPattern": "design_set_pattern",
    "design.setControl": "design_set_control",
    "design.setSection": "design_set_section",
    "design.reset": "design_reset",
    "design.undo": "design_undo",
    "design.redo": "design_redo",
    "design.reload": "design_reload",
    "design.save": "design_save",
    "design.applyPreset": "design_apply_preset",
    "design.publish": "design_publish",
    "design.restore": "design_restore",
    "design.migrate": "design_migrate",
};
export function toolNameOf(command) {
    return TOOL_NAME_BY_COMMAND[command];
}
export function commandOfToolName(name) {
    const found = Object.entries(TOOL_NAME_BY_COMMAND).find(([, tool]) => tool === name);
    return found?.[0];
}
export const DESIGN_TOOL_NAMES = ORDERED_COMMANDS.map(toolNameOf);
/** Strict MCP input schema: command fields plus the optional envelope fields. */
export function mcpInputSchema(command) {
    const base = inputSchemas[command];
    const shape = { ...base.shape, confirmation: z.string().min(1).optional(), discard: z.boolean().optional() };
    return z.strictObject(shape);
}
export function envelopeFromArgs(args) {
    if (typeof args !== "object" || args === null || Array.isArray(args))
        return { ok: false, issues: "input" };
    const record = { ...args };
    const confirmation = record.confirmation;
    const discard = record.discard;
    delete record.confirmation;
    delete record.discard;
    const parsed = ENVELOPE_SCHEMA.safeParse({ ...(confirmation === undefined ? {} : { confirmation }), ...(discard === undefined ? {} : { discard }) });
    if (!parsed.success)
        return { ok: false, issues: parsed.error.issues };
    return { ok: true, input: record, envelope: parsed.data };
}
export function isSensitiveVariant(command, variant) {
    if (variant === "replace" || variant === "withLosses" || variant === "publish")
        return true;
    return false;
}
export function variantForInput(command, input) {
    if (command === "design.applyPreset")
        return input.mode;
    if (command === "design.restore")
        return input.replace === true ? "replace" : "keep";
    if (command === "design.publish")
        return "publish";
    return "standard";
}
function sensitiveConfigured(command, variant, tools) {
    const sensitive = tools?.sensitive;
    switch (command) {
        case "design.applyPreset":
            return variant === "replace" ? sensitive?.presetReplace === true : true;
        case "design.restore":
            return variant === "replace" ? sensitive?.restoreReplace === true : true;
        case "design.publish":
            return sensitive?.publish === true;
        case "design.migrate":
            return variant === "withLosses" ? sensitive?.migrationLosses === true : true;
        default:
            return true;
    }
}
export function buildToolCatalog(tools) {
    const enabled = tools?.enabled;
    const entries = DESIGN_COMMANDS.map(definition => {
        const toolName = toolNameOf(definition.name);
        const commandEnabled = enabled === undefined || enabled.includes(toolName);
        const variants = definition.variants.map(variant => {
            const sensitive = isSensitiveVariant(definition.name, variant);
            const configured = commandEnabled && sensitiveConfigured(definition.name, variant, tools);
            const dependsOnPlan = variant === "withLosses";
            const available = configured && !dependsOnPlan;
            return { id: variant, sensitive, configured, dependsOnPlan, available };
        });
        return {
            name: toolName,
            command: definition.name,
            variants,
            annotations: {
                readOnlyHint: definition.risk === "read",
                destructiveHint: definition.sensitive,
                idempotentHint: definition.risk === "read",
            },
        };
    });
    const names = new Set(entries.map(entry => entry.name));
    const catalog = {
        entries,
        has: (name) => names.has(name),
    };
    return catalog;
}
/** Whether the configured variant of a command may run; standard variants are non-sensitive. */
export function variantConfigured(catalog, command, variant) {
    const toolName = toolNameOf(command);
    const entry = catalog.entries.find(candidate => candidate.name === toolName);
    return entry?.variants.find(candidate => candidate.id === variant)?.configured === true;
}
export function variantSensitive(command, variant) {
    return isSensitiveVariant(command, variant);
}
export { parsedInputSchema as inputSchemaFor };
function parsedInputSchema(command) {
    return inputSchemas[command];
}
/** Convert the strict MCP input schema of a command to an exportable JSON Schema. */
export function inputJsonSchema(command) {
    return z.toJSONSchema(mcpInputSchema(command));
}
export { inputSchemas as commandInputSchemas };
