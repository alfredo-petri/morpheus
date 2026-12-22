import { createContext, createElement, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, } from "react";
import { surfaceAttributes } from "../internal/css-attributes.js";
import { applyCssVariables, buildCssVariables } from "../internal/css-variables.js";
const MorpheusContext = createContext(null);
const DARK_QUERY = "(prefers-color-scheme: dark)";
const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
function matchMediaList(query) {
    const scope = globalThis;
    if (typeof scope.matchMedia === "function")
        return scope.matchMedia(query);
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
        return window.matchMedia(query);
    }
    return null;
}
function useMediaQuery(query, active) {
    const [matches, setMatches] = useState(() => (active ? matchMediaList(query)?.matches ?? false : false));
    useEffect(() => {
        if (!active)
            return;
        const media = matchMediaList(query);
        if (!media) {
            setMatches(false);
            return;
        }
        const update = () => setMatches(media.matches);
        update();
        if (typeof media.addEventListener === "function") {
            media.addEventListener("change", update);
            return () => media.removeEventListener("change", update);
        }
        return undefined;
    }, [query, active]);
    return active ? matches : false;
}
function hasDarkAncestor(element) {
    let current = element.parentElement;
    while (current !== null) {
        if (current.classList.contains("dark"))
            return true;
        current = current.parentElement;
    }
    return false;
}
function useInheritedDark(active, elementRef, as) {
    const [dark, setDark] = useState(false);
    useIsomorphicLayoutEffect(() => {
        if (!active)
            return;
        const element = elementRef.current;
        if (!element)
            return;
        const update = () => {
            const next = hasDarkAncestor(element);
            setDark(previous => (previous === next ? previous : next));
        };
        update();
        const documentRoot = element.ownerDocument?.documentElement;
        const view = element.ownerDocument?.defaultView;
        const Observer = view?.MutationObserver ?? (typeof MutationObserver === "undefined" ? undefined : MutationObserver);
        if (!Observer || !documentRoot)
            return;
        const observer = new Observer(() => update());
        observer.observe(documentRoot, { attributes: true, attributeFilter: ["class"], subtree: true });
        return () => observer.disconnect();
    }, [active, elementRef, as]);
    return active ? dark : false;
}
/**
 * Public surface runtime: applies the theme/motion variable map and the surface attributes to
 * one host element, removes stale ones on each change and unmounts clean, and exposes the
 * resolution to descendants. It never writes classes, storage or global document state.
 */
export function MorpheusSurface({ resolution, theme = "system", motion = "system", as = "div", children, ...rest }) {
    const elementRef = useRef(null);
    const systemDark = useMediaQuery(DARK_QUERY, theme === "system");
    const reducedMedia = useMediaQuery(REDUCED_QUERY, true);
    const inheritedDark = useInheritedDark(theme === "inherit", elementRef, as);
    const effectiveTheme = theme === "light"
        ? "light"
        : theme === "dark"
            ? "dark"
            : theme === "inherit"
                ? (inheritedDark ? "dark" : "light")
                : (systemDark ? "dark" : "light");
    const effectiveMotion = motion === "reduced" || reducedMedia ? "reduced" : "full";
    const appliedVariables = useRef({});
    const appliedAttributes = useRef({});
    useIsomorphicLayoutEffect(() => {
        const element = elementRef.current;
        if (!element)
            return;
        const sets = buildCssVariables(resolution);
        const nextVariables = sets[effectiveTheme][effectiveMotion];
        const nextAttributes = surfaceAttributes(resolution);
        const style = element.style;
        applyCssVariables(style, nextVariables, appliedVariables.current);
        appliedVariables.current = nextVariables;
        for (const name of Object.keys(appliedAttributes.current)) {
            if (!Object.hasOwn(nextAttributes, name))
                element.removeAttribute(name);
        }
        for (const [name, value] of Object.entries(nextAttributes))
            element.setAttribute(name, value);
        appliedAttributes.current = nextAttributes;
        return () => {
            applyCssVariables(style, {}, appliedVariables.current);
            appliedVariables.current = {};
            for (const name of Object.keys(appliedAttributes.current))
                element.removeAttribute(name);
            appliedAttributes.current = {};
        };
    }, [resolution, effectiveTheme, effectiveMotion]);
    const contextValue = useMemo(() => ({ resolution, theme, motion }), [resolution, theme, motion]);
    const props = { ...rest, ref: elementRef };
    return createElement(MorpheusContext.Provider, { value: contextValue }, createElement(as, props, children));
}
/** Resolution and requested theme/motion of the enclosing surface. */
export function useMorpheus() {
    const value = useContext(MorpheusContext);
    if (value === null)
        throw new Error("useMorpheus must be used inside MorpheusSurface");
    return value;
}
/** Section entry of the enclosing resolution; fails loudly for an unknown section ID. */
export function useSectionVariant(sectionId) {
    const { resolution } = useMorpheus();
    const section = resolution.sections.find(candidate => candidate.id === sectionId);
    if (!section)
        throw new Error(`Unknown section ID: ${sectionId}`);
    return section;
}
