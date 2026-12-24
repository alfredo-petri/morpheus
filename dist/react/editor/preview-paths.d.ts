import type { EditorPreviewBinding, PreviewTarget } from "../../preview/index.ts";
export type PreviewMode = "working" | "published";
export declare function targetKindForMode(mode: PreviewMode): PreviewTarget["kind"];
export declare function modeForTarget(target: PreviewTarget): PreviewMode;
export interface PreviewPathChoice {
    readonly path: string;
    readonly target: PreviewTarget;
}
/**
 * Deterministic path rule for switching between working and published. Navigation always POSTs,
 * so the rendered document is always `routeTargets["POST " + path]`:
 * 1. stay on the current path when its POST target matches the desired target;
 * 2. otherwise the first path of `previewPaths`, in order, with a matching POST target;
 * 3. otherwise null: no POST route for the target, so the editor reports a typed error and does
 *    not change the announced mode or submit anything.
 */
export declare function choosePreviewTarget(binding: EditorPreviewBinding, desired: PreviewMode, currentPath?: string): PreviewPathChoice | null;
