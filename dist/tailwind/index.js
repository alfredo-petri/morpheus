const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
function fail() {
    throw new TypeError("Invalid variant classes");
}
/**
 * Validate a host variant class map against a literal manifest (`as const satisfies
 * DesignManifest`). The classes stay in host source where the Tailwind scanner reads them.
 */
export function defineVariantClasses(manifest, classes) {
    if (!isObject(manifest) || !Array.isArray(manifest.patterns) || !isObject(classes))
        fail();
    const expected = new Map();
    for (const pattern of manifest.patterns) {
        if (!isObject(pattern) || !isObject(pattern.sections) || pattern.kind !== "concrete")
            continue;
        for (const [type, section] of Object.entries(pattern.sections)) {
            let set = expected.get(type);
            if (!set) {
                set = new Set();
                expected.set(type, set);
            }
            if (!isObject(section) || !Array.isArray(section.variants))
                fail();
            for (const variant of section.variants) {
                if (typeof variant !== "string")
                    fail();
                set.add(variant);
            }
        }
    }
    const built = [];
    for (const [type, variants] of Object.entries(classes)) {
        const allowed = expected.get(type);
        if (!allowed || !isObject(variants))
            fail();
        for (const [variant, value] of Object.entries(variants)) {
            if (!allowed.has(variant) || typeof value !== "string")
                fail();
        }
        for (const variant of allowed)
            if (!Object.hasOwn(variants, variant))
                fail();
        built.push([type, Object.freeze(Object.fromEntries(Object.entries(variants)))]);
    }
    for (const type of expected.keys())
        if (!Object.hasOwn(classes, type))
            fail();
    return Object.freeze(Object.fromEntries(built));
}
/** Resolve one resolved section to its static host classes. */
export function variantClass(classes, section) {
    if (!isObject(classes) || !isObject(section))
        fail();
    const byType = classes[section.type];
    if (!byType || !Object.hasOwn(byType, section.variant))
        fail();
    const value = byType[section.variant];
    if (typeof value !== "string")
        fail();
    return value;
}
