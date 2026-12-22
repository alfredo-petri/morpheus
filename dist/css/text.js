import { assertCssVariableSets } from "../internal/css-values.js";
import { parseDarkSelector, parseSimpleSelector, parseSurfaceSelector, replaceAmpersand } from "./selector.js";
function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function normalizeDark(dark) {
    if (typeof dark === "string")
        return { selector: parseDarkSelector(dark), media: false };
    if (!isPlainObject(dark))
        throw new TypeError("scope.dark must be a relative selector or a structured object");
    for (const key of Object.keys(dark)) {
        if (key !== "selector" && key !== "media")
            throw new TypeError("scope.dark has an unknown key");
    }
    const selectorValue = dark.selector;
    const mediaValue = dark.media;
    if (selectorValue === undefined && mediaValue === undefined) {
        throw new TypeError("scope.dark cannot be an empty object");
    }
    let selector;
    if (selectorValue !== undefined)
        selector = parseDarkSelector(selectorValue);
    let media = false;
    if (mediaValue !== undefined) {
        if (!isPlainObject(mediaValue) || Object.keys(mediaValue).length !== 1
            || mediaValue.prefersColorScheme !== "dark") {
            throw new TypeError('scope.dark.media must be exactly { prefersColorScheme: "dark" }');
        }
        media = true;
    }
    return { ...(selector === undefined ? {} : { selector }), media };
}
function normalizeReduced(reducedMotion) {
    if (reducedMotion === undefined)
        return {};
    if (!isPlainObject(reducedMotion))
        throw new TypeError("scope.reducedMotion must be an object");
    for (const key of Object.keys(reducedMotion)) {
        if (key !== "media" && key !== "selector")
            throw new TypeError("scope.reducedMotion has an unknown key");
    }
    const media = reducedMotion.media;
    if (media !== undefined && media !== true) {
        if (!isPlainObject(media) || Object.keys(media).length !== 1 || media.prefersReducedMotion !== "reduce") {
            throw new TypeError('scope.reducedMotion.media must be true or { prefersReducedMotion: "reduce" }');
        }
    }
    const selectorValue = reducedMotion.selector;
    const selector = selectorValue === undefined ? undefined : parseSimpleSelector(selectorValue);
    return selector === undefined ? {} : { selector };
}
function normalizeScope(scope) {
    if (!isPlainObject(scope))
        throw new TypeError("scope must be an object");
    for (const key of Object.keys(scope)) {
        if (key !== "surface" && key !== "dark" && key !== "reducedMotion") {
            throw new TypeError("scope has an unknown key");
        }
    }
    if (!("surface" in scope))
        throw new TypeError("scope.surface is required");
    if (!("dark" in scope))
        throw new TypeError("scope.dark is required");
    return {
        surface: parseSurfaceSelector(scope.surface),
        dark: normalizeDark(scope.dark),
        reducedMotion: normalizeReduced(scope.reducedMotion),
    };
}
function declarations(vars, indent) {
    return Object.entries(vars)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([name, value]) => `${indent}  ${name}: ${value};`)
        .join("\n");
}
function block(selector, vars, indent = "") {
    return `${indent}${selector} {\n${declarations(vars, indent)}\n${indent}}`;
}
function mediaBlock(query, body, indent) {
    return `${indent}@media ${query} {\n${body}\n${indent}}`;
}
function darkRule(dark, root, vars, indent) {
    if (dark.media) {
        const selector = dark.selector === undefined ? root : replaceAmpersand(dark.selector, root);
        return mediaBlock("(prefers-color-scheme: dark)", block(selector, vars, `${indent}  `), indent);
    }
    if (dark.selector === undefined)
        throw new TypeError("scope.dark requires a selector or media");
    return block(replaceAmpersand(dark.selector, root), vars, indent);
}
/**
 * Generate host-scoped CSS from the four variable maps. Every rule lives under `scope.surface`;
 * nothing is emitted for `:root`. The structured media dark mode and the `prefers-reduced-motion`
 * floor are always explicit, and invalid selectors or values throw `TypeError` before any CSS.
 */
export function toCssText(sets, scope) {
    assertCssVariableSets(sets);
    const normalized = normalizeScope(scope);
    const { surface, dark, reducedMotion } = normalized;
    const parts = [];
    parts.push(block(surface, sets.light.full));
    parts.push(darkRule(dark, surface, sets.dark.full, ""));
    if (reducedMotion.selector !== undefined) {
        const selector = reducedMotion.selector;
        const composed = `:is(${surface}${selector}, ${selector} ${surface})`;
        parts.push(block(composed, sets.light.reduced));
        parts.push(darkRule(dark, composed, sets.dark.reduced, ""));
    }
    const floor = [
        block(surface, sets.light.reduced, "  "),
        darkRule(dark, surface, sets.dark.reduced, "  "),
    ].join("\n");
    parts.push(mediaBlock("(prefers-reduced-motion: reduce)", floor, ""));
    return parts.join("\n");
}
