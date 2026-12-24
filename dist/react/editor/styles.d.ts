import type { DesignError, DesignResolution } from "../../core/types.ts";
export interface EditorStyleInput {
    readonly scope: string;
    readonly theme: "light" | "dark" | "system";
    readonly motion: "full" | "reduced";
    readonly panel: "start" | "end";
    readonly resolution: DesignResolution | readonly DesignError[] | null;
}
/** Scoped stylesheet of the editor: host tokens from the published admin revision, or an AA neutral fallback. */
/** Stable CSS scope name for one published revision (or the neutral fallback), independent of React render ids. */
export declare function editorScopeFor(resolution: EditorStyleInput["resolution"]): string;
export declare function editorCss(input: EditorStyleInput): string;
export declare function publisherErrorText(resolution: DesignResolution | readonly DesignError[] | null): boolean;
