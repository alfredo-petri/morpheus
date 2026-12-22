// Common validator for derived CSS values (T15), without Zod so the public browser runtime can
// share it later. It accepts exactly what `toCssVariables` (0.6.0) emits and rejects anything else.
const GENERIC_FONTS = new Set([
    "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "math", "emoji", "fangsong",
    "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded",
]);
const COLOR = /^#[0-9a-f]{6}$/;
const FONT_NAME = /^[\p{L}\p{N}][\p{L}\p{N} -]{0,63}$/u;
const LENGTH = /^(?:0|[1-9]\d*)(?:\.\d+)?px$/;
const DURATION = /^(?:0|[1-9]\d*)(?:\.\d+)?ms$/;
const CONTROL_VALUE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:ch|px)$/;
const PROPERTY = /^--morpheus-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CONTROL_PROPERTY = /^--morpheus-control-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COLOR_NAMES = new Set([
    "--morpheus-color-background",
    "--morpheus-color-text",
    "--morpheus-color-brand",
    "--morpheus-color-on-brand",
    "--morpheus-color-focus",
]);
const FONT_NAMES = new Set(["--morpheus-font-heading", "--morpheus-font-body"]);
const LENGTH_NAMES = new Set([
    "--morpheus-radius",
    "--morpheus-space-xs",
    "--morpheus-space-s",
    "--morpheus-space-m",
    "--morpheus-space-l",
    "--morpheus-space-xl",
]);
export function isValidFontList(value) {
    if (value.length === 0)
        return false;
    for (const family of value.split(", ")) {
        if (family.length === 0)
            return false;
        if (GENERIC_FONTS.has(family))
            continue;
        if (family.length < 3 || family[0] !== '"' || family[family.length - 1] !== '"')
            return false;
        const name = family.slice(1, -1);
        if (!FONT_NAME.test(name) || GENERIC_FONTS.has(name))
            return false;
    }
    return true;
}
export function isValidCssVariableName(name) {
    return PROPERTY.test(name);
}
/** Validate one `--morpheus-*` value against the family the emitter uses for that key. */
export function isValidCssVariable(name, value) {
    if (typeof name !== "string" || typeof value !== "string")
        return false;
    if (COLOR_NAMES.has(name))
        return COLOR.test(value);
    if (FONT_NAMES.has(name))
        return isValidFontList(value);
    if (LENGTH_NAMES.has(name))
        return LENGTH.test(value);
    if (name === "--morpheus-duration")
        return DURATION.test(value);
    if (CONTROL_PROPERTY.test(name))
        return CONTROL_VALUE.test(value);
    return false;
}
function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** Validate a complete variable map, throwing `TypeError` without echoing values. */
export function assertCssVariables(input, label = "CSS variables") {
    if (!isPlainObject(input))
        throw new TypeError(`${label} must be an object`);
    for (const [name, value] of Object.entries(input)) {
        if (!isValidCssVariable(name, value))
            throw new TypeError(`${label} contain an invalid entry`);
    }
}
/** Validate one variable/value pair, throwing `TypeError`. */
export function assertCssVariable(name, value) {
    if (!isValidCssVariable(name, value))
        throw new TypeError("Invalid CSS custom property value");
}
/** Validate the four maps of `CssVariableSets` (light/dark × full/reduced). */
export function assertCssVariableSets(input) {
    if (!isPlainObject(input))
        throw new TypeError("CssVariableSets must be an object");
    for (const theme of ["light", "dark"]) {
        const group = input[theme];
        if (!isPlainObject(group))
            throw new TypeError(`CssVariableSets.${theme} must be an object`);
        for (const motion of ["full", "reduced"]) {
            const map = group[motion];
            if (!isPlainObject(map))
                throw new TypeError(`CssVariableSets.${theme}.${motion} must be an object`);
            assertCssVariables(map, `CssVariableSets.${theme}.${motion}`);
        }
    }
}
