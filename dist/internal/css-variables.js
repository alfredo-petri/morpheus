import { controlProperty } from "../core/own.js";
const GENERIC = "serif sans-serif monospace cursive fantasy system-ui math emoji fangsong ui-serif ui-sans-serif ui-monospace ui-rounded".split(" ");
const fontList = (families) => families.map(name => (GENERIC.includes(name) ? name : `"${name}"`)).join(", ");
/** Variables for one theme and motion preference (browser runtime, no Zod or contrast work). */
export function cssVariablesFor(resolution, theme, motion) {
    const { tokens } = resolution;
    const colors = tokens.color[theme];
    const raw = (token) => token.$value.value;
    const variables = {
        "--morpheus-font-heading": fontList(tokens.font.heading.$value),
        "--morpheus-font-body": fontList(tokens.font.body.$value),
        "--morpheus-radius": `${raw(tokens.radius)}px`,
    };
    for (const [role, token] of Object.entries(colors)) {
        variables[`--morpheus-color-${role.replace(/[A-Z]/g, "-$&").toLowerCase()}`] = token.$value.hex;
    }
    if (motion !== null)
        variables["--morpheus-duration"] = motion === "reduced" ? "0ms" : `${raw(tokens.duration)}ms`;
    for (const step in tokens.space) {
        variables[`--morpheus-space-${step}`] = `${raw(tokens.space[step])}px`;
    }
    for (const id in resolution.controls) {
        const control = resolution.controls[id];
        if (control.kind !== "range")
            continue;
        const name = controlProperty(id);
        if (!name)
            throw TypeError();
        variables[name] = `${control.value}${control.unit}`;
    }
    return variables;
}
/**
 * Build the four variable maps from an already validated resolution. Shared by `./css` (which
 * adds Zod and contrast validation) and the browser runtime (`./react`, no Zod).
 */
export function buildCssVariables(resolution) {
    const make = (theme) => ({
        full: Object.freeze(cssVariablesFor(resolution, theme, "full")),
        reduced: Object.freeze(cssVariablesFor(resolution, theme, "reduced")),
    });
    return Object.freeze({ light: Object.freeze(make("light")), dark: Object.freeze(make("dark")) });
}
/** Replace the variables of one surface: set `next` and remove names only `previous` had. */
export function applyCssVariables(target, next, previous = {}) {
    for (const name of Object.keys(previous))
        if (!(name in next))
            target.removeProperty(name);
    for (const name of Object.keys(next))
        target.setProperty(name, next[name]);
}
