import * as React from "react";
import { surfaceAttributes } from "../internal/css-attributes.js";
import { cssVariablesFor } from "../internal/css-variables.js";
const Context = React.createContext(null);
const DARK = "(prefers-color-scheme: dark)";
const REDUCED = "(prefers-reduced-motion: reduce)";
const useLayout = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;
const matchMedia = (query) => globalThis.matchMedia?.(query) ?? globalThis.window?.matchMedia?.(query);
const hasDark = (element) => element.parentElement?.closest(".dark") != null;
/** Browsers get media values synchronously; SSR writes no inline variable map. */
function useMedia(query) {
    const [matches, setMatches] = React.useState(() => matchMedia(query)?.matches);
    useLayout(() => {
        const list = matchMedia(query);
        if (!list)
            return;
        const update = () => setMatches(list.matches);
        update();
        list.addEventListener("change", update);
        return () => list.removeEventListener("change", update);
    }, [query]);
    return matches;
}
/**
 * Public surface runtime: applies the theme/motion variable map and the surface attributes to
 * one host element, removes stale ones on each change and unmounts clean, and exposes the
 * resolution to descendants. It never writes classes, storage or global document state.
 */
export function MorpheusSurface({ resolution, theme = "system", motion = "system", as = "div", children, ...rest }) {
    const ref = React.useRef(null);
    const systemDark = useMedia(DARK);
    const reduced = useMedia(REDUCED);
    const [inherited, refresh] = React.useReducer((count) => count + 1, 0);
    useLayout(() => {
        if (theme !== "inherit")
            return;
        const element = ref.current;
        if (!element)
            return;
        // Compared with the applied map, not with the last notice: a synchronous render may have read an
        // ancestor that already changed back when this runs.
        const observer = new MutationObserver(() => { if (hasDark(element) !== (applied.current.t === "dark"))
            refresh(); });
        observer.observe(element.ownerDocument.documentElement, { attributes: true, attributeFilter: ["class"], subtree: true });
        return () => observer.disconnect();
    }, [theme, as]);
    const applied = React.useRef({ e: null, v: {}, a: {} });
    const clear = (state) => {
        if (!state.e)
            return;
        for (const name of Object.keys(state.v))
            state.e.style.removeProperty(name);
        for (const name of Object.keys(state.a))
            state.e.removeAttribute(name);
        state.e = null;
        state.v = {};
        state.a = {};
    };
    // No layout cleanup clears variables: that would expose empty variables to children's layout
    // effects. Stale names are removed while applying the next map; passive cleanup runs after
    // child layout cleanups on unmount. Theme and motion are resolved at layout time so hydration
    // and inherit never write a transient light map or full duration.
    useLayout(() => {
        const element = ref.current;
        if (!element)
            return;
        const dark = theme === "dark"
            || (theme === "system" ? matchMedia(DARK)?.matches === true
                : theme === "inherit" && hasDark(element));
        const effectiveTheme = dark ? "dark" : "light";
        const reducedNow = matchMedia(REDUCED)?.matches;
        const effectiveMotion = motion === "reduced" || reducedNow
            ? "reduced"
            : reducedNow === false ? "full" : null;
        const state = applied.current;
        if (state.e === element && state.r === resolution && state.t === effectiveTheme && state.m === effectiveMotion)
            return;
        const next = cssVariablesFor(resolution, effectiveTheme, effectiveMotion);
        const attrs = surfaceAttributes(resolution);
        if (state.e && state.e !== element)
            clear(state);
        for (const name of Object.keys(state.v))
            if (!Object.hasOwn(next, name))
                element.style.removeProperty(name);
        for (const name of Object.keys(next))
            element.style.setProperty(name, next[name]);
        state.v = next;
        for (const name of Object.keys(state.a))
            element.removeAttribute(name);
        for (const name of Object.keys(attrs))
            element.setAttribute(name, attrs[name]);
        state.a = attrs;
        state.e = element;
        state.r = resolution;
        state.t = effectiveTheme;
        state.m = effectiveMotion;
    }, [resolution, theme, motion, as, systemDark, reduced, inherited]);
    React.useEffect(() => () => clear(applied.current), []);
    return React.createElement(Context.Provider, { value: { resolution, theme, motion } }, React.createElement(as, { ...rest, ref }, children));
}
/** Resolution and requested theme/motion of the enclosing surface. */
export function useMorpheus() {
    const value = React.useContext(Context);
    if (!value)
        throw Error("useMorpheus requires MorpheusSurface");
    return value;
}
/** Section entry of the enclosing resolution; fails loudly for an unknown section ID. */
export function useSectionVariant(sectionId) {
    const { resolution } = useMorpheus();
    const section = resolution.sections.find(candidate => candidate.id === sectionId);
    if (!section)
        throw Error("useSectionVariant: not found");
    return section;
}
