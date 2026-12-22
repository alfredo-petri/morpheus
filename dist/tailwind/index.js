function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function expectedVariants(manifest) {
    if (!isPlainObject(manifest) || !Array.isArray(manifest.patterns)) {
        throw new TypeError("defineVariantClasses expects a manifest");
    }
    const expected = new Map();
    const add = (type, variant) => {
        let set = expected.get(type);
        if (!set) {
            set = new Set();
            expected.set(type, set);
        }
        set.add(variant);
    };
    for (const pattern of manifest.patterns) {
        if (!isPlainObject(pattern) || typeof pattern.kind !== "string" || !isPlainObject(pattern.sections)) {
            throw new TypeError("defineVariantClasses expects valid patterns");
        }
        if (pattern.kind === "concrete") {
            for (const [type, section] of Object.entries(pattern.sections)) {
                if (!isPlainObject(section) || !Array.isArray(section.variants)) {
                    throw new TypeError("defineVariantClasses expects section variants");
                }
                for (const variant of section.variants) {
                    if (typeof variant !== "string")
                        throw new TypeError("Variant names must be strings");
                    add(type, variant);
                }
            }
        }
        else if (pattern.kind === "hybrid") {
            for (const [type, section] of Object.entries(pattern.sections)) {
                if (!isPlainObject(section) || !isPlainObject(section.default) || typeof section.default.variant !== "string") {
                    throw new TypeError("defineVariantClasses expects hybrid section defaults");
                }
                add(type, section.default.variant);
            }
        }
        else {
            throw new TypeError("Unknown pattern kind");
        }
    }
    return expected;
}
/**
 * Validate a host variant class map against a literal manifest (`as const satisfies
 * DesignManifest`). The classes stay in host source where the Tailwind scanner reads them.
 */
export function defineVariantClasses(manifest, classes) {
    if (!isPlainObject(classes))
        throw new TypeError("Variant classes must be an object");
    const expected = expectedVariants(manifest);
    const built = [];
    for (const [type, variants] of Object.entries(classes)) {
        const allowed = expected.get(type);
        if (!allowed)
            throw new TypeError(`Unknown section type in variant classes: ${type}`);
        if (!isPlainObject(variants))
            throw new TypeError(`Variant classes for ${type} must be an object`);
        const pairs = [];
        for (const [variant, value] of Object.entries(variants)) {
            if (!allowed.has(variant))
                throw new TypeError(`Unknown variant for ${type}: ${variant}`);
            if (typeof value !== "string")
                throw new TypeError(`Classes for ${type}.${variant} must be a string`);
            pairs.push([variant, value]);
        }
        for (const variant of allowed) {
            if (!Object.hasOwn(variants, variant))
                throw new TypeError(`Missing variant classes for ${type}.${variant}`);
        }
        built.push([type, Object.freeze(Object.fromEntries(pairs))]);
    }
    for (const type of expected.keys()) {
        if (!Object.hasOwn(classes, type))
            throw new TypeError(`Missing variant classes for section type ${type}`);
    }
    return Object.freeze(Object.fromEntries(built));
}
/** Resolve one resolved section to its static host classes. */
export function variantClass(classes, section) {
    if (!isPlainObject(classes))
        throw new TypeError("Variant classes must be an object");
    if (!isPlainObject(section) || typeof section.type !== "string" || typeof section.variant !== "string") {
        throw new TypeError("variantClass expects a resolved section");
    }
    if (!Object.hasOwn(classes, section.type)) {
        throw new TypeError(`No variant classes for section type ${section.type}`);
    }
    const byType = classes[section.type];
    if (!isPlainObject(byType) || !Object.hasOwn(byType, section.variant)) {
        throw new TypeError(`No variant classes for ${section.type}.${section.variant}`);
    }
    const value = byType[section.variant];
    if (typeof value !== "string")
        throw new TypeError("Variant class must be a string");
    return value;
}
