export declare const PREVIEW_ACTIONS: readonly ["preview.render"];
/** Action of the preview policy; `PUBLICATION_ACTIONS` does not include it. */
export type PreviewAction = (typeof PREVIEW_ACTIONS)[number];
export declare const PREVIEW_ERROR_CODES: readonly ["preview.origin-rejected", "preview.session-invalid", "preview.csrf-invalid", "preview.unauthorized", "preview.invalid-authorization", "preview.read-denied", "preview.compare-denied", "preview.locale-unavailable", "preview.config-invalid", "preview.snapshot-invalid", "preview.draft-not-found", "preview.published-not-found", "preview.superseded", "preview.timeout", "preview.disposed"];
export type PreviewErrorCode = (typeof PREVIEW_ERROR_CODES)[number];
export interface PreviewError {
    readonly code: PreviewErrorCode;
    /** Structured detail. Never echoes input, credentials or exception messages. */
    readonly reason?: Readonly<Record<string, unknown>>;
}
/** The only error that exists just in the preview page: it has no valid bootstrap to answer with. */
export type PreviewClientErrorCode = "preview.bootstrap-invalid";
export type PreviewConnectStatus = "ready" | {
    readonly error: {
        readonly code: PreviewErrorCode;
    };
};
export type PreviewTarget = {
    readonly kind: "draft";
} | {
    readonly kind: "published";
};
export declare const PREVIEW_PROTOCOL: 1;
export type PreviewVariables = Readonly<Record<`--morpheus-${string}`, string>>;
export type PreviewRangeControls = Readonly<Record<`--morpheus-control-${string}`, string>>;
/** Visual change sent by the editor after the first paint. Never structure, configuration or locale. */
export interface PreviewUpdate {
    /** `system` stays `system`; the page resolves it with `prefers-color-scheme`. */
    readonly theme: "light" | "dark" | "system";
    /** The page still reduces motion when `prefers-reduced-motion` asks for it. */
    readonly motion: "full" | "reduced";
    /** The four maps of `toCssVariables` without `--morpheus-control-*`. */
    readonly variables: {
        readonly light: {
            readonly full: PreviewVariables;
            readonly reduced: PreviewVariables;
        };
        readonly dark: {
            readonly full: PreviewVariables;
            readonly reduced: PreviewVariables;
        };
    };
    /** The `--morpheus-control-*` values of the same maps. */
    readonly rangeControls: PreviewRangeControls;
}
export interface PreviewNavigateTarget {
    /** One of the binding's `previewPaths`. */
    readonly path: string;
}
/** Host data for the preview. It stays in the editor document and never reaches the iframe. */
export interface EditorPreviewBinding {
    readonly editorOrigin: string;
    readonly previewOrigin: string;
    readonly previewPaths: readonly string[];
    /** Target of each available route, keyed `"GET /path"` or `"POST /path"`. */
    readonly routeTargets: Readonly<Record<string, PreviewTarget>>;
    readonly csrf: {
        readonly field: string;
        readonly token: string;
    };
    readonly initial: {
        readonly path: string;
        readonly target: PreviewTarget;
    };
}
export type PreviewMessage = {
    readonly type: "morpheus:ready";
    readonly protocol: 1;
    readonly nonce: string;
} | {
    readonly type: "morpheus:error";
    readonly protocol: 1;
    readonly nonce: string;
    readonly code: PreviewErrorCode;
    readonly reason?: Readonly<Record<string, unknown>>;
} | {
    readonly type: "morpheus:focus-editor";
    readonly protocol: 1;
    readonly nonce: string;
} | {
    readonly type: "morpheus:update";
    readonly protocol: 1;
    readonly update: PreviewUpdate;
};
