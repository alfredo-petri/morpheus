import { deepFreeze } from "../core/own.js";
import { DESIGN_COMMANDS, inputJsonSchema, toolNameOf } from "../editor/commands.js";
import { generatedSkill } from "./skill.generated.js";
const DESCRIPTIONS = {
    design_options: "Read the applicable design options, disabled values with reasons and suspended choices (design.options).",
    design_state: "Read the current editor state: origin, draft, published snapshot, resolution, dirty flag and revisions (design.state).",
    design_compare: "Compare two revisions or the draft and published sides with the publication service (design.compare).",
    design_revisions: "List published revision summaries with optional cursor and page limit (design.revisions).",
    design_revision: "Read one published revision by number (design.revision).",
    design_set_identity: "Validate and apply an identity change to the local working configuration (design.setIdentity).",
    design_set_pattern: "Switch the active pattern without changing stored pattern versions (design.setPattern).",
    design_set_control: "Validate and apply one control value to the active pattern profile (design.setControl).",
    design_set_section: "Validate and apply one section variant choice to the active pattern profile (design.setSection).",
    design_reset: "Restore the last persisted or initial configuration locally; the change is undoable (design.reset).",
    design_undo: "Undo the last local edit (design.undo).",
    design_redo: "Redo the last undone local edit (design.redo).",
    design_reload: "Reread draft and published state from storage; discard unsaved changes only with discard: true (design.reload).",
    design_save: "Save the local configuration as the draft with explicit optimistic conflict detection (design.save).",
    design_apply_preset: "Apply a registered preset to persisted state in merge or replace mode; replace requires confirmation (design.applyPreset).",
    design_publish: "Publish the clean draft after confirmation bound to the session state (design.publish).",
    design_restore: "Restore a published revision into a draft; replace requires confirmation (design.restore).",
    design_migrate: "Plan and apply the registered pattern migrations to persisted state; lossy migration requires confirmation (design.migrate).",
};
export const designSkill = deepFreeze({
    name: generatedSkill.name,
    description: generatedSkill.description,
    content: generatedSkill.content,
});
export const DESIGN_TOOL_NAMES = deepFreeze(DESIGN_COMMANDS.map(definition => toolNameOf(definition.name)));
export const DESIGN_TOOL_CATALOG = deepFreeze(DESIGN_COMMANDS.map(definition => {
    const name = toolNameOf(definition.name);
    return {
        name,
        description: DESCRIPTIONS[name],
        inputSchema: inputJsonSchema(definition.name),
        annotations: {
            readOnlyHint: definition.risk === "read",
            destructiveHint: definition.sensitive,
            idempotentHint: definition.risk === "read",
        },
    };
}));
/** Static tool definitions for hosts using another MCP SDK. */
export function designToolDefinitions() {
    return DESIGN_TOOL_CATALOG;
}
