import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
const KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"]);
function normalize(value, min, max, step) {
    if (!Number.isFinite(value))
        return min;
    if (value <= min)
        return min;
    if (value >= max)
        return max;
    const steps = Math.round((value - min) / step);
    const snapped = min + steps * step;
    return Math.min(max, Math.max(min, Number(snapped.toFixed(6))));
}
/**
 * Range input with one command per gesture: intermediate `input` events only move the thumb;
 * the DOM `change` or `pointerup` that ends the gesture commits once, and each navigation key
 * commits once per key press. A refused command snaps the thumb back to the session value.
 */
export function RangeControl({ label, description, value, min, max, step, unit, disabled, reason, resetKey, onCommit }) {
    const id = useId();
    const descId = useId();
    const inputRef = useRef(null);
    const [display, setDisplay] = useState(value);
    const displayRef = useRef(value);
    const valueRef = useRef(value);
    const committedRef = useRef(value);
    const commitRef = useRef(onCommit);
    const requestRef = useRef(0);
    const inFlightRef = useRef(0);
    const resetKeyRef = useRef(resetKey);
    const gestureRef = useRef(false);
    const convergenceRef = useRef(null);
    // Refs used by DOM event handlers follow the last committed render, never a discarded one.
    useBrowserLayoutEffect(() => {
        displayRef.current = display;
        commitRef.current = onCommit;
    });
    const cancelConvergence = () => {
        if (convergenceRef.current !== null) {
            clearTimeout(convergenceRef.current);
            convergenceRef.current = null;
        }
    };
    const syncWithValue = () => {
        cancelConvergence();
        const current = valueRef.current;
        displayRef.current = current;
        committedRef.current = current;
        setDisplay(current);
    };
    useBrowserLayoutEffect(() => {
        const reset = resetKeyRef.current !== resetKey;
        if (reset) {
            resetKeyRef.current = resetKey;
            inFlightRef.current = 0;
            gestureRef.current = false;
            cancelConvergence();
        }
        valueRef.current = value;
        // Intermediate session updates while optimistic commands or a gesture are active never pull the thumb back.
        if (!reset && (inFlightRef.current !== 0 || gestureRef.current))
            return;
        syncWithValue();
    }, [value, resetKey]);
    useBrowserLayoutEffect(() => () => cancelConvergence(), []);
    const commit = (next) => {
        if (disabled) {
            syncWithValue();
            return;
        }
        const bounded = normalize(next, min, max, step);
        cancelConvergence();
        const reset = resetKeyRef.current;
        const request = ++requestRef.current;
        inFlightRef.current++;
        committedRef.current = bounded;
        displayRef.current = bounded;
        setDisplay(bounded);
        const settle = (ok) => {
            if (resetKeyRef.current !== reset)
                return;
            inFlightRef.current--;
            // Responses of older keys never snap the thumb. A rejected latest command returns to the
            // session value after an active gesture; accepted commands wait a grace turn for the snapshot
            // prop so a delayed snapshot never makes the old value flash back or costs the next key a step.
            if (gestureRef.current)
                return;
            if (request === requestRef.current && !ok) {
                syncWithValue();
                return;
            }
            if (inFlightRef.current === 0) {
                cancelConvergence();
                if (displayRef.current === valueRef.current)
                    return;
                convergenceRef.current = setTimeout(() => {
                    convergenceRef.current = null;
                    if (inFlightRef.current === 0)
                        syncWithValue();
                }, 50);
            }
        };
        Promise.resolve(commitRef.current(bounded)).then(settle).catch(() => settle(false));
    };
    useBrowserLayoutEffect(() => {
        const element = inputRef.current;
        if (!element)
            return;
        let moved = false;
        const fromInput = () => {
            moved = true;
            gestureRef.current = true;
            cancelConvergence();
            const next = Number(element.value);
            displayRef.current = next;
            setDisplay(next);
        };
        const finishGesture = () => {
            if (!moved)
                return;
            moved = false;
            gestureRef.current = false;
            cancelConvergence();
            const next = normalize(Number(element.value), min, max, step);
            if (next === committedRef.current)
                return;
            commit(next);
        };
        const onKey = (event) => {
            if (!KEYS.has(event.key))
                return;
            if (disabled)
                return;
            event.preventDefault();
            cancelConvergence();
            const current = displayRef.current;
            let next = current;
            switch (event.key) {
                case "ArrowLeft":
                case "ArrowDown":
                    next = current - step;
                    break;
                case "ArrowRight":
                case "ArrowUp":
                    next = current + step;
                    break;
                case "PageDown":
                    next = current - step * 10;
                    break;
                case "PageUp":
                    next = current + step * 10;
                    break;
                case "Home":
                    next = min;
                    break;
                case "End":
                    next = max;
                    break;
            }
            const bounded = normalize(next, min, max, step);
            if (bounded === committedRef.current && bounded === displayRef.current)
                return;
            if (bounded !== committedRef.current)
                commit(bounded);
        };
        element.addEventListener("input", fromInput);
        element.addEventListener("change", finishGesture);
        element.addEventListener("pointerup", finishGesture);
        element.addEventListener("keydown", onKey);
        return () => {
            element.removeEventListener("input", fromInput);
            element.removeEventListener("change", finishGesture);
            element.removeEventListener("pointerup", finishGesture);
            element.removeEventListener("keydown", onKey);
        };
    }, [min, max, step, disabled]);
    const described = [description ? descId : undefined, reason ? `${descId}-reason` : undefined].filter(Boolean).join(" ") || undefined;
    return (_jsxs("div", { className: "me-field", children: [_jsx("label", { htmlFor: id, children: label }), _jsx("input", { ref: inputRef, id: id, type: "range", min: min, max: max, step: step, value: display, onChange: () => undefined, "aria-valuetext": `${display}${unit}`, "aria-disabled": disabled ? "true" : undefined, "aria-describedby": described, "data-single-gesture": "true" }), _jsx("output", { htmlFor: id, children: `${display}${unit}` }), description ? _jsx("p", { id: descId, className: "me-hint", children: description }) : null, reason ? _jsx("span", { id: `${descId}-reason`, className: "me-reason", children: reason }) : null] }));
}
