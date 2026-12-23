import type { DesignChange, DesignConfig, DesignContext, DesignError, DesignManifest, HostCapabilities, MigrationError, PresetError, PresetInput, PresetRegistry, Surface } from "../core/types.ts";
/** Immutable snapshot of a published configuration. Numbers start at 1 per organization and surface. */
export interface DesignRevision {
    readonly context: DesignContext;
    readonly number: number;
    readonly previous: number | null;
    readonly config: DesignConfig;
    /** ISO 8601 UTC instant from the host clock. */
    readonly publishedAt: string;
    /** Opaque ID of the publishing actor, as passed by the host. */
    readonly actor: string;
    readonly restoredFrom: number | null;
}
export type RevisionSummary = Omit<DesignRevision, "config">;
/** A revision to append; the repository adds the context it was called with. */
export type NewRevision = Omit<DesignRevision, "context">;
export type DraftOrigin = "edit" | "preset" | "restore" | "migration";
/** The single draft of an organization and surface. Never served to the site. */
export interface DesignDraft {
    readonly context: DesignContext;
    readonly config: DesignConfig;
    /** Head revision when the draft was started; `null` before the first publication. */
    readonly base: number | null;
    /** Optimistic counter; grows with every write, including the close on publication. Never resets. */
    readonly draftVersion: number;
    /** `closed` after publication: content equals the revision `base`. */
    readonly state: "open" | "closed";
    readonly origin: DraftOrigin;
    readonly restoredFrom: number | null;
}
export type DraftData = Omit<DesignDraft, "context" | "draftVersion">;
export interface WriteConflict {
    readonly head: number | null;
    readonly draftVersion: number | null;
}
export type WriteResult<T> = {
    readonly ok: true;
    readonly value: T;
} | {
    readonly ok: false;
    readonly conflict: WriteConflict;
};
export interface EventKey {
    readonly organization: string;
    readonly surface: Surface;
    readonly revision: number;
}
/** Emitted once per confirmed publication; delivered at least once. Deduplicate by organization, surface and revision. */
export interface DesignRevisionPublished extends EventKey {
    readonly type: "DesignRevisionPublished";
    readonly previous: number | null;
    readonly restoredFrom: number | null;
    readonly publishedAt: string;
}
/**
 * Storage port. `saveDraft` and `commitPublication` must be atomic compare-and-set operations per
 * organization and surface, including the first write (`null`). Values returned must be copies.
 */
