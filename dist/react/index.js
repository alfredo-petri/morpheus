import * as React from "react";
import { surfaceAttributes } from "../internal/css-attributes.js";
import { applyCssVariables, cssVariablesFor } from "../internal/css-variables.js";
const Context = React.createContext(null);
const DARK = "(prefers-color-scheme: dark)";
const REDUCED = "(prefers-reduced-motion: reduce)";
const useLayout = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;
const matchMedia = (query) => (globalThis.matchMedia ?? globalThis.window?.matchMedia)?.(query);
/**
 * Public surface runtime: applies the theme/motion variable map and the surface attributes to
 * one host element, removes stale ones on each change and unmounts clean, and exposes the
 * resolution to descendants. It never writes classes, storage or global document state.
 */
export function MorpheusSurface({ resolution, theme = "system", motion = "system", as = "div", children, ...rest }) {
    const ref = React.useRef(null);
    const applied = React.useRef({ e: null, v: {}, a: {} });
    const clear = (state) => {
        if (!state.e)
            return;
        applyCssVariables(state.e.style, {}, state.v);
        for (const name in state.a)
            state.e.removeAttribute(name);
    };
    const apply = () => {
        const element = ref.current;
        if (!element)
            return;
        const state = applied.current;
        if (state.e && state.e !== element)
            clear(state);
        const systemDark = matchMedia(DARK)?.matches;
        const reduced = matchMedia(REDUCED)?.matches;
        const dark = theme === "dark" || (theme === "system" ? systemDark : theme === "inherit" && element.parentElement?.closest(".dark") != null);
        const effectiveTheme = dark ? "dark" : "light";
        const effectiveMotion = motion === "reduced" || reduced ? "reduced" : reduced === false ? "full" : null;
        const next = cssVariablesFor(resolution, effectiveTheme, effectiveMotion);
        const attrs = surfaceAttributes(resolution);
        applyCssVariables(element.style, next, state.v);
        state.v = next;
        for (const name in state.a)
            element.removeAttribute(name);
        for (const name in attrs)
            element.setAttribute(name, attrs[name]);
        state.a = attrs;
        state.e = element;
    };
    // No layout cleanup clears variables: that would expose empty variables to children's layout
    // effects. Listeners clean up here; the passive cleanup removes variables after child cleanups.
    useLayout(() => {
        const element = ref.current;
        if (!element)
            return;
        apply();
        const dark = matchMedia(DARK);
        const reduced = matchMedia(REDUCED);
        dark?.addEventListener("change", apply);
        reduced?.addEventListener("change", apply);
        let observer;
        if (theme === "inherit") {
            observer = new MutationObserver(apply);
            observer.observe(element.ownerDocument.documentElement, { attributes: true, attributeFilter: ["class"], subtree: true });
        }
        apply();
        return () => {
            dark?.removeEventListener("change", apply);
            reduced?.removeEventListener("change", apply);
            observer?.disconnect();
        };
    }, [resolution, theme, motion, as]);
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
