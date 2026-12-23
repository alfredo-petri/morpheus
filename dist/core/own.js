/**
 * Read a record entry by an ID from the configuration or the host. IDs such as `constructor`
 * pass the ID pattern, so only own properties count; inherited ones read as absent.
 */
export function own(record, key) {
    return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}
const NAME = /^--morpheus-[a-z0-9]+(-[a-z0-9]+)*$/;
/** CSS custom property of a range control, or undefined if the ID cannot form a valid name. */
export function controlProperty(id) {
    const name = `--morpheus-control-${id.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/_/g, "-").toLowerCase()}`;
    return NAME.test(name) ? name : undefined;
}
export function isMorpheusProperty(name) {
    return NAME.test(name);
}
/** Freeze a value and everything it contains. */
export function deepFreeze(value) {
    if (value && typeof value === "object") {
        for (const item of Object.values(value))
            deepFreeze(item);
        Object.freeze(value);
    }
    return value;
}
export function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** Structural equality of JSON data: object key order is ignored, array order is not, holes never match. */
export function sameData(a, b) {
    if (a === b)
        return true;
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
            return false;
        // A hole is not an entry: `every` would skip it, so walk every index and require own entries.
        for (let index = 0; index < a.length; index++) {
            if (!Object.hasOwn(a, index) || !Object.hasOwn(b, index) || !sameData(a[index], b[index]))
                return false;
        }
        return true;
    }
    if (!isRecord(a) || !isRecord(b))
        return false;
    const defined = (value) => Object.keys(value).filter(key => value[key] !== undefined);
    const keys = defined(a);
    const otherKeys = defined(b);
    return keys.length === otherKeys.length && keys.every(key => Object.hasOwn(b, key) && sameData(a[key], b[key]));
}
