import type { DesignToolName } from "../editor/index.ts";
import type { DesignSkill, DesignToolDefinition } from "./types.ts";
export declare const designSkill: DesignSkill;
export declare const DESIGN_TOOL_NAMES: readonly DesignToolName[];
export declare const DESIGN_TOOL_CATALOG: readonly DesignToolDefinition[];
/** Static tool definitions for hosts using another MCP SDK. */
export declare function designToolDefinitions(): readonly DesignToolDefinition[];
