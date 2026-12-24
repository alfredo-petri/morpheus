import type { DesignChange, DesignConfig, DesignContext, DesignError, DesignInput, DesignManifest, DesignResolution, HostCapabilities, MigrationError } from "../core/types.ts";
import type { Clock, DesignPublication, PublicationErrorCode, PublicationPolicy } from "../publication/types.ts";
import type { PreviewAction, PreviewConnectStatus, PreviewError, PreviewTarget } from "./types.ts";
/** Session of the preview origin, verified by the host on the server. Nothing here comes from the client. */
export interface VerifiedPreviewSession {
    readonly sessionId: string;
    readonly actor: string;
    readonly context: DesignContext;
    /** Editor origin bound to the session; one of `allowedEditorOrigins`. */
    readonly editorOrigin: string;
    readonly locale: string;
    /** Locales with a complete effective catalog, the same set as in the editor. */
    readonly availableLocales: readonly string[];
    readonly previewTheme: "light" | "dark" | "system";
    readonly previewMotion: "full" | "reduced";
}
export type PreviewSessionResolution = {
    readonly status: "valid";
    readonly session: VerifiedPreviewSession;
} | {
    readonly status: "expired";
} | {
    readonly status: "denied";
};
export type PreviewRead = "draft" | "published";
/** Preview policy port, denied by default: only `allowed: true` authorizes. */
export interface PreviewPolicy {
    authorize(request: {
        readonly action: PreviewAction;
        readonly session: VerifiedPreviewSession;
        readonly target: PreviewTarget;
        readonly reads: readonly PreviewRead[];
        readonly compare: boolean;
    }): Promise<{
        readonly allowed: boolean;
    }>;
}
export interface PreviewCsrf {
    /** The token must belong to the organization, surface, actor and session ID of `session`, all four. */
    verify(request: {
        readonly token: string;
        readonly session: VerifiedPreviewSession;
    }): Promise<boolean>;
}
/** Trusted route of the host. GET and POST of one path are two routes. */
export interface PreviewRoute {
    readonly path: string;
    readonly method: "GET" | "POST";
    /** Organization and surface this route serves; the session must have the same. */
    readonly context: DesignContext;
    readonly target: PreviewTarget;
    /** A draft route that also needs the published head. */
    readonly needsPublishedBase: boolean;
    /** Also compares the published head with the stored draft. */
    readonly compare: boolean;
}
export interface PreviewStructuralBody {
    /** Working configuration parsed by the host from the form field; only on draft routes. */
    readonly config?: unknown;
    readonly locale?: string;
    readonly theme?: "light" | "dark" | "system";
    readonly motion?: "full" | "reduced";
    /** Correlation of the submission. Required in a POST; it authorizes nothing. */
    readonly nonce?: string;
}
export interface PreviewServerRequest {
    readonly method: "GET" | "POST";
    /** `Origin` header. May be missing only in a GET. */
    readonly origin?: string;
    readonly path: string;
    /** Path and query exactly as received. */
    readonly rawUrl: string;
    readonly body?: PreviewStructuralBody;
    readonly csrfToken?: string;
    /** Opaque credential the host took from the request (cookie or header). Only `verifySession` sees it. */
    readonly credential?: unknown;
}
export interface PreviewReadPlan {
    readonly target: PreviewTarget;
    readonly reads: readonly PreviewRead[];
    readonly compare: boolean;
}
export type PreviewAuthResult = {
    readonly ok: true;
    readonly session: VerifiedPreviewSession;
    readonly method: "GET" | "POST";
    readonly target: PreviewTarget;
    readonly reads: readonly PreviewRead[];
    readonly compare: boolean;
    /** The only origin allowed to frame the answer and to receive its messages. */
    readonly embedOrigin: string;
    readonly locale: string;
    readonly explicitLocale: boolean;
    readonly theme: "light" | "dark" | "system";
    readonly motion: "full" | "reduced";
    /** Validated correlation to pass to `renderPreviewBootstrap`. */
    readonly resultNonce: string;
    readonly body: PreviewStructuralBody | undefined;
} | {
    readonly ok: false;
    readonly error: PreviewError;
    /** `null` when the correlation itself is invalid: answer without a bootstrap. */
    readonly resultNonce: string | null;
    /** `null` before the session when several editors are allowed: answer without a bootstrap. */
    readonly embedOrigin: string | null;
};
/** Opaque, single-use authorization issued by this module instance. */
export type PreviewAuthorization = Extract<PreviewAuthResult, {
    ok: true;
}>;
export interface PreviewServerDeps {
    /** HTTPS origin of the preview, on another host than every editor. */
    readonly previewOrigin: string;
    readonly allowedEditorOrigins: readonly string[];
    /** Registrable domain shared by the preview and the editors, declared by the host. */
    readonly registrableDomain: string;
    /** Only accepts a `.localhost` registrable domain; it does not prove that a browser sees one site. */
    readonly development?: boolean;
    readonly clock: Clock;
    /** Life of an authorization, at most and by default 30000 ms. */
    readonly authorizationTtlMs?: number;
    /** Path segments that name a locale; they are refused because the locale only travels in a POST. */
    readonly localePathPrefixes: readonly string[];
    readonly routes: readonly PreviewRoute[];
    verifySession(request: PreviewServerRequest & {
        readonly expectedContext: DesignContext;
    }): Promise<PreviewSessionResolution>;
    readonly csrf: PreviewCsrf;
    readonly policy: PreviewPolicy;
    readonly publicationPolicy: Pick<PublicationPolicy, "authorize">;
}
export interface PreviewLocaleStore {
    /** Keep the locale under the whole key, never under the session ID alone. */
    saveLocale(input: {
        readonly key: {
            readonly organization: string;
            readonly surface: string;
            readonly actor: string;
            readonly sessionId: string;
        };
        readonly locale: string;
    }): Promise<void>;
}
/** Service errors of the comparison. They never appear as `PreviewError`. */
export type PreviewComparisonErrorCode = Extract<PublicationErrorCode, "migration.required" | "schema.unsupported-version" | "publication.invalid" | "revision.not-found" | "draft.not-found">;
export interface PreviewComparisonError {
    readonly code: PreviewComparisonErrorCode;
    readonly reason?: Readonly<Record<string, unknown>>;
    readonly errors?: readonly (DesignError | MigrationError)[];
}
export type PreviewComparisonResult = {
    readonly ok: true;
    readonly changes: readonly DesignChange[];
} | {
    readonly ok: false;
    readonly error: PreviewComparisonError;
} | null;
export type PreviewLoadResult = {
    readonly ok: true;
    readonly value: {
        readonly target: PreviewTarget;
        readonly reads: readonly PreviewRead[];
        readonly compare: boolean;
        /** `null` when the route does not compare. */
        readonly comparison: PreviewComparisonResult;
        readonly locale: string;
        readonly theme: "light" | "dark" | "system";
        readonly motion: "full" | "reduced";
        readonly config: DesignConfig;
        readonly resolution: DesignResolution;
    };
} | {
    readonly ok: false;
    readonly error: PreviewError;
};
/** Reads a trusted route needs. No client data chooses, adds or removes one. */
export declare function planPreviewReads(route: PreviewRoute): PreviewReadPlan;
/** Locale of a POST, checked against the catalogs of the session. */
export declare function validatePreviewLocale(input: {
    readonly session: Pick<VerifiedPreviewSession, "locale" | "availableLocales">;
    readonly locale?: string;
}): {
    readonly ok: true;
    readonly locale: string;
} | {
    readonly ok: false;
    readonly error: PreviewError;
};
/** Resolves a candidate configuration against the verified context. */
export declare function validatePreviewConfig(input: Omit<DesignInput, "context"> & {
    readonly context: DesignContext;
}): {
    readonly ok: true;
    readonly value: DesignResolution;
} | {
    readonly ok: false;
    readonly error: PreviewError;
};
/**
 * Validates the host configuration and returns the authorizer of preview requests. It never reads
 * designs: pass its result to `loadPreview`.
 */
