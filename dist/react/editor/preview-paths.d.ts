import type { EditorPreviewBinding, PreviewTarget } from "../../preview/index.ts";
export type PreviewMode = "working" | "published";
export declare function targetKindForMode(mode: PreviewMode): PreviewTarget["kind"];
export declare function modeForTarget(target: PreviewTarget): PreviewMode;
export interface PreviewPathChoice {
    readonly path: string;
    readonly target: PreviewTarget;
}
/**
 * Deterministic path rule for switching between working and published:
 * 1. stay on the current path when its GET (preferred) or POST target matches;
 * 2. otherwise the first path of `previewPaths`, in order, with a GET of that target;
 * 3. then the first path of `previewPaths`, in order, with a POST of that target;
 * 4. otherwise null: no matching target, so the editor reports a typed error and submits nothing.
 */
export declare function choosePreviewTarget(binding: EditorPreviewBinding, desired: PreviewMode, currentPath?: string): PreviewPathChoice | null;
