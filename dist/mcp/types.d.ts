import type { DesignToolName, EditorMessages, EditorSession } from "../editor/index.ts";
export type JsonSchema = Readonly<Record<string, unknown>>;
export interface ToolAnnotations {
    readonly readOnlyHint?: boolean;
    readonly destructiveHint?: boolean;
    readonly idempotentHint?: boolean;
}
export interface ToolResult {
    readonly content: readonly {
        readonly type: "text";
        readonly text: string;
    }[];
    readonly structuredContent?: unknown;
    readonly isError?: boolean;
}
export declare class DesignToolRegistrationError extends Error {
    readonly name: "DesignToolRegistrationError";
    readonly code: "editor.config-invalid";
    readonly reason: {
        readonly reason: "missing-discovery-filter";
    };
    constructor();
}
export interface DesignSkill {
    readonly name: string;
    readonly description: string;
    readonly content: string;
}
export interface DesignSkillRegistry {
    registerSkill(skill: DesignSkill): unknown | Promise<unknown>;
}
export type ToolDiscoveryFilter = (request: {
    readonly authInfo?: unknown;
    readonly sessionId?: string;
}, toolNames: readonly string[]) => Promise<readonly string[]> | readonly string[];
export interface DesignToolSummary {
    readonly tools: readonly DesignToolName[];
    readonly skill?: {
        readonly name: "morpheus-design";
        readonly registered: boolean;
    };
    readonly discoveryFilter: "none" | "middleware";
}
export interface DesignMcpServer {
    registerTool(name: string, config: {
        readonly title?: string;
        readonly description: string;
        readonly inputSchema: JsonSchema;
        readonly annotations?: ToolAnnotations;
    }, handler: (args: unknown, extra: {
        readonly authInfo?: unknown;
        readonly sessionId?: string;
    }) => Promise<ToolResult>): unknown;
    registerToolDiscoveryFilter?(filter: ToolDiscoveryFilter): unknown;
}
export type SessionLookup = {
    readonly kind: "list";
    readonly authInfo?: unknown;
    readonly sessionId?: string;
} | {
    readonly kind: "call";
    readonly authInfo?: unknown;
    readonly sessionId?: string;
    readonly toolName: DesignToolName;
};
export type SessionResolution = {
    readonly status: "valid";
    readonly session: EditorSession;
} | {
    readonly status: "expired";
} | {
    readonly status: "denied";
};
export interface DesignToolDefinition {
    readonly name: DesignToolName;
    readonly description: string;
    readonly inputSchema: JsonSchema;
    readonly annotations: ToolAnnotations;
}
export interface RegisterDesignToolsOptions {
    readonly session: (lookup: SessionLookup) => Promise<SessionResolution> | SessionResolution;
    readonly skills?: DesignSkillRegistry;
    readonly messages?: EditorMessages;
    readonly hideDisabled?: boolean;
}
