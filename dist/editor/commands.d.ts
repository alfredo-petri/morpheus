import { z } from "zod";
import type { CommandDefinition, CommandEnvelope, CommandInputs, DesignToolName, EditorCommand, ToolCatalog, ToolVariantId } from "./types.ts";
export declare const ENVELOPE_SCHEMA: z.ZodObject<{
    confirmation: z.ZodOptional<z.ZodString>;
    discard: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>;
export declare const ORDERED_COMMANDS: readonly EditorCommand[];
export declare const DESIGN_COMMANDS: readonly CommandDefinition[];
export declare function commandDefinition<C extends EditorCommand>(command: C): CommandDefinition<C> | undefined;
export declare function isEditorCommand(value: string): value is EditorCommand;
export declare function toolNameOf(command: EditorCommand): DesignToolName;
export declare function commandOfToolName(name: string): EditorCommand | undefined;
export declare const DESIGN_TOOL_NAMES: readonly DesignToolName[];
/** Strict MCP input schema: command fields plus the optional envelope fields. */
export declare function mcpInputSchema(command: EditorCommand): z.ZodType;
/** Splits flat MCP arguments into command input and envelope; `execute` validates both. */
export declare function splitEnvelope(args: unknown): {
    readonly input: unknown;
    readonly envelope: CommandEnvelope;
};
export declare function isSensitiveVariant(variant: ToolVariantId): boolean;
export declare function variantForInput(command: EditorCommand, input: CommandInputs[EditorCommand]): ToolVariantId;
export interface ToolConfiguration {
    readonly enabled?: readonly DesignToolName[];
    readonly sensitive?: {
        readonly publish?: boolean;
        readonly restoreReplace?: boolean;
        readonly migrationLosses?: boolean;
        readonly presetReplace?: boolean;
    };
}
export declare function buildToolCatalog(tools?: ToolConfiguration): ToolCatalog;
/** Whether the configured variant of a command may run; standard variants are non-sensitive. */
export declare function variantConfigured(catalog: ToolCatalog, command: EditorCommand, variant: ToolVariantId): boolean;
/** Convert the strict MCP input schema of a command to an exportable JSON Schema. */
export declare function inputJsonSchema(command: EditorCommand): Readonly<Record<string, unknown>>;
