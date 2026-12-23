export function targetKindForMode(mode) {
    return mode === "working" ? "draft" : "published";
}
export function modeForTarget(target) {
    return target.kind === "draft" ? "working" : "published";
}
/**
 * Deterministic path rule for switching between working and published:
 * 1. stay on the current path when its GET (preferred) or POST target matches;
 * 2. otherwise the first path of `previewPaths`, in order, with a GET of that target;
 * 3. then the first path of `previewPaths`, in order, with a POST of that target;
 * 4. otherwise null: no matching target, so the editor reports a typed error and submits nothing.
 */
export function choosePreviewTarget(binding, desired, currentPath) {
    const kind = targetKindForMode(desired);
    const paths = binding.previewPaths;
    const matches = (method, path) => binding.routeTargets[`${method} ${path}`]?.kind === kind;
    if (currentPath !== undefined && paths.includes(currentPath)) {
        if (matches("GET", currentPath))
            return { path: currentPath, target: binding.routeTargets[`GET ${currentPath}`] };
        if (matches("POST", currentPath))
            return { path: currentPath, target: binding.routeTargets[`POST ${currentPath}`] };
    }
    for (const path of paths) {
        if (matches("GET", path))
            return { path, target: binding.routeTargets[`GET ${path}`] };
    }
    for (const path of paths) {
        if (matches("POST", path))
            return { path, target: binding.routeTargets[`POST ${path}`] };
    }
    return null;
}
