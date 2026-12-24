import type { EditorPreviewBinding, PreviewClientErrorCode, PreviewError, PreviewNavigateTarget, PreviewRangeControls, PreviewUpdate, PreviewVariables } from "./types.ts";
/** Every submission resolves; none rejects. */
export type PreviewSubmitResult = {
    readonly ok: true;
} | {
    readonly ok: false;
    readonly error: PreviewError;
};
export interface PreviewHostCallbacks {
    /** A document answered its load or submission. */
    readonly onReady?: () => void;
    /** Error page, runtime error, initial timeout or a document brought back by the browser history. */
    readonly onError?: (error: PreviewError) => void;
    readonly onFocusEditor?: () => void;
}
export interface PreviewHost {
    /** Iframe URL of the armed load. Throws before `beginExternalLoad`. */
    url(): string;
    /** Sends a visual change, or keeps the last one until the current draft document can take it. */
    update(update: PreviewUpdate): void;
    /** Submits the working values to another allowed path. */
    navigate(target: PreviewNavigateTarget, options?: {
        readonly locale?: string;
    }): Promise<PreviewSubmitResult>;
    /** Submits the working values to the current path. Never saves. */
    submitStructural(options?: {
        readonly locale?: string;
    }): Promise<PreviewSubmitResult>;
    /** Arms a new random correlation. Call it before every `src` change or reload. */
    beginExternalLoad(correlationId: string): void;
    dispose(): void;
}
export interface PreviewFrameOptions {
    readonly binding: EditorPreviewBinding;
    /** Localized, accessible title of the iframe. */
    readonly title: string;
    readonly widths?: readonly number[];
    readonly initialWidth: number;
    readonly onWidthChange?: (width: number) => void;
    readonly callbacks?: PreviewHostCallbacks;
}
export interface PreviewHostFrame {
    /** `name` of the iframe, the target of the submission form. */
    readonly name: string;
    postMessage(message: unknown, targetOrigin: string): void;
    readonly contentWindow: Window | null;
}
export interface PreviewHostOptions {
    readonly document: Document;
    readonly window: Window;
    /** Read at each submission, in the editor document only. */
    readonly getWorkingConfig: () => unknown;
    readonly getWorkingLocale: () => string;
    readonly getWorkingTheme: () => "light" | "dark" | "system";
    readonly getWorkingMotion: () => "full" | "reduced";
    /** Wait for an answer, 30000 ms by default. */
    readonly timeoutMs?: number;
    readonly callbacks?: PreviewHostCallbacks;
}
export interface PreviewClientConnection {
    readonly reportError: (error: PreviewError) => void;
    readonly focusEditor: () => void;
    readonly dispose: () => void;
}
/** Visual change after the page chose its theme and motion. */
export interface ResolvedPreviewUpdate {
    readonly theme: "light" | "dark";
    readonly motion: "full" | "reduced";
    readonly variables: PreviewVariables;
    readonly rangeControls: PreviewRangeControls;
}
/** The page has no valid bootstrap, so it cannot answer the editor. */
export declare class PreviewBootstrapError extends Error {
    readonly name = "PreviewBootstrapError";
    readonly code: PreviewClientErrorCode;
    readonly reason?: Readonly<Record<string, unknown>>;
    constructor(reason?: Readonly<Record<string, unknown>>);
}
/**
 * Editor side of the preview. It sends visual changes as messages and everything structural as a
 * form POST from the editor document, and accepts messages only from the exact window, origin and
 * document it is waiting for.
 */
export declare function createPreviewHost(frame: PreviewHostFrame, binding: EditorPreviewBinding, options: PreviewHostOptions): PreviewHost;
/**
 * Page side of the preview. It answers the editor once with the status of the bootstrap and applies
 * the visual changes that pass the allowed lists and the common value validator.
 */
export declare function connectPreview(options: {
    readonly editorOrigin: string;
    readonly allowedVariables: readonly `--morpheus-${string}`[];
    readonly allowedRangeControls: readonly `--morpheus-control-${string}`[];
    readonly apply: (resolved: ResolvedPreviewUpdate) => void;
}): PreviewClientConnection;
