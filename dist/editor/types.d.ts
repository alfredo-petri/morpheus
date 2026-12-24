import type { ControlValue, DesignChange, DesignConfig, DesignContext, DesignError, DesignManifest, DesignResolution, ErrorCode, HostCapabilities, Identity, MigrationError, MigrationLoss, MigrationRegistry, PresetError, PresetRegistry } from "../core/types.ts";
import type { Clock, DesignPublication, PublicationAction, PublicationPolicy, RevisionRef } from "../publication/types.ts";
import type { EditorMessages } from "./messages.ts";
export type { Clock, RevisionRef };
export interface DesignInput {
    readonly context: DesignContext;
    readonly capabilities: HostCapabilities;
    readonly manifest: DesignManifest;
    readonly config: unknown;
}
export declare const EDITOR_ERROR_CODES: readonly ["editor.invalid-command", "editor.action-disabled", "editor.confirmation-required", "editor.confirmation-stale", "editor.confirmation-expired", "editor.confirmation-reused", "editor.session-expired", "editor.load-failed", "editor.preferences-invalid", "editor.config-invalid", "editor.nothing-to-undo", "editor.nothing-to-redo", "editor.unsaved-changes", "editor.infrastructure-failed"];
export type EditorErrorCode = (typeof EDITOR_ERROR_CODES)[number];
export type EditorError = ErrorCode | (typeof EDITOR_ERROR_CODES)[number] | "migration.required" | "migration.unavailable" | "migration.ambiguous" | "migration.loss-unconfirmed" | "preset.unknown" | "preset.version-mismatch" | "preset.pattern-version-mismatch" | "preset.invalid" | "publication.unauthorized" | "publication.conflict" | "publication.invalid" | "publication.unchanged" | "publication.context-mismatch" | "draft.conflict" | "draft.not-found" | "draft.exists" | "revision.not-found" | "schema.unsupported-version";
export type EditorPreferenceKey = "locale" | "theme" | "motion" | "editorDensity" | "editorPanel" | "previewWidths" | "previewTheme" | "previewMotion" | "previewDefaultWidth" | "previewCompare" | "historyDepth" | "undoAfterSave" | "leaveWithUnsaved";
export interface EditorPreferenceValues {
    readonly locale: string;
    readonly theme: "light" | "dark" | "system" | "inherit";
    readonly motion: "full" | "reduced" | "system";
    readonly editorDensity: "comfortable" | "compact";
    readonly editorPanel: "start" | "end";
    readonly previewWidths: readonly number[];
    readonly previewTheme: "editor" | "light" | "dark" | "system";
    readonly previewMotion: "editor" | "full" | "reduced";
    readonly previewDefaultWidth: number;
    readonly previewCompare: "working" | "published";
    readonly historyDepth: number;
    readonly undoAfterSave: "keep" | "clear";
    readonly leaveWithUnsaved: "confirm" | "always-confirm";
}
export type UserEditablePreferenceKey = Exclude<EditorPreferenceKey, "previewWidths">;
export type UserPreferenceValues = Pick<EditorPreferenceValues, UserEditablePreferenceKey>;
export type UserPreferencePatch = Partial<UserPreferenceValues>;
export interface ManifestLabel {
    readonly label: string;
    readonly description?: string;
}
export interface HostManifestLabels {
    readonly patterns?: Readonly<Record<string, ManifestLabel>>;
    readonly controls?: Readonly<Record<string, Readonly<Record<string, ManifestLabel>>>>;
    readonly variants?: Readonly<Record<string, Readonly<Record<string, ManifestLabel>>>>;
}
export interface PreferenceDiagnostic {
    readonly code: "editor.preferences-invalid" | "obsolete-preferences" | "locale-fallback";
    readonly layer: "host" | "organization" | "user";
    readonly option?: EditorPreferenceKey;
    readonly reason?: Readonly<Record<string, unknown>>;
}
export interface ResolvedEditorPreferences {
    readonly locale: string;
    readonly messages: EditorMessages;
    readonly availableLocales: readonly string[];
    readonly catalogs: Readonly<Record<string, EditorMessages>>;
    readonly lockedOptions: readonly EditorPreferenceKey[];
    readonly values: Readonly<EditorPreferenceValues>;
    readonly labels: HostManifestLabels;
    readonly effective: {
        readonly theme: "light" | "dark" | "system";
        readonly motion: "full" | "reduced";
        readonly previewTheme: "light" | "dark" | "system";
        readonly previewMotion: "full" | "reduced";
    };
    readonly diagnostics: readonly PreferenceDiagnostic[];
}
export type PreferencesResult = {
    readonly ok: true;
    readonly value: ResolvedEditorPreferences;
    readonly diagnostics: readonly PreferenceDiagnostic[];
} | {
    readonly ok: false;
    readonly error: {
        readonly code: "editor.preferences-invalid";
        readonly option?: EditorPreferenceKey;
        readonly reason: Readonly<Record<string, unknown>>;
    };
} | {
    readonly ok: false;
    readonly error: {
        readonly code: "editor.session-expired";
        readonly reason: {
            readonly writeDelivered: boolean;
        };
    };
};
export interface CommandInputs {
    readonly "design.options": Readonly<Record<string, never>>;
    readonly "design.state": Readonly<Record<string, never>>;
    readonly "design.compare": {
        readonly from: RevisionRef;
        readonly to: RevisionRef;
    };
    readonly "design.revisions": {
        readonly before?: number;
        readonly limit: number;
    };
    readonly "design.revision": {
        readonly number: number;
    };
    readonly "design.setIdentity": {
        readonly identity: Identity;
    };
    readonly "design.setPattern": {
        readonly pattern: string;
        readonly version: string;
    };
    readonly "design.setControl": {
        readonly control: string;
        readonly value: ControlValue;
    };
    readonly "design.setSection": {
        readonly section: string;
        readonly variant: string;
        readonly pattern?: string;
    };
    readonly "design.reset": Readonly<Record<string, never>>;
    readonly "design.undo": Readonly<Record<string, never>>;
    readonly "design.redo": Readonly<Record<string, never>>;
    readonly "design.reload": Readonly<Record<string, never>>;
    readonly "design.save": Readonly<Record<string, never>>;
    readonly "design.applyPreset": {
        readonly preset: {
            readonly id: string;
            readonly version: string;
        };
        readonly mode: "merge" | "replace";
    };
    readonly "design.publish": Readonly<Record<string, never>>;
    readonly "design.restore": {
        readonly revision: number;
        readonly replace?: boolean;
    };
    readonly "design.migrate": Readonly<Record<string, never>>;
}
export type EditorCommand = keyof CommandInputs;
export type SensitiveVariantCommand = "design.applyPreset" | "design.restore" | "design.publish" | "design.migrate";
export type ToolVariantId = "standard" | "merge" | "keep" | "replace" | "lossless" | "withLosses" | "publish";
export interface CommandEnvelope {
    readonly confirmation?: string;
    readonly discard?: boolean;
}
export type McpCommandInput<C extends EditorCommand> = [CommandInputs[C]] extends [Readonly<Record<string, never>>] ? CommandEnvelope : CommandInputs[C] & CommandEnvelope;
export interface CommandDefinition<C extends EditorCommand = EditorCommand> {
    readonly name: C;
    readonly input: {
        parse(value: unknown): CommandInputs[C];
        safeParse(value: unknown): {
            success: true;
            data: CommandInputs[C];
        } | {
            success: false;
            error: unknown;
        };
    };
    readonly envelope: {
        parse(value: unknown): CommandEnvelope;
        safeParse(value: unknown): {
            success: true;
            data: CommandEnvelope;
        } | {
            success: false;
            error: unknown;
        };
    };
    readonly actions: readonly PublicationAction[];
    readonly risk: "read" | "edit";
    readonly sensitive: boolean;
    readonly variants: readonly ToolVariantId[];
}
export type DesignToolName = "design_options" | "design_state" | "design_compare" | "design_revisions" | "design_revision" | "design_set_identity" | "design_set_pattern" | "design_set_control" | "design_set_section" | "design_reset" | "design_undo" | "design_redo" | "design_reload" | "design_save" | "design_apply_preset" | "design_publish" | "design_restore" | "design_migrate";
export interface ToolVariantAvailability {
    readonly id: ToolVariantId;
    readonly sensitive: boolean;
    readonly configured: boolean;
    readonly dependsOnPlan: boolean;
    readonly available: boolean;
}
export interface ToolCatalogEntry {
    readonly name: DesignToolName;
    readonly command: string;
    readonly variants: readonly ToolVariantAvailability[];
    readonly annotations: {
        readonly readOnlyHint: boolean;
        readonly destructiveHint: boolean;
        readonly idempotentHint: boolean;
    };
}
export interface ToolCatalog {
    readonly entries: readonly ToolCatalogEntry[];
    has(name: DesignToolName): boolean;
}
export interface DesignOptionValue {
    readonly value: ControlValue;
    readonly allowed: boolean;
    readonly code?: string;
    readonly reason?: Readonly<Record<string, unknown>>;
}
export interface SectionOptionValue {
    readonly pattern?: string;
    readonly variant: string;
    readonly allowed: boolean;
    readonly code?: string;
    readonly reason?: Readonly<Record<string, unknown>>;
}
export type DesignOptionsControl = {
    readonly kind: "choice";
    readonly effective: ControlValue;
    readonly stored?: ControlValue;
    readonly values: readonly DesignOptionValue[];
} | {
    readonly kind: "range";
    readonly effective: ControlValue;
    readonly stored?: ControlValue;
    readonly min: number;
    readonly max: number;
    readonly step: number;
    readonly unit: "ch" | "px";
};
export interface DesignOptions {
    readonly controls: Readonly<Record<string, DesignOptionsControl>>;
    readonly sections: Readonly<Record<string, {
        readonly type: string;
        readonly effective: string;
        readonly pattern?: string;
        readonly values: readonly SectionOptionValue[];
    }>>;
    readonly fonts: readonly {
        readonly id: string;
        readonly available: boolean;
    }[];
    readonly contrast: readonly {
        readonly theme: "light" | "dark";
        readonly pair: string;
        readonly ratio: number;
    }[];
    readonly suspended: readonly {
        readonly pattern: string;
        readonly controls?: Readonly<Record<string, ControlValue>>;
        readonly sections?: Readonly<Record<string, {
            readonly type: string;
            readonly variant: string;
            readonly pattern?: string;
        }>>;
    }[];
}
export type OptionsResult = {
    readonly ok: true;
    readonly value: DesignOptions;
} | {
    readonly ok: false;
    readonly error: {
        readonly code: "editor.config-invalid";
        readonly reason?: Readonly<Record<string, unknown>>;
        readonly errors: readonly DesignError[];
    };
};
export interface TelemetryEvent {
    readonly command: string;
    readonly outcome: string;
    readonly durationMs: number;
    readonly reason?: TelemetryReason;
    readonly discardedDirty?: boolean;
}
export type TelemetryReason = CommandErrorCodeByCommand[EditorCommand] | EditorErrorCode | MigrationError["code"] | PresetError["code"] | "logout" | "revocation" | "shutdown";
export interface EditorInitError {
    readonly code: "publication.unauthorized" | "schema.unsupported-version" | "editor.load-failed" | "editor.preferences-invalid" | "editor.config-invalid";
    readonly reason: Readonly<Record<string, unknown>>;
}
export interface PublishedSnapshot {
    readonly revision: number;
    readonly config: DesignConfig;
    readonly resolution: DesignResolution | readonly DesignError[];
}
export interface EditorState {
    readonly loaded: true;
    readonly origin: "draft" | "head" | "empty";
    readonly head: number | null;
    readonly draft: {
        readonly draftVersion: number;
        readonly open: boolean;
    } | null;
    readonly config: DesignConfig | null;
    readonly baseline: DesignConfig | null;
    readonly resolution: DesignResolution | readonly DesignError[] | null;
    readonly published: PublishedSnapshot | null;
    readonly dirty: boolean;
    readonly localRevision: number;
    readonly canUndo: boolean;
    readonly canRedo: boolean;
}
export type CommandCommonErrorCode = "schema.invalid" | "editor.invalid-command" | "editor.session-expired" | "editor.action-disabled" | "editor.infrastructure-failed" | "publication.unauthorized" | "publication.invalid" | "publication.context-mismatch";
export type CommandConfirmationErrorCode = "editor.confirmation-required" | "editor.confirmation-stale" | "editor.confirmation-expired" | "editor.confirmation-reused";
export type CommandVersionErrorCode = "migration.required" | "schema.unsupported-version";
export type CommandErrorCodeByCommand = {
    readonly "design.options": CommandCommonErrorCode | "editor.config-invalid";
    readonly "design.state": CommandCommonErrorCode;
    readonly "design.compare": CommandCommonErrorCode | CommandVersionErrorCode | "draft.not-found" | "revision.not-found";
    readonly "design.revisions": CommandCommonErrorCode;
    readonly "design.revision": CommandCommonErrorCode | "revision.not-found";
    readonly "design.setIdentity": CommandCommonErrorCode | "editor.config-invalid" | ErrorCode;
    readonly "design.setPattern": CommandCommonErrorCode | "editor.config-invalid" | ErrorCode;
    readonly "design.setControl": CommandCommonErrorCode | "editor.config-invalid" | ErrorCode;
    readonly "design.setSection": CommandCommonErrorCode | "editor.config-invalid" | ErrorCode;
    readonly "design.reset": CommandCommonErrorCode;
    readonly "design.undo": CommandCommonErrorCode | "editor.nothing-to-undo";
    readonly "design.redo": CommandCommonErrorCode | "editor.nothing-to-redo";
    readonly "design.reload": CommandCommonErrorCode | "editor.unsaved-changes" | CommandVersionErrorCode;
    readonly "design.save": CommandCommonErrorCode | "editor.config-invalid" | "draft.conflict" | CommandVersionErrorCode;
    readonly "design.applyPreset": CommandCommonErrorCode | "editor.unsaved-changes" | "draft.conflict" | "draft.not-found" | CommandVersionErrorCode | CommandConfirmationErrorCode;
    readonly "design.publish": CommandCommonErrorCode | "editor.config-invalid" | "editor.unsaved-changes" | "publication.conflict" | "publication.unchanged" | "draft.not-found" | CommandVersionErrorCode | CommandConfirmationErrorCode;
    readonly "design.restore": CommandCommonErrorCode | "editor.unsaved-changes" | "revision.not-found" | "draft.conflict" | "draft.exists" | CommandVersionErrorCode | CommandConfirmationErrorCode;
    readonly "design.migrate": CommandCommonErrorCode | "editor.unsaved-changes" | "draft.conflict" | "draft.not-found" | MigrationError["code"] | CommandVersionErrorCode | CommandConfirmationErrorCode;
};
export type CommandErrorReason<Code extends string> = Code extends ErrorCode ? DesignError["reason"] : Code extends "publication.unauthorized" ? {
    readonly action: PublicationAction;
} : Code extends "draft.conflict" ? {
    readonly draftVersion: number | null;
    readonly issue?: "unexpected-result";
    readonly changes?: readonly DesignChange[];
} : Code extends "publication.conflict" ? {
    readonly head: number | null;
    readonly draftVersion: number | null;
    readonly published?: readonly DesignChange[];
} : Code extends "draft.not-found" ? Readonly<Record<string, never>> : Code extends "draft.exists" ? {
    readonly draftVersion: number | null;
} : Code extends "revision.not-found" ? {
    readonly revision: number | string;
} : Code extends "publication.unchanged" ? {
    readonly head: number | null;
} : Code extends "editor.unsaved-changes" ? {
    readonly draftVersion?: number | null;
} : Code extends "editor.session-expired" ? {
    readonly writeDelivered: boolean;
} : Code extends "editor.infrastructure-failed" ? {
    readonly source: "policy" | "publication" | "confirmation";
    readonly phase: "authorize" | "read" | "write";
} : Readonly<Record<string, unknown>>;
export interface ConfirmationSummary {
    readonly command: EditorCommand;
    readonly draftVersion: number | null;
    readonly head: number | null;
    readonly changes?: readonly DesignChange[];
    readonly losses?: readonly MigrationLoss[];
    readonly changesError?: {
        readonly code: "migration.required" | "schema.unsupported-version" | "publication.invalid";
        readonly errors?: readonly (DesignError | MigrationError)[];
    };
}
export interface CommandError<C extends EditorCommand> {
    readonly code: CommandErrorCodeByCommand[C];
    readonly reason?: CommandErrorReason<CommandErrorCodeByCommand[C]>;
    readonly errors?: readonly (DesignError | MigrationError | PresetError)[];
    readonly confirmation?: string;
    readonly summary?: ConfirmationSummary;
}
export interface CommandPayloads {
    readonly "design.options": DesignOptions;
    readonly "design.state": EditorState;
    readonly "design.compare": readonly DesignChange[];
    readonly "design.revisions": readonly import("../publication/types.ts").RevisionSummary[];
    readonly "design.revision": import("../publication/types.ts").DesignRevision;
    readonly "design.setIdentity": EditorState;
    readonly "design.setPattern": EditorState;
    readonly "design.setControl": EditorState;
    readonly "design.setSection": EditorState;
    readonly "design.reset": EditorState;
    readonly "design.undo": EditorState;
    readonly "design.redo": EditorState;
    readonly "design.reload": EditorState;
    readonly "design.save": EditorState;
    readonly "design.applyPreset": EditorState;
    readonly "design.publish": EditorState;
    readonly "design.restore": EditorState;
    readonly "design.migrate": EditorState;
}
export type CommandResultFor<C extends EditorCommand> = {
    readonly ok: true;
    readonly command: C;
    readonly value: CommandPayloads[C];
} | {
    readonly ok: false;
    readonly command: C;
    readonly error: CommandError<C>;
};
export type CommandResult = {
    readonly [C in EditorCommand]: CommandResultFor<C>;
}[EditorCommand];
export type UnknownCommandResult = {
    readonly ok: false;
    readonly command: string;
    readonly error: {
        readonly code: "editor.invalid-command";
        readonly reason: {
            readonly reason: "unknown-command";
        };
    };
};
export type ExecuteResult = CommandResult | UnknownCommandResult;
export type LeaveIntent = "navigate" | "reload" | "switch-session" | "close" | "dispose";
export type LeaveResult = {
    readonly status: "allowed";
} | {
    readonly status: "confirmation-required";
    readonly confirmation: string;
    readonly state: {
        readonly intent: LeaveIntent;
        readonly dirty: boolean;
        readonly draftVersion: number | null;
        readonly changes: readonly DesignChange[];
    };
} | {
    readonly status: "cancelled";
} | {
    readonly status: "stale";
} | {
    readonly status: "expired";
    readonly reason: {
        readonly writeDelivered: boolean;
    };
};
export interface LeaveRequest {
    intent: LeaveIntent;
    decision?: "cancel" | {
        readonly confirmation: string;
    };
}
export interface ConfirmationStore {
    consume(key: string, input: {
        readonly expiresAt: Date;
        readonly now: Date;
    }): Promise<boolean>;
}
export interface EditorSessionPorts {
    readonly publication: DesignPublication;
    readonly policy: PublicationPolicy;
    readonly clock: Clock;
    readonly context: DesignContext;
    readonly actor: string;
    readonly sessionId: string;
    readonly capabilities: HostCapabilities;
    readonly manifest: DesignManifest;
    readonly presets?: PresetRegistry;
    readonly migrations?: MigrationRegistry;
    readonly labels?: HostManifestLabels;
    readonly preferences?: {
        readonly host?: unknown;
        readonly organization?: unknown;
        readonly user?: unknown;
        readonly lockedOptions?: readonly EditorPreferenceKey[];
        readonly catalogs?: Readonly<Record<string, Partial<EditorMessages>>>;
        readonly systemReducedMotion?: boolean;
        readonly inheritedTheme?: "light" | "dark";
        readonly persistUser?: (user: Partial<UserPreferenceValues>) => void | Promise<void>;
    };
    readonly tools?: {
        readonly enabled?: readonly DesignToolName[];
        readonly sensitive?: {
            readonly publish?: boolean;
            readonly restoreReplace?: boolean;
            readonly migrationLosses?: boolean;
            readonly presetReplace?: boolean;
        };
    };
    readonly confirmation?: {
        readonly mode: "session" | "hmac";
        readonly secret?: string;
        readonly ttlMs?: number;
        readonly store?: ConfirmationStore;
    };
    readonly initialConfig?: unknown;
    readonly telemetry?: (event: TelemetryReasonEvent) => void;
}
export type TelemetryReasonEvent = TelemetryEvent;
export type EditorSessionListener = (snapshot: {
    readonly state: EditorState;
    readonly preferences: ResolvedEditorPreferences;
}) => void;
export interface EditorSession {
    /** Frozen manifest captured when the session was created; optional for older host proxies. */
    readonly manifest?: DesignManifest;
    execute(command: string, input: unknown, envelope?: CommandEnvelope): Promise<ExecuteResult>;
    state(): EditorState;
    preferences(): ResolvedEditorPreferences;
    updatePreferences(patch: UserPreferencePatch): Promise<PreferencesResult>;
    updateSystemReducedMotion(reduced: boolean): Promise<PreferencesResult>;
    updateInheritedTheme(theme: "light" | "dark" | null): Promise<PreferencesResult>;
    toolCatalog(): ToolCatalog;
    requestLeave(request: LeaveRequest): Promise<LeaveResult>;
    dispose(options?: {
        readonly confirmation?: string;
    }): Promise<LeaveResult>;
    dispose(options: {
        readonly forced: true;
        readonly reason: "logout" | "revocation" | "shutdown";
    }): void;
    subscribe(listener: EditorSessionListener): () => void;
}