export declare function createPreviewServer(deps: PreviewServerDeps): {
    authorize(request: PreviewServerRequest): Promise<PreviewAuthResult>;
};
/** Same as `createPreviewServer(deps).authorize(request)`. */
export declare function authorizePreviewRequest(deps: PreviewServerDeps, request: PreviewServerRequest): Promise<PreviewAuthResult>;
/**
 * Compares two snapshots already read, published to draft, as `compare` of the publication service
 * does. One exception: with both missing it reports the draft, while the service reports the head.
 */
export declare function compareLoadedPreviewConfigs(input: {
    readonly working: DesignConfig | null;
    readonly published: DesignConfig | null;
    readonly context: DesignContext;
    readonly manifest: DesignManifest;
}): Exclude<PreviewComparisonResult, null>;
/**
 * Consumes an authorization, asks the policies again, reads exactly its plan once and returns the
 * validated design to render. It never saves or publishes; only an explicit locale is stored.
 */
export declare function loadPreview(auth: PreviewAuthorization, deps: {
    readonly publication: DesignPublication;
    readonly policy: PreviewPolicy;
    readonly publicationPolicy: Pick<PublicationPolicy, "authorize">;
    readonly capabilities: HostCapabilities;
    readonly manifest: DesignManifest;
    readonly localeStore: PreviewLocaleStore;
    readonly clock: Clock;
}): Promise<PreviewLoadResult>;
/**
 * The inline script that hands the correlation and the status to `connectPreview`. Put it in the
 * page before the client script; it is the only place of the document with the correlation.
 */
export declare function renderPreviewBootstrap(input: {
    readonly resultNonce: string;
    readonly status: PreviewConnectStatus;
    readonly cspNonce: string;
}): string;
