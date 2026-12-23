import { z } from "zod";
import type { CommandDefinition, CommandEnvelope, CommandInputs, DesignToolName, EditorCommand, ToolCatalog, ToolVariantId } from "./types.ts";
export declare const ENVELOPE_SCHEMA: z.ZodObject<{
    confirmation: z.ZodOptional<z.ZodString>;
    discard: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>;
declare const inputSchemas: {
    readonly "design.options": z.ZodObject<{}, z.core.$strict>;
    readonly "design.state": z.ZodObject<{}, z.core.$strict>;
    readonly "design.compare": z.ZodObject<{
        from: z.ZodUnion<readonly [z.ZodLiteral<"draft">, z.ZodLiteral<"head">, z.ZodNumber]>;
        to: z.ZodUnion<readonly [z.ZodLiteral<"draft">, z.ZodLiteral<"head">, z.ZodNumber]>;
    }, z.core.$strict>;
    readonly "design.revisions": z.ZodObject<{
        before: z.ZodOptional<z.ZodNumber>;
        limit: z.ZodNumber;
    }, z.core.$strict>;
    readonly "design.revision": z.ZodObject<{
        number: z.ZodNumber;
    }, z.core.$strict>;
    readonly "design.setIdentity": z.ZodObject<{
        identity: z.ZodObject<{
            brand: z.ZodObject<{
                l: z.ZodNumber;
                c: z.ZodNumber;
                h: z.ZodNumber;
            }, z.core.$strict>;
            contrast: z.ZodEnum<{
                standard: "standard";
                high: "high";
            }>;
            fonts: z.ZodString;
            space: z.ZodNumber;
            radius: z.ZodNumber;
            motion: z.ZodNumber;
        }, z.core.$strict>;
    }, z.core.$strict>;
    readonly "design.setPattern": z.ZodObject<{
        pattern: z.ZodString;
        version: z.ZodString;
    }, z.core.$strict>;
    readonly "design.setControl": z.ZodObject<{
        control: z.ZodString;
        value: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
    }, z.core.$strict>;
    readonly "design.setSection": z.ZodObject<{
        section: z.ZodString;
        variant: z.ZodString;
        pattern: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    readonly "design.reset": z.ZodObject<{}, z.core.$strict>;
    readonly "design.undo": z.ZodObject<{}, z.core.$strict>;
    readonly "design.redo": z.ZodObject<{}, z.core.$strict>;
    readonly "design.reload": z.ZodObject<{}, z.core.$strict>;
    readonly "design.save": z.ZodObject<{}, z.core.$strict>;
    readonly "design.applyPreset": z.ZodObject<{
        preset: z.ZodObject<{
            id: z.ZodString;
            version: z.ZodString;
        }, z.core.$strict>;
        mode: z.ZodEnum<{
            merge: "merge";
            replace: "replace";
        }>;
    }, z.core.$strict>;
    readonly "design.publish": z.ZodObject<{}, z.core.$strict>;
    readonly "design.restore": z.ZodObject<{
        revision: z.ZodNumber;
        replace: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strict>;
    readonly "design.migrate": z.ZodObject<{}, z.core.$strict>;
};
type SchemaMap = typeof inputSchemas;
export declare const ORDERED_COMMANDS: readonly EditorCommand[];
export declare const DESIGN_COMMANDS: readonly CommandDefinition[];
export declare function commandDefinition<C extends EditorCommand>(command: C): CommandDefinition<C> | undefined;
export declare function isEditorCommand(value: string): value is EditorCommand;
export declare function toolNameOf(command: EditorCommand): DesignToolName;
export declare function commandOfToolName(name: string): EditorCommand | undefined;
export declare const DESIGN_TOOL_NAMES: readonly DesignToolName[];
export type McpInputSchemaMap = SchemaMap;
/** Strict MCP input schema: command fields plus the optional envelope fields. */
export declare function mcpInputSchema(command: EditorCommand): z.ZodType;
export declare function envelopeFromArgs(args: unknown): {
    readonly ok: true;
    readonly input: unknown;
    readonly envelope: CommandEnvelope;
} | {
    readonly ok: false;
    readonly issues: unknown;
};
export declare function isSensitiveVariant(command: EditorCommand, variant: ToolVariantId): boolean;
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
export declare function variantSensitive(command: EditorCommand, variant: ToolVariantId): boolean;
export { parsedInputSchema as inputSchemaFor };
declare function parsedInputSchema(command: EditorCommand): z.ZodType;
/** Convert the strict MCP input schema of a command to an exportable JSON Schema. */
export declare function inputJsonSchema(command: EditorCommand): Readonly<Record<string, unknown>>;
export { inputSchemas as commandInputSchemas };
