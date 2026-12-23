import { type EditorMessages } from "./messages.ts";
import type { EditorPreferenceKey, HostManifestLabels, PreferencesResult, ResolvedEditorPreferences, UserPreferenceValues } from "./types.ts";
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
 * organization and user layers are discarded whole with a diagnostic, except for locked keys in
 * either layer, which are ignored one by one with a diagnostic; an invalid host layer rejects the
 * resolution. No DOM, storage or matchMedia.
 */
export declare function resolveEditorPreferences(input: ResolvePreferencesInput): PreferencesResult;
/**
 * User layer of a new session: every unlocked key with its resolved value, then the keys the user
 * chose, even when they resolved to a fallback. A structurally invalid layer is discarded whole.
 */
export declare function initialUserLayer(raw: unknown, resolved: ResolvedEditorPreferences): Partial<UserPreferenceValues>;
export type UserPatchResult = {
    readonly ok: true;
    readonly patch: Partial<UserPreferenceValues>;
} | {
    readonly ok: false;
    readonly option?: EditorPreferenceKey;
    readonly reason: Readonly<Record<string, unknown>>;
};
/** Validates one user patch against the user scope and the locked options. */
export declare function parseUserPatch(patch: unknown, locked: readonly EditorPreferenceKey[]): UserPatchResult;
