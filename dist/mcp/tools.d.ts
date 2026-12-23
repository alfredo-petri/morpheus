import { DESIGN_TOOL_NAMES } from "../editor/commands.ts";
import type { DesignSkill, DesignToolDefinition } from "./types.ts";
export declare const designSkill: DesignSkill;
export { DESIGN_TOOL_NAMES };
export declare const DESIGN_TOOL_CATALOG: readonly DesignToolDefinition[];
/** Static tool definitions for hosts using another MCP SDK. */
export declare function designToolDefinitions(): readonly DesignToolDefinition[];
