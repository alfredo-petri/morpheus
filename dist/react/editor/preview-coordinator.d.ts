import type { EditorPreviewBinding, PreviewError, PreviewTarget, PreviewUpdate } from "../../preview/index.ts";
import type { PreviewHost } from "../../preview/client.ts";
import { type PreviewMode } from "./preview-paths.ts";
/** Explicit states of the editor/preview synchronisation. */
export type PreviewSyncStatus = "loading" | "ready" | "navigating" | "submitting" | "stale" | "closed";
export interface PreviewSyncTarget {
    readonly mode: PreviewMode;
    readonly path: string;
    readonly target: PreviewTarget;
}
export interface PreviewCoordinatorSnapshot {
    readonly status: PreviewSyncStatus;
    readonly desiredMode: PreviewMode;
    readonly desiredPath: string;
    readonly desiredTarget: PreviewTarget;
    readonly confirmedMode: PreviewMode | null;
    readonly confirmedPath: string | null;
    readonly confirmedTarget: PreviewTarget | null;
    readonly error: PreviewError | null;
    readonly hostId: number;
}
export interface PreviewCoordinatorEnvironment {
    /** Structural signature of the current working configuration. */
    readonly structuralSignature: () => string;
    /** Signature of the current working locale (a locale change POSTs even on a published target). */
    readonly localeSignature: () => string;
    /** Signature of the published revision and preview theme/motion (changes POST on a published target). */
    readonly publishedSignature: () => string;
    /** True when the initial draft document must be synchronised automatically (empty or dirty session). */
    readonly needsInitialSubmit: () => boolean;
    /** True when the user preference asks to navigate to the published target after the first ready. */
    readonly preferPublishedOnReady: () => boolean;
    readonly onFocusEditor: () => void;
}
/** Attachment surface consumed by `PreviewFrame` through the internal React context. */
export interface PreviewCoordinatorAttachment {
    attachHost(host: PreviewHost, binding: EditorPreviewBinding): void;
    detachHost(host: PreviewHost): void;
    hostReady(host: PreviewHost): void;
    hostError(host: PreviewHost, error: PreviewError): void;
    hostFocusEditor(host: PreviewHost): void;
}
/**
 * Single internal coordinator for DesignEditor, PreviewFrame and PreviewHost. It owns the host
 * identity, the separate desired and confirmed targets, the six explicit states, one pending host
 * operation at a time and discarding of responses or callbacks from older hosts or operations.
 */
export declare class PreviewCoordinator implements PreviewCoordinatorAttachment {
    private readonly environment;
    private readonly listeners;
    private host;
    private hostId;
    private operationSeq;
    private active;
    private binding;
    private status;
    private desired;
    private confirmed;
    private confirmedSignature;
    private confirmedLocale;
    private confirmedPublished;
    private needsResync;
    private error;
    private pendingResync;
    private initialErrorHandled;
    private latestUpdate;
    private snapshot;
    constructor(options: {
        readonly initialBinding: EditorPreviewBinding | null;
        readonly structuralSignature: () => string;
        readonly localeSignature?: () => string;
        readonly publishedSignature?: () => string;
        readonly needsInitialSubmit: () => boolean;
        readonly preferPublishedOnReady: () => boolean;
        readonly onFocusEditor: () => void;
    });
    readonly subscribe: (listener: () => void) => (() => void);
    readonly getSnapshot: () => PreviewCoordinatorSnapshot;
    private buildSnapshot;
    private notify;
    attachHost(host: PreviewHost, binding: EditorPreviewBinding): void;
    detachHost(host: PreviewHost): void;
    updateVisual(update: PreviewUpdate | null): void;
    hostReady(host: PreviewHost): void;
    hostError(host: PreviewHost, error: PreviewError): void;
    hostFocusEditor(host: PreviewHost): void;
    requestTarget(value: string): boolean;
    /** Called when the working configuration changes; submits structural changes serially. */
    sync(): void;
    private reconcile;
    private beginResync;
    private isCurrent;
    private startOperation;
    private finishOperation;
    private failOperation;
}
/** Internal context shared with PreviewFrame; never a public editor prop or export. */
export declare const PreviewCoordinatorContext: import("react").Context<PreviewCoordinatorAttachment | null>;
