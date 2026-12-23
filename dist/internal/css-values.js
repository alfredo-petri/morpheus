// Common validator for derived CSS values (T15), without Zod so the public browser runtime can
// share it later. It accepts exactly what `toCssVariables` (0.6.0) emits and rejects anything else.
const GENERIC_FONTS = new Set([
    "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "math", "emoji", "fangsong",
    "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded",
]);
const COLOR = /^#[0-9a-f]{6}$/;
const QUOTED_FONT = /^"([\p{L}\p{N}][\p{L}\p{N} -]{0,63})"$/u;
const NUMBER_UNIT = /^(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?)(px|ms|ch)$/;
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
const REQUIRED_NAMES = [...COLOR_NAMES, ...FONT_NAMES, ...LENGTH_NAMES, "--morpheus-duration"];
export function isValidFontList(value) {
    if (value.length === 0)
        return false;
    for (const family of value.split(", ")) {
        if (GENERIC_FONTS.has(family))
            continue;
        const match = QUOTED_FONT.exec(family);
        if (!match || GENERIC_FONTS.has(match[1]))
            return false;
    }
    return true;
}
/** Validate one `--morpheus-*` value against the family the emitter uses for that key. */
export function isValidCssVariable(name, value) {
    if (typeof name !== "string" || typeof value !== "string")
        return false;
    if (COLOR_NAMES.has(name))
        return COLOR.test(value);
    if (FONT_NAMES.has(name))
        return isValidFontList(value);
    const match = NUMBER_UNIT.exec(value);
    if (!match)
        return false;
    const [, numberText, unit] = match;
    const number = Number(numberText);
    if (!Number.isFinite(number) || String(number) !== numberText)
        return false;
    const control = CONTROL_PROPERTY.test(name);
    if (numberText.startsWith("-") && !control)
        return false;
    if (unit === "ms")
        return name === "--morpheus-duration";
    if (unit === "ch")
        return control;
    return LENGTH_NAMES.has(name) || control;
}
function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function fail() {
    throw new TypeError("Invalid CSS variables");
}
/** Validate a complete variable map, throwing `TypeError` without echoing values. */
export function assertCssVariables(input) {
    if (!isPlainObject(input))
        fail();
    for (const [name, value] of Object.entries(input)) {
        if (!isValidCssVariable(name, value))
            fail();
    }
}
/** Validate the four maps of `CssVariableSets` (light/dark × full/reduced). */
export function assertCssVariableSets(input) {
    if (!isPlainObject(input))
        fail();
    for (const theme of ["light", "dark"]) {
        const group = input[theme];
        if (!isPlainObject(group))
            fail();
        for (const motion of ["full", "reduced"]) {
            const map = group[motion];
            if (!isPlainObject(map))
                fail();
            assertCssVariables(map);
            for (const name of REQUIRED_NAMES)
                if (!Object.hasOwn(map, name))
                    fail();
            if (motion === "reduced" && map["--morpheus-duration"] !== "0ms")
                fail();
        }
    }
}