export interface DesignRepository {
    head(context: DesignContext): Promise<DesignRevision | null>;
    revision(context: DesignContext, number: number): Promise<DesignRevision | null>;
    /** Newest first, numbers below `before` when given. */
    revisions(context: DesignContext, page: {
        readonly before?: number;
        readonly limit: number;
    }): Promise<readonly RevisionSummary[]>;
    draft(context: DesignContext): Promise<DesignDraft | null>;
    /** Writes only if the current `draftVersion` is `expected.draftVersion` (`null`: no draft yet), then increments it. */
    saveDraft(context: DesignContext, draft: DraftData, expected: {
        readonly draftVersion: number | null;
    }): Promise<WriteResult<DesignDraft>>;
    /**
     * In one atomic step: checks the head and the draft version, requires `revision.number` to be the
     * head plus one, appends the revision, closes the draft (version + 1, base = the new revision) and
     * stores the event as pending.
     */
    commitPublication(context: DesignContext, commit: {
        readonly expectedHead: number | null;
        readonly expectedDraftVersion: number;
        readonly revision: NewRevision;
        readonly event: DesignRevisionPublished;
    }): Promise<WriteResult<DesignRevision>>;
    /** Pending events of every organization and surface, oldest first. Host infrastructure only. */
    pendingEvents(page: {
        readonly limit: number;
    }): Promise<readonly DesignRevisionPublished[]>;
    /** Idempotent. */
    markDelivered(key: EventKey): Promise<void>;
}
export declare const PUBLICATION_ACTIONS: readonly ["published.read", "revision.read", "revision.list", "draft.read", "draft.write", "preset.apply", "publish", "restore", "compare"];
export type PublicationAction = (typeof PUBLICATION_ACTIONS)[number];
/** Authorization port, asked on every call before any data is read. */
export interface PublicationPolicy {
    authorize(request: {
        readonly action: PublicationAction;
        readonly context: DesignContext;
        readonly actor: string;
    }): Promise<{
        readonly allowed: boolean;
    }>;
}
export interface Clock {
    now(): Date;
}
/** Resolving means delivered; rejecting leaves the event pending for `relayEvents`. */
export interface DesignEventSink {
    deliver(event: DesignRevisionPublished): Promise<void>;
}
export declare const PUBLICATION_ERROR_CODES: readonly ["publication.unauthorized", "publication.conflict", "publication.invalid", "publication.unchanged", "publication.context-mismatch", "draft.conflict", "draft.not-found", "draft.exists", "revision.not-found", "migration.required", "schema.unsupported-version"];
export type PublicationErrorCode = (typeof PUBLICATION_ERROR_CODES)[number];
export interface PublicationError {
    readonly code: PublicationErrorCode;
    /** Structured detail: numbers, IDs and, for conflicts, the changes the actor may read. */
    readonly reason: Readonly<Record<string, unknown>>;
    /** Validation, preset or migration errors behind `publication.invalid`, `migration.required` or `schema.unsupported-version`. */
    readonly errors?: readonly (DesignError | MigrationError | PresetError)[];
}
export type PublicationResult<T> = {
    readonly ok: true;
    readonly value: T;
} | {
    readonly ok: false;
    readonly error: PublicationError;
};
export interface PublicationPorts {
    readonly repository: DesignRepository;
    readonly policy: PublicationPolicy;
    readonly clock: Clock;
    readonly events: DesignEventSink;
    readonly manifest: DesignManifest;
    /** Host preset registry for `applyPreset`. */
    readonly presets?: PresetRegistry;
}
export interface SessionRequest {
    /** Trusted organization and surface from the host session. */
    readonly context: DesignContext;
    /** Opaque ID interpreted only by the policy. */
    readonly actor: string;
}
export type RevisionRef = "draft" | "head" | number;
export interface DesignPublication {
    published(request: SessionRequest): Promise<PublicationResult<DesignRevision | null>>;
    revision(request: SessionRequest & {
        readonly number: number;
    }): Promise<PublicationResult<DesignRevision>>;
    revisions(request: SessionRequest & {
        readonly before?: number;
        readonly limit: number;
    }): Promise<PublicationResult<readonly RevisionSummary[]>>;
    draft(request: SessionRequest): Promise<PublicationResult<DesignDraft | null>>;
    saveDraft(request: SessionRequest & {
        readonly config: unknown;
        readonly expectedDraftVersion: number | null;
        readonly origin?: "edit" | "migration";
    }): Promise<PublicationResult<DesignDraft>>;
    applyPreset(request: SessionRequest & {
        readonly capabilities: HostCapabilities;
        readonly preset: PresetInput["preset"];
        readonly mode: PresetInput["mode"];
        readonly expectedDraftVersion: number | null;
        /**
         * Result of the preset that the caller already computed and the actor confirmed. It is validated
         * and written as given, without reading the registry again. Trusted host code only: never take it
         * from a request, because `preset.apply` is the only permission asked.
         */
        readonly result?: DesignConfig;
    }): Promise<PublicationResult<DesignDraft>>;
    publish(request: SessionRequest & {
        readonly capabilities: HostCapabilities;
        readonly expectedHead: number | null;
        readonly expectedDraftVersion: number;
    }): Promise<PublicationResult<{
        readonly revision: DesignRevision;
        readonly delivery: "delivered" | "pending";
    }>>;
    restore(request: SessionRequest & {
        readonly revision: number;
        readonly expectedDraftVersion: number | null;
        /** Confirms discarding an open draft. */
        readonly replace?: true;
    }): Promise<PublicationResult<DesignDraft>>;
    compare(request: SessionRequest & {
        readonly from: RevisionRef;
        readonly to: RevisionRef;
    }): Promise<PublicationResult<readonly DesignChange[]>>;
    /**
     * Host infrastructure only (worker, schedule or start-up): delivers pending events of every
     * organization and surface. Takes no actor and asks no policy; never expose it to user sessions.
     */
    relayEvents(request: {
        readonly limit: number;
    }): Promise<{
        readonly delivered: number;
        readonly pending: number;
    }>;
}
