import { buildCssVariables } from "../../internal/css-variables.js";
const CONTROL = "--morpheus-control-";
function isResolution(value) {
    return value !== null && !Array.isArray(value) && typeof value === "object" && "tokens" in value;
}
/** Visual update of the preview: the four variable sets without range controls, plus the range controls once. */
export function previewUpdateFor(resolution, theme, motion) {
    if (!isResolution(resolution))
        return null;
    try {
        const sets = buildCssVariables(resolution);
        const split = (map, controls) => Object.fromEntries(Object.entries(map).filter(([name]) => name.startsWith(CONTROL) === controls));
        const group = (side) => ({
            full: split(sets[side].full, false),
            reduced: split(sets[side].reduced, false),
        });
        const rangeControls = split(sets.light.full, true);
        return {
            theme,
            motion,
            variables: { light: group("light"), dark: group("dark") },
            rangeControls,
        };
    }
    catch {
        return null;
    }
}
