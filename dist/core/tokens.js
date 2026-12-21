import { contrastRatio, meetsContrast, toGamut, toSrgbHex } from "./color.js";
function color(requested, source) {
    const { l, c, h } = toGamut(requested);
    const token = {
        $type: "color",
        $value: { colorSpace: "oklch", components: [l, c, h], alpha: 1, hex: toSrgbHex(requested) },
    };
    return source ? { ...token, $extensions: { "io.github.alfredo-petri.morphic": { source: { ...source } } } } : token;
}
const ON_BRAND = [{ l: 1, c: 0, h: 0 }, { l: 0.15, c: 0, h: 0 }];
/** Deterministic choice between white and near-black, not an adjustment of the brand. */
function onBrand(brand) {
    const hex = toSrgbHex(brand);
    const ratio = (option) => contrastRatio(toSrgbHex(option), hex);
    const [white, black] = ON_BRAND;
    return color(ratio(black) > ratio(white) ? black : white);
}
const TEXT = { standard: { light: 0.2, dark: 0.95 }, high: { light: 0.1, dark: 0.99 } };
function palette(identity, theme) {
    const { brand } = identity;
    const dark = theme === "dark";
    return {
        background: color({ l: dark ? 0.17 : 0.99, c: 0.005, h: brand.h }),
        text: color({ l: TEXT[identity.contrast][theme], c: 0.02, h: brand.h }),
        brand: color(brand, brand),
        onBrand: onBrand(brand),
        focus: color({ l: dark ? 0.8 : 0.4, c: Math.min(brand.c, 0.15), h: brand.h }),
    };
}
export function deriveTokens(identity, fonts) {
    const px = (value) => ({ $type: "dimension", $value: { value, unit: "px" } });
    const { space } = identity;
    return {
        color: { light: palette(identity, "light"), dark: palette(identity, "dark") },
        font: {
            heading: { $type: "fontFamily", $value: [...fonts.heading] },
            body: { $type: "fontFamily", $value: [...fonts.body] },
        },
        space: { xs: px(space), s: px(space * 2), m: px(space * 4), l: px(space * 6), xl: px(space * 10) },
        radius: px(identity.radius),
        duration: { $type: "duration", $value: { value: identity.motion, unit: "ms" } },
    };
}
const PAIRS = [
    { foreground: "text", background: "background", use: "text", minimum: 4.5 },
    { foreground: "onBrand", background: "brand", use: "text", minimum: 4.5 },
    { foreground: "brand", background: "background", use: "large-text", minimum: 3 },
    { foreground: "focus", background: "background", use: "indicator", minimum: 3 },
];
/** Measure every required pair on the emitted 8-bit colors of both themes. */
export function checkContrast(tokens) {
    const checks = ["light", "dark"].flatMap(theme => PAIRS.map(pair => {
        const colors = tokens.color[theme];
        const ratio = contrastRatio(colors[pair.foreground].$value.hex, colors[pair.background].$value.hex);
        return { theme, ...pair, ratio };
    }));
    return { checks, failures: checks.filter(check => !meetsContrast(check.ratio, check.minimum)) };
}
