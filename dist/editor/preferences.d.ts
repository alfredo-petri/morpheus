import { type EditorMessages } from "./messages.ts";
import type { EditorPreferenceKey, HostManifestLabels, PreferencesResult, UserPreferenceValues } from "./types.ts";
export interface PreferenceCatalogInput {
    readonly catalogs?: Readonly<Record<string, Partial<EditorMessages>>>;
}
/** Effective catalogs: built-ins plus host additions completed from the base catalog. */
export declare function buildCatalogs(base: EditorMessages, added: Readonly<Record<string, Partial<EditorMessages>>>, onMissing?: (missing: readonly string[]) => void): Readonly<Record<string, EditorMessages>>;
export interface ResolvePreferencesInput {
    readonly host: unknown;
    readonly organization?: unknown;
    readonly user?: unknown;
    readonly lockedOptions?: readonly EditorPreferenceKey[];
    readonly catalogs?: Readonly<Record<string, Partial<EditorMessages>>>;
    readonly systemReducedMotion?: boolean;
    readonly inheritedTheme?: "light" | "dark";
    readonly labels?: HostManifestLabels;
}
/**
 * Pure preference resolver: guarantees first, then host, organization and user. Invalid
 * organization and user layers are discarded whole with a diagnostic; an invalid host layer
 * rejects the resolution. No DOM, storage or matchMedia.
 */
export declare function resolveEditorPreferences(input: ResolvePreferencesInput): PreferencesResult;
/** Validated explicit user-layer keys, or empty when the layer is structurally invalid (discarded whole). */
export declare function extractValidUserLayer(raw: unknown, lockedOptions: readonly EditorPreferenceKey[]): Partial<UserPreferenceValues>;
/** Exported for the session's queue validation of one user patch. */
export declare function validateUserPatch(patch: unknown, context: {
    readonly host: unknown;
    readonly organization?: unknown;
    readonly user?: unknown;
    readonly lockedOptions?: readonly EditorPreferenceKey[];
    readonly catalogs?: Readonly<Record<string, Partial<EditorMessages>>>;
    readonly systemReducedMotion?: boolean;
    readonly inheritedTheme?: "light" | "dark";
    readonly labels?: HostManifestLabels;
}): {
    readonly ok: true;
    readonly patch: Partial<UserPreferenceValues>;
    readonly user: Partial<UserPreferenceValues>;
} | {
    readonly ok: false;
    readonly option?: EditorPreferenceKey;
    readonly reason: Readonly<Record<string, unknown>>;
};
