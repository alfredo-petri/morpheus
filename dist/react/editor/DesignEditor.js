import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, } from "react";
import { diffDesign } from "../../core/diff.js";
import { fromSrgbHex, toSrgbHex } from "../../core/color.js";
import { formatDesignErrorWithMessages as formatDesignError } from "../../editor/format-error.js";
import { validateEditorPreviewBinding } from "../../internal/preview-binding.js";
import { choosePreviewTarget } from "./preview-paths.js";
import { PreviewCoordinator, PreviewCoordinatorContext } from "./preview-coordinator.js";
import { previewUpdateFor } from "./preview-update.js";
import { identityLimits } from "./limits.js";
import { PreviewFrame } from "./PreviewFrame.js";
import { RangeControl } from "./RangeControl.js";
import { EditorButton, EditorDialog, EditorRadioGroup, EditorSelect, nativeEditorComponents, } from "./slots.js";
import { editorCss, editorScopeFor } from "./styles.js";
import { stableSerialize } from "./stable.js";
import { controlLabel, enumLabel, errorMessage, labeledError, messageFor, patternLabel, policyReason, sectionLabel, variantLabel, } from "./messages.js";
const DISCARD_COMMANDS = new Set(["design.reload", "design.applyPreset", "design.restore", "design.migrate"]);
const ACTION_KEY = {
    "design.options": "editor.options",
    "design.state": "editor.state",
    "design.setIdentity": "ui.identity",
    "design.setPattern": "ui.pattern",
    "design.setControl": "ui.controls",
    "design.setSection": "ui.sections",
    "design.reset": "editor.reset",
    "design.undo": "editor.undo",
    "design.redo": "editor.redo",
    "design.reload": "editor.reload",
    "design.save": "editor.save",
    "design.applyPreset": "editor.applyPreset",
    "design.publish": "editor.publish",
    "design.restore": "editor.restore",
    "design.migrate": "editor.migrate",
    "design.compare": "editor.compare",
    "design.revisions": "editor.revisions",
    "design.revision": "editor.revisions",
};
const FOCUSABLE = "button, [href], input, select, textarea, [tabindex]:not([tabindex=\"-1\"])";
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
function commandLabel(messages, command) {
    return messageFor(messages, ACTION_KEY[command] ?? "editor.title", "editor.title");
}
function isTextEntry(target) {
    if (!(target instanceof HTMLElement))
        return false;
    if (target.isContentEditable)
        return true;
    if (target.tagName === "TEXTAREA")
        return true;
    if (target.tagName === "INPUT") {
        const type = target.type;
        return !["button", "checkbox", "radio", "range", "submit", "reset", "file", "color"].includes(type);
    }
    return false;
}
function structuralSignature(config) {
    if (!config)
        return "";
    const prefs = {};
    for (const [pattern, profile] of Object.entries(config.preferences)) {
        const controls = profile.controls
            ? Object.fromEntries(Object.entries(profile.controls).filter(([, value]) => typeof value === "string"))
            : undefined;
        prefs[pattern] = {
            ...(controls && Object.keys(controls).length > 0 ? { controls } : {}),
            ...(profile.sections ? { sections: profile.sections } : {}),
        };
    }
    return JSON.stringify({ activePattern: config.activePattern, patterns: config.patterns, preferences: prefs });
}
function focusFirst(root) {
    if (!root)
        return;
    const candidates = [...root.querySelectorAll(FOCUSABLE)];
    const target = candidates.find(element => !element.hasAttribute("disabled") && element.getAttribute("aria-hidden") !== "true");
    if (target)
        target.focus();
    else if (root instanceof HTMLElement)
        root.focus();
}
function focusableInside(root) {
    if (!root)
        return [];
    return [...root.querySelectorAll(FOCUSABLE)]
        .filter(element => !element.hasAttribute("disabled") && element.getAttribute("aria-hidden") !== "true");
}
function formatPublishedAt(locale, iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime()))
        return iso;
    try {
        return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
    }
    catch {
        return iso;
    }
}
function EditorSection(props) {
    const { id, title, description, defaultOpen = true, onToggle, children } = props;
    const [open, setOpen] = useState(defaultOpen);
    const panelId = `${id}-panel`;
    return (_jsxs("section", { className: "me-section", "aria-labelledby": id, "data-open": open ? "true" : "false", children: [_jsx("h2", { id: id, children: _jsxs("button", { type: "button", className: "me-section-toggle", "aria-expanded": open, "aria-controls": panelId, onClick: () => {
                        const next = !open;
                        setOpen(next);
                        onToggle?.(next);
                    }, children: [_jsx("span", { children: title }), _jsx("span", { className: "me-chevron", "aria-hidden": "true", children: "\u25BE" })] }) }), description ? _jsx("p", { className: "me-hint me-section-description", children: description }) : null, _jsx("div", { id: panelId, className: "me-section-body", hidden: !open, children: children })] }));
}
function renderChangeList(messages, changes) {
    return changes.map(change => {
        const kind = messageFor(messages, `ui.kind.${change.kind}`, "ui.kind.changed");
        const effective = messageFor(messages, change.effective ? "ui.effective" : "ui.ineffective");
        return `${change.path.join(".")} (${kind}; ${effective})`;
    });
}
function optionReason(messages, locale, option) {
    const code = option.code ?? "editor.config-invalid";
    const base = errorMessage(messages, code);
    if (code === "contrast.insufficient" || code === "identity.incompatible") {
        return labeledError(code, messages, locale, option.reason);
    }
    return base;
}
function publishErrorText(messages, locale, errors) {
    return errors.map(item => formatDesignError(item, messages, locale)).join(" ");
}
export function DesignEditor(props) {
    const { session, preview, onWidthChange, chrome, components } = props;
    const reactId = useId();
    const instanceId = `me-${reactId.replace(/[^A-Za-z0-9_-]/g, "")}`;
    const previewKey = stableSerialize(preview);
    const validation = useMemo(() => validateEditorPreviewBinding(preview), [previewKey]);
    const binding = validation.ok ? validation.value : null;
    const [snapshot, setSnapshot] = useState(() => ({ state: session.state(), preferences: session.preferences() }));
    const state = snapshot.state;
    const preferences = snapshot.preferences;
    const messages = preferences.messages;
    const locale = preferences.locale;
    const t = useCallback((key, fallbackKey) => messageFor(messages, key, fallbackKey), [messages]);
    const rootRef = useRef(null);
    const actionBarRef = useRef(null);
    const chromeRef = useRef(null);
    const contentRef = useRef(null);
    const dialogRef = useRef(null);
    const dialogOpenerRef = useRef(null);
    const lastFocusRef = useRef(null);
    const dialogStateRef = useRef(null);
    const leaveResolversRef = useRef([]);
    const mountedRef = useRef(true);
    const commandChainRef = useRef(Promise.resolve(true));
    const hexPendingRef = useRef(null);
    const hexDirtyRef = useRef(false);
    const hexEditRef = useRef(0);
    const widthDirtyRef = useRef(false);
    const historyDirtyRef = useRef(false);
    const lastSessionRef = useRef(session);
    const stateRef = useRef(state);
    const preferencesRef = useRef(preferences);
    const sessionRef = useRef(session);
    const [sessionRevision, setSessionRevision] = useState(0);
    const [dialog, setDialogState] = useState(null);
    const setDialog = (next) => {
        dialogStateRef.current = next;
        setDialogState(next);
    };
    const [options, setOptions] = useState(null);
    const [optionsError, setOptionsError] = useState(null);
    const [error, setError] = useState(null);
    const [statusKey, setStatusKey] = useState(null);
    const [comparison, setComparison] = useState(null);
    const [revisions, setRevisions] = useState(null);
    const [revisionsLoading, setRevisionsLoading] = useState(false);
    const revisionsLoadedRef = useRef(false);
    const [presetId, setPresetId] = useState("");
    const [presetVersion, setPresetVersion] = useState("");
    const [presetMode, setPresetMode] = useState("merge");
    const [revisionNumber, setRevisionNumber] = useState("");
    const [revisionReplace, setRevisionReplace] = useState(false);
    const [revisionLimit, setRevisionLimit] = useState("10");
    const [revisionBefore, setRevisionBefore] = useState("");
    const [hexDraft, setHexDraft] = useState(() => (state.config ? toSrgbHex(state.config.identity.brand) : "#000000"));
    const [hexError, setHexError] = useState(null);
    const [widthDraft, setWidthDraft] = useState(() => String(preferences.values.previewDefaultWidth));
    const [widthError, setWidthError] = useState(null);
    const widthInputRef = useRef(null);
    const [historyDraft, setHistoryDraft] = useState(() => String(preferences.values.historyDepth));
    const [historyError, setHistoryError] = useState(null);
    const historyInputRef = useRef(null);
    const hexInputRef = useRef(null);
    const scopeClass = editorScopeFor(state.published?.resolution ?? null);
    const [mediaReduced, setMediaReduced] = useState(false);
    const mediaReducedRef = useRef(mediaReduced);
    const effectiveTheme = preferences.effective.theme;
    const effectiveMotion = mediaReduced ? "reduced" : preferences.effective.motion;
    const effectivePreviewTheme = preferences.effective.previewTheme;
    const effectivePreviewMotion = mediaReduced || preferences.effective.previewMotion === "reduced" ? "reduced" : "full";
    const previewUpdate = previewUpdateFor(state.resolution, effectivePreviewTheme, effectivePreviewMotion);
    const workingRef = useRef({
        getWorkingConfig: () => sessionRef.current.state().config,
        getWorkingLocale: () => sessionRef.current.preferences().locale,
        getWorkingTheme: () => sessionRef.current.preferences().effective.previewTheme,
        getWorkingMotion: () => mediaReducedRef.current ? "reduced" : sessionRef.current.preferences().effective.previewMotion,
    });
    const [coordinator] = useState(() => new PreviewCoordinator({
        initialBinding: binding,
        structuralSignature: () => structuralSignature(sessionRef.current.state().config),
        localeSignature: () => sessionRef.current.preferences().locale,
        publishedSignature: () => {
            const current = sessionRef.current.state();
            const effective = sessionRef.current.preferences().effective;
            return JSON.stringify([current.published?.revision ?? null, current.published?.resolution ?? null, effective.previewTheme, effective.previewMotion]);
        },
        needsInitialSubmit: () => {
            const current = sessionRef.current.state();
            return current.config !== null && (current.dirty || current.origin === "empty");
        },
        preferPublishedOnReady: () => preferencesRef.current.values.previewCompare === "published",
        onFocusEditor: () => {
            const chromeRoot = chromeRef.current;
            const chromeFocusable = focusableInside(chromeRoot);
            if (chromeFocusable.length > 0)
                chromeFocusable[0].focus();
            else
                focusFirst(actionBarRef.current);
        },
    }));
    const previewSync = useSyncExternalStore(coordinator.subscribe, coordinator.getSnapshot, coordinator.getSnapshot);
    // Refs are updated only when the render commits, never during a render that may be discarded.
    useBrowserLayoutEffect(() => {
        stateRef.current = state;
        preferencesRef.current = preferences;
        sessionRef.current = session;
        mediaReducedRef.current = mediaReduced;
    });
    // Subscribe to the single owner of state; listener snapshots are frozen and stable.
    useBrowserLayoutEffect(() => {
        const sync = () => {
            const next = { state: session.state(), preferences: session.preferences() };
            setSnapshot(previous => previous.state === next.state && previous.preferences === next.preferences ? previous : next);
        };
        const unsubscribe = session.subscribe(value => {
            setSnapshot(previous => previous.state === value.state && previous.preferences === value.preferences ? previous : { state: value.state, preferences: value.preferences });
        });
        sync();
        return unsubscribe;
    }, [session]);
    // A different session starts without revisions, comparison, dialogs or pending leaves of the previous one.
    useBrowserLayoutEffect(() => {
        if (lastSessionRef.current === session)
            return;
        lastSessionRef.current = session;
        setDialog(null);
        dialogOpenerRef.current = null;
        setComparison(null);
        setRevisions(null);
        setRevisionsLoading(false);
        revisionsLoadedRef.current = false;
        setOptions(null);
        setOptionsError(null);
        setError(null);
        setStatusKey(null);
        settleLeaveRequests({ status: "cancelled" });
        commandChainRef.current = Promise.resolve(true);
        hexPendingRef.current = null;
        setSessionRevision(value => value + 1);
        hexDirtyRef.current = false;
        widthDirtyRef.current = false;
        historyDirtyRef.current = false;
        const nextState = session.state();
        const nextPreferences = session.preferences();
        setHexDraft(nextState.config ? toSrgbHex(nextState.config.identity.brand) : "#000000");
        setHexError(null);
        setWidthDraft(String(nextPreferences.values.previewDefaultWidth));
        setWidthError(null);
        setHistoryDraft(String(nextPreferences.values.historyDepth));
        setHistoryError(null);
    }, [session]);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            settleLeaveRequests({ status: "cancelled" });
        };
    }, []);
    // System motion preference is reported to the session from a layout effect (before paint) and from media changes.
    useBrowserLayoutEffect(() => {
        if (typeof window === "undefined" || typeof window.matchMedia !== "function")
            return;
        const query = window.matchMedia("(prefers-reduced-motion: reduce)");
        const handle = () => {
            const reduced = query.matches;
            setMediaReduced(reduced);
            void sessionRef.current.updateSystemReducedMotion(reduced).catch(() => undefined);
        };
        setMediaReduced(query.matches);
        void sessionRef.current.updateSystemReducedMotion(query.matches).catch(() => undefined);
        if (typeof query.addEventListener === "function") {
            query.addEventListener("change", handle);
            return () => query.removeEventListener("change", handle);
        }
        if (typeof query.addListener === "function") {
            query.addListener(handle);
            return () => query.removeListener(handle);
        }
        return undefined;
    }, [session]);
    // Options projection for the current configuration; a refusal keeps the last displayed options.
    useEffect(() => {
        if (!state.config) {
            setOptions(null);
            setOptionsError(null);
            return;
        }
        let live = true;
        void session.execute("design.options", {}).then(result => {
            if (!live)
                return;
            if (result.ok && result.command === "design.options") {
                setOptions(result.value);
                setOptionsError(null);
            }
            else if (!result.ok) {
                setOptionsError(result.error);
            }
        }).catch(() => {
            if (live)
                setOptionsError({ code: "editor.infrastructure-failed" });
        });
        return () => { live = false; };
    }, [session, state.config, state.localRevision]);
    useEffect(() => {
        if (typeof document !== "undefined" && document.activeElement === hexInputRef.current && hexDirtyRef.current)
            return;
        if (state.config)
            setHexDraft(toSrgbHex(state.config.identity.brand));
        hexDirtyRef.current = false;
        setHexError(null);
    }, [state.config]);
    useEffect(() => {
        if (typeof document !== "undefined" && document.activeElement === widthInputRef.current && widthDirtyRef.current)
            return;
        setWidthDraft(String(preferences.values.previewDefaultWidth));
        widthDirtyRef.current = false;
        setWidthError(null);
    }, [preferences.values.previewDefaultWidth]);
    useEffect(() => {
        if (typeof document !== "undefined" && document.activeElement === historyInputRef.current && historyDirtyRef.current)
            return;
        setHistoryDraft(String(preferences.values.historyDepth));
        historyDirtyRef.current = false;
        setHistoryError(null);
    }, [preferences.values.historyDepth]);
    // Latest visual update of the preview (variables, range controls, preview theme/motion).
    useEffect(() => {
        coordinator.updateVisual(previewUpdate);
    }, [coordinator, state.resolution, effectivePreviewTheme, effectivePreviewMotion]);
    const structural = structuralSignature(state.config);
    // Structural and locale changes are coordinated serially through PreviewHost.
    useEffect(() => {
        coordinator.sync();
    }, [coordinator, structural, locale, effectivePreviewTheme, effectivePreviewMotion, state.published]);
    // The editor content behind a modal dialog is inert and hidden from assistive technology.
    useBrowserLayoutEffect(() => {
        const content = contentRef.current;
        if (!content)
            return;
        if (dialog) {
            content.setAttribute("inert", "");
            content.setAttribute("aria-hidden", "true");
        }
        else {
            content.removeAttribute("inert");
            content.removeAttribute("aria-hidden");
        }
        return () => {
            content.removeAttribute("inert");
            content.removeAttribute("aria-hidden");
        };
    }, [dialog]);
    // Modal dialog: trap Tab/Shift+Tab from any focus point and close with Escape anywhere in the document.
    useBrowserLayoutEffect(() => {
        if (!dialog)
            return;
        const scope = dialogRef.current;
        focusFirst(scope);
        const onKey = (event) => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                void closeDialog(dialog.kind, "cancel");
                return;
            }
            if (event.key !== "Tab")
                return;
            const items = focusableInside(scope);
            if (items.length === 0) {
                event.preventDefault();
                scope?.focus();
                return;
            }
            const first = items[0];
            const last = items[items.length - 1];
            const active = scope?.ownerDocument.activeElement;
            if (!scope?.contains(active ?? null)) {
                event.preventDefault();
                (event.shiftKey ? last : first).focus();
            }
            else if (event.shiftKey && active === first) {
                event.preventDefault();
                last.focus();
            }
            else if (!event.shiftKey && active === last) {
                event.preventDefault();
                first.focus();
            }
        };
        const outsidePointer = (event) => {
            const current = dialogRef.current;
            if (!current)
                return;
            const target = event.target;
            if (target instanceof Node && !current.contains(target)) {
                event.preventDefault();
                event.stopPropagation();
            }
        };
        const keepFocusInside = (event) => {
            if (dialogStateRef.current === null)
                return;
            const current = dialogRef.current;
            if (!current)
                return;
            const target = event.relatedTarget;
            if (target instanceof Node && current.contains(target))
                return;
            const active = current.ownerDocument.activeElement;
            if (active instanceof Node && current.contains(active) && active !== current)
                return;
            focusFirst(current);
        };
        document.addEventListener("keydown", onKey, true);
        document.addEventListener("pointerdown", outsidePointer, true);
        document.addEventListener("mousedown", outsidePointer, true);
        document.addEventListener("focusout", keepFocusInside, true);
        return () => {
            document.removeEventListener("keydown", onKey, true);
            document.removeEventListener("pointerdown", outsidePointer, true);
            document.removeEventListener("mousedown", outsidePointer, true);
            document.removeEventListener("focusout", keepFocusInside, true);
        };
    }, [dialog]);
    // Restore focus to the element that opened the dialog when it closes.
    const wasDialogRef = useRef(false);
    useBrowserLayoutEffect(() => {
        if (dialog) {
            wasDialogRef.current = true;
            return;
        }
        if (wasDialogRef.current) {
            wasDialogRef.current = false;
            const opener = dialogOpenerRef.current;
            dialogOpenerRef.current = null;
            if (opener && opener.isConnected)
                opener.focus();
            else {
                const fallback = lastFocusRef.current;
                if (fallback && fallback.isConnected)
                    fallback.focus();
            }
        }
    }, [dialog]);
    // beforeunload guard: the browser only shows its generic prompt.
    useEffect(() => {
        if (typeof window === "undefined")
            return;
        const guard = (event) => {
            const current = stateRef.current;
            if (!current.dirty && preferencesRef.current.values.leaveWithUnsaved !== "always-confirm")
                return;
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", guard);
        return () => window.removeEventListener("beforeunload", guard);
    }, []);
    function settleLeaveRequests(result) {
        const resolvers = leaveResolversRef.current;
        if (resolvers.length === 0)
            return;
        leaveResolversRef.current = [];
        for (const resolve of resolvers)
            resolve(result);
    }
    function openDialog(next) {
        if (next.kind !== "leave")
            settleLeaveRequests({ status: "cancelled" });
        if (dialogOpenerRef.current === null || !dialogOpenerRef.current.isConnected) {
            const active = typeof document !== "undefined" ? document.activeElement : null;
            if (active instanceof HTMLElement && rootRef.current?.contains(active))
                dialogOpenerRef.current = active;
            else if (lastFocusRef.current && lastFocusRef.current.isConnected)
                dialogOpenerRef.current = lastFocusRef.current;
            else
                dialogOpenerRef.current = null;
        }
        setDialog(next);
    }
    async function runCommand(command, input, envelope) {
        const targetSession = sessionRef.current;
        setError(null);
        setStatusKey(null);
        let result;
        try {
            result = await targetSession.execute(command, input, envelope);
        }
        catch {
            if (sessionRef.current === targetSession)
                setError({ code: "editor.infrastructure-failed" });
            return null;
        }
        if (sessionRef.current !== targetSession)
            return result;
        if (result.ok) {
            coordinator.sync();
            setStatusKey("result.ok");
            return result;
        }
        const commandError = result.error;
        if (commandError.code === "editor.confirmation-required" && commandError.confirmation && commandError.summary) {
            openDialog({
                kind: "confirm",
                command,
                input,
                envelope: envelope === undefined ? undefined : { ...envelope },
                token: commandError.confirmation,
                summary: commandError.summary,
            });
            return result;
        }
        if (commandError.code === "editor.unsaved-changes" && DISCARD_COMMANDS.has(command) && envelope?.discard !== true) {
            openDialog({
                kind: "discard",
                command: command,
                input,
                envelope: envelope === undefined ? undefined : { ...envelope },
            });
            return result;
        }
        setError(commandError);
        return result;
    }
    async function runSerializedCommand(command, input, envelope) {
        const targetSession = sessionRef.current;
        let result = null;
        const run = commandChainRef.current.then(async () => {
            if (sessionRef.current !== targetSession)
                return false;
            result = await runCommand(command, input, envelope);
            return result !== null && result.ok;
        }).catch(() => false);
        commandChainRef.current = run;
        await run;
        return sessionRef.current === targetSession ? result : null;
    }
    function requestLeaveFlow(request) {
        const targetSession = sessionRef.current;
        return new Promise(resolve => {
            void targetSession.requestLeave(request).then(result => {
                if (sessionRef.current !== targetSession || !mountedRef.current) {
                    resolve({ status: "cancelled" });
                    return;
                }
                if (result.status === "confirmation-required") {
                    settleLeaveRequests({ status: "cancelled" });
                    leaveResolversRef.current.push(resolve);
                    openDialog({ kind: "leave", request, token: result.confirmation, state: result.state });
                    return;
                }
                resolve(result);
            }).catch(() => {
                if (sessionRef.current === targetSession && mountedRef.current)
                    setError({ code: "editor.infrastructure-failed" });
                resolve({ status: "expired", reason: { writeDelivered: false } });
            });
        });
    }
    const requestLeaveApi = useCallback((request) => requestLeaveFlow(request), []);
    async function closeDialog(next, action) {
        const current = dialogStateRef.current;
        if (!current)
            return;
        const targetSession = sessionRef.current;
        setDialog(null);
        if (action === "cancel") {
            if (current.kind === "leave") {
                const resolvers = leaveResolversRef.current;
                let result = { status: "cancelled" };
                if (sessionRef.current === targetSession) {
                    try {
                        result = await targetSession.requestLeave({ intent: current.request.intent, decision: "cancel" });
                    }
                    catch {
                        result = { status: "cancelled" };
                    }
                }
                if (sessionRef.current !== targetSession)
                    result = { status: "cancelled" };
                for (const resolve of resolvers)
                    resolve(result);
                if (leaveResolversRef.current === resolvers)
                    leaveResolversRef.current = [];
            }
            return;
        }
        if (current.kind === "discard") {
            await runSerializedCommand(current.command, current.input, { ...(current.envelope ?? {}), discard: true });
            return;
        }
        if (current.kind === "confirm") {
            await runSerializedCommand(current.command, current.input, { ...(current.envelope ?? {}), confirmation: current.token });
            return;
        }
        if (current.kind === "leave") {
            const resolvers = leaveResolversRef.current;
            let result = { status: "cancelled" };
            if (sessionRef.current === targetSession) {
                try {
                    result = await targetSession.requestLeave({ intent: current.request.intent, decision: { confirmation: current.token } });
                }
                catch {
                    result = { status: "expired", reason: { writeDelivered: false } };
                }
            }
            if (sessionRef.current !== targetSession) {
                for (const resolve of resolvers)
                    resolve({ status: "cancelled" });
                return;
            }
            if (result.status === "stale")
                setError({ code: "editor.confirmation-stale" });
            for (const resolve of resolvers)
                resolve(result);
            if (leaveResolversRef.current === resolvers)
                leaveResolversRef.current = [];
        }
        void next;
    }
    async function handleReload() {
        const targetSession = sessionRef.current;
        const wasDirty = stateRef.current.dirty;
        const leave = await requestLeaveFlow({ intent: "reload" });
        if (sessionRef.current !== targetSession)
            return;
        if (leave.status === "allowed") {
            await runSerializedCommand("design.reload", {}, wasDirty ? { discard: true } : undefined);
        }
        else if (leave.status === "stale") {
            setError({ code: "editor.confirmation-stale" });
        }
    }
    async function handleLeave() {
        const targetSession = sessionRef.current;
        const leave = await requestLeaveFlow({ intent: "close" });
        if (sessionRef.current !== targetSession)
            return;
        if (leave.status === "allowed")
            setStatusKey("result.ok");
        else if (leave.status === "stale")
            setError({ code: "editor.confirmation-stale" });
    }
    async function handleUpdatePreference(key, value) {
        setError(null);
        setStatusKey(null);
        if (preferencesRef.current.lockedOptions.includes(key))
            return;
        const targetSession = sessionRef.current;
        try {
            const result = await targetSession.updatePreferences({ [key]: value });
            if (sessionRef.current !== targetSession)
                return;
            if (result.ok) {
                setStatusKey("result.ok");
                coordinator.sync();
            }
            else if (result.error.code === "editor.preferences-invalid")
                setError({ code: result.error.code, reason: result.error.reason });
            else
                setError({ code: result.error.code, reason: { writeDelivered: result.error.reason.writeDelivered } });
        }
        catch {
            if (sessionRef.current === targetSession)
                setError({ code: "editor.infrastructure-failed" });
        }
    }
    async function commitIdentity(patch) {
        const targetSession = sessionRef.current;
        const run = commandChainRef.current.then(async () => {
            if (sessionRef.current !== targetSession)
                return false;
            const config = targetSession.state().config;
            if (!config)
                return false;
            const current = config.identity;
            const identity = typeof patch === "function" ? patch(current) : { ...current, ...patch };
            const result = await runCommand("design.setIdentity", { identity });
            return sessionRef.current === targetSession && result !== null && result.ok;
        }).catch(() => false);
        commandChainRef.current = run;
        return run;
    }
    async function commitHex() {
        const targetSession = sessionRef.current;
        const parsed = fromSrgbHex(hexDraft.trim());
        if (!parsed.ok) {
            setHexError(formatDesignError(parsed.errors[0], messages, locale));
            return;
        }
        const normalized = hexDraft.trim().toLowerCase();
        const currentConfig = targetSession.state().config;
        if (!currentConfig)
            return;
        const currentHex = toSrgbHex(currentConfig.identity.brand);
        const pending = hexPendingRef.current;
        const returnsToCurrent = normalized === currentHex.toLowerCase();
        if (returnsToCurrent && (!pending || pending.key === normalized)) {
            hexDirtyRef.current = false;
            setHexError(null);
            return;
        }
        if (pending && pending.key === normalized) {
            await pending.promise;
            return;
        }
        const brand = returnsToCurrent ? currentConfig.identity.brand : parsed.value;
        const edit = hexEditRef.current;
        const promise = commitIdentity(identity => ({ ...identity, brand })).then(ok => {
            if (sessionRef.current !== targetSession)
                return ok;
            if (ok)
                setStatusKey("result.ok");
            const latest = targetSession.state().config;
            if (latest && (!hexPendingRef.current || hexPendingRef.current.promise === promise) && hexEditRef.current === edit) {
                setHexDraft(toSrgbHex(latest.identity.brand));
                hexDirtyRef.current = false;
            }
            if (ok)
                setHexError(null);
            return ok;
        });
        const entry = { key: normalized, promise };
        hexPendingRef.current = entry;
        try {
            await promise;
        }
        finally {
            if (hexPendingRef.current === entry)
                hexPendingRef.current = null;
        }
    }
    function validWidthDraftText(text, min, max) {
        if (text.trim() === "")
            return null;
        const parsed = Number(text);
        if (!Number.isInteger(parsed) || parsed < min || parsed > max)
            return null;
        return parsed;
    }
    async function commitWidthDraft() {
        if (locked("previewDefaultWidth"))
            return;
        const parsed = validWidthDraftText(widthDraft, 280, 2560);
        if (parsed === null) {
            setWidthError(t("ui.preview.widthRange"));
            return;
        }
        if (parsed === preferencesRef.current.values.previewDefaultWidth) {
            widthDirtyRef.current = false;
            setWidthError(null);
            return;
        }
        setError(null);
        setStatusKey(null);
        const targetSession = sessionRef.current;
        try {
            const result = await targetSession.updatePreferences({ previewDefaultWidth: parsed });
            if (sessionRef.current !== targetSession)
                return;
            if (result.ok) {
                setWidthDraft(String(result.value.values.previewDefaultWidth));
                widthDirtyRef.current = false;
                setWidthError(null);
                setStatusKey("result.ok");
            }
            else {
                const reason = "reason" in result.error ? result.error.reason : {};
                setWidthError(policyReason({ code: result.error.code, reason }, messages, locale));
                setError({ code: result.error.code, reason });
            }
        }
        catch {
            if (sessionRef.current !== targetSession)
                return;
            setWidthError(errorMessage(messages, "editor.infrastructure-failed"));
            setError({ code: "editor.infrastructure-failed" });
        }
    }
    function validHistoryDraftText(text) {
        if (text.trim() === "")
            return null;
        const parsed = Number(text);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200)
            return null;
        return parsed;
    }
    async function commitHistoryDraft() {
        if (locked("historyDepth"))
            return;
        const parsed = validHistoryDraftText(historyDraft);
        if (parsed === null) {
            setHistoryError(t("ui.historyDepthRange"));
            return;
        }
        if (parsed === preferencesRef.current.values.historyDepth) {
            historyDirtyRef.current = false;
            setHistoryError(null);
            return;
        }
        setError(null);
        setStatusKey(null);
        const targetSession = sessionRef.current;
        try {
            const result = await targetSession.updatePreferences({ historyDepth: parsed });
            if (sessionRef.current !== targetSession)
                return;
            if (result.ok) {
                setHistoryDraft(String(parsed));
                historyDirtyRef.current = false;
                setHistoryError(null);
                setStatusKey("result.ok");
            }
            else {
                const reason = "reason" in result.error ? result.error.reason : {};
                setHistoryError(policyReason({ code: result.error.code, reason }, messages, locale));
                setError({ code: result.error.code, reason });
            }
        }
        catch {
            if (sessionRef.current !== targetSession)
                return;
            setHistoryError(errorMessage(messages, "editor.infrastructure-failed"));
            setError({ code: "editor.infrastructure-failed" });
        }
    }
    async function handleApplyPreset() {
        await runSerializedCommand("design.applyPreset", { preset: { id: presetId, version: presetVersion }, mode: presetMode });
    }
    async function handleRestoreValue(value) {
        await runSerializedCommand("design.restore", { revision: value, ...(revisionReplace ? { replace: true } : {}) });
    }
    async function handleRestore() {
        const parsed = Number(revisionNumber);
        const value = Number.isFinite(parsed) ? parsed : revisionNumber;
        await handleRestoreValue(value);
    }
    async function handleCompare() {
        const targetSession = sessionRef.current;
        const result = await runCommand("design.compare", { from: "head", to: "draft" });
        if (sessionRef.current !== targetSession)
            return;
        if (result?.ok && result.command === "design.compare") {
            setComparison(result.value);
        }
        else if (result && !result.ok) {
            setComparison(null);
        }
    }
    async function handleRevisions() {
        if (revisionsLoading)
            return;
        const targetSession = sessionRef.current;
        setRevisionsLoading(true);
        try {
            const limit = Number(revisionLimit);
            const before = revisionBefore.trim() === "" ? undefined : Number(revisionBefore);
            const result = await runCommand("design.revisions", { limit: Number.isFinite(limit) ? limit : 0, ...(before !== undefined && Number.isFinite(before) ? { before } : {}) });
            if (sessionRef.current !== targetSession)
                return;
            if (result?.ok && result.command === "design.revisions") {
                setRevisions(result.value.map(item => ({ number: item.number, publishedAt: item.publishedAt, actor: item.actor, restoredFrom: item.restoredFrom })));
            }
            else if (result && !result.ok) {
                setRevisions(null);
            }
        }
        finally {
            if (sessionRef.current === targetSession) {
                revisionsLoadedRef.current = true;
                setRevisionsLoading(false);
            }
        }
    }
    const ButtonSlot = components?.button ?? EditorButton;
    const DialogSlot = components?.dialog ?? EditorDialog;
    const RadioSlot = components?.radioGroup ?? EditorRadioGroup;
    const SelectSlot = components?.select ?? EditorSelect;
    void nativeEditorComponents;
    const optionSelect = (key, labelKey, values, current, locked, onValueChange) => {
        const optionsList = values.map(value => ({
            value,
            label: key === "locale" ? value : enumLabel(messages, value),
        }));
        return (_jsx(SelectSlot, { label: t(labelKey), description: locked ? t("ui.locked") : undefined, disabled: locked, value: current, options: optionsList, onValueChange: value => { if (!locked)
                onValueChange(value); } }, key));
    };
    const locked = (key) => preferences.lockedOptions.includes(key);
    const published = state.published;
    const publishedInvalid = published !== null && (published.resolution === null || Array.isArray(published.resolution));
    const publishedErrorText = publishedInvalid && Array.isArray(published?.resolution)
        ? publishErrorText(messages, locale, published.resolution)
        : publishedInvalid ? t("error.editor.config-invalid") : null;
    const css = editorCss({
        scope: scopeClass,
        theme: effectiveTheme,
        motion: effectiveMotion,
        panel: preferences.values.editorPanel,
        resolution: published?.resolution ?? null,
    });
    const controlGroups = options ? (_jsx("div", { className: "me-stack", children: Object.entries(options.controls).map(([id, control]) => {
            const label = controlLabel(messages, preferences.labels, state.config?.activePattern ?? "", id);
            if (control.kind === "choice") {
                const current = String(control.effective);
                const optionList = control.values.map(option => {
                    const value = String(option.value);
                    return {
                        value,
                        label: enumLabel(messages, value),
                        disabled: !option.allowed,
                        reason: option.allowed ? undefined : optionReason(messages, locale, option),
                    };
                });
                return (_jsx(RadioSlot, { label: label, value: current, options: optionList, onValueChange: value => {
                        const chosen = control.values.find(option => String(option.value) === value);
                        if (!chosen || !chosen.allowed)
                            return;
                        void runSerializedCommand("design.setControl", { control: id, value: chosen.value });
                    } }, id));
            }
            return (_jsx(RangeControl, { resetKey: sessionRevision, label: label, value: (() => {
                    const stored = state.config?.preferences?.[state.config.activePattern]?.controls?.[id];
                    return typeof stored === "number" ? stored : Number(control.effective);
                })(), min: control.min, max: control.max, step: control.step, unit: control.unit, onCommit: async (value) => {
                    const result = await runSerializedCommand("design.setControl", { control: id, value });
                    return result !== null && result.ok;
                } }, id));
        }) })) : state.config && !optionsError ? (_jsx("p", { className: "me-hint", role: "status", children: t("ui.loading") })) : (_jsx("p", { className: "me-hint", children: t("ui.noOptions") }));
    const identity = state.config?.identity ?? null;
    const activePatternId = state.config?.activePattern ?? "";
    const limits = identityLimits(session.manifest, activePatternId);
    const outOfLimit = (value, bound) => value < bound.min || value > bound.max;
    const limitReason = (value, bound) => outOfLimit(value, bound)
        ? labeledError("identity.incompatible", messages, locale, { pattern: activePatternId, max: bound.max })
        : undefined;
    const fontOptions = (options?.fonts ?? (identity ? [{ id: identity.fonts, available: true }] : [])).map(font => ({ value: font.id, label: font.id }));
    const patternIds = [...new Set([
            ...(session.manifest?.patterns ?? []).map(pattern => pattern.id),
            ...Object.keys(state.config?.patterns ?? {}),
        ])];
    const patternOptions = patternIds.map(pattern => ({
        value: pattern,
        label: patternLabel(messages, preferences.labels, pattern),
    }));
    const sectionTypeCounts = new Map();
    for (const section of Object.values(options?.sections ?? {})) {
        sectionTypeCounts.set(section.type, (sectionTypeCounts.get(section.type) ?? 0) + 1);
    }
    const sectionName = (id, type) => {
        const base = sectionLabel(messages, type);
        return (sectionTypeCounts.get(type) ?? 0) > 1 ? `${base} (${id})` : base;
    };
    const suspendedView = options && options.suspended.length > 0 ? (_jsx("div", { className: "me-stack", children: options.suspended.map(bucket => (_jsxs("div", { children: [_jsx("h3", { children: patternLabel(messages, preferences.labels, bucket.pattern) }), _jsxs("ul", { className: "me-list", children: [Object.entries(bucket.controls ?? {}).map(([id, value]) => (_jsx("li", { children: `${controlLabel(messages, preferences.labels, bucket.pattern, id)}: ${enumLabel(messages, String(value))}` }, `c-${id}`))), Object.entries(bucket.sections ?? {}).map(([id, value]) => {
                            const repeated = Object.values(bucket.sections ?? {}).filter(item => item.type === value.type).length > 1;
                            const name = repeated ? `${sectionLabel(messages, value.type)} (${id})` : sectionLabel(messages, value.type);
                            return _jsx("li", { children: `${name}: ${variantLabel(messages, preferences.labels, value.variant, value.type)}` }, `s-${id}`);
                        })] })] }, bucket.pattern))) })) : (_jsx("p", { className: "me-hint", children: t("ui.suspended.empty") }));
    const summary = dialog?.kind === "confirm" ? dialog.summary : null;
    const dialogTitle = dialog?.kind === "confirm"
        ? t("ui.confirmation.title")
        : dialog?.kind === "discard"
            ? t("ui.discard.title")
            : dialog?.kind === "leave"
                ? (dialog.request.intent === "reload" ? t("ui.reload.title") : t("ui.leave.title"))
                : undefined;
    const dialogDescription = dialog?.kind === "confirm"
        ? t("ui.confirmation.description")
        : dialog?.kind === "discard"
            ? t("ui.discard.description")
            : dialog?.kind === "leave"
                ? t("ui.leave.description")
                : undefined;
    const dialogChildren = dialog ? (_jsxs("div", { className: "me-stack", children: [summary ? (_jsxs("dl", { children: [_jsx("dt", { children: t("ui.summary.command") }), _jsx("dd", { children: commandLabel(messages, summary.command) }), _jsx("dt", { children: t("ui.summary.draftVersion") }), _jsx("dd", { children: summary.draftVersion ?? "—" }), _jsx("dt", { children: t("ui.summary.head") }), _jsx("dd", { children: summary.head ?? "—" }), summary.changes ? (_jsxs(_Fragment, { children: [_jsx("dt", { children: t("ui.summary.changes") }), _jsx("dd", { children: summary.changes.length === 0 ? t("ui.summary.noChanges") : (_jsx("ul", { children: renderChangeList(messages, summary.changes).map((line, index) => _jsx("li", { children: line }, index)) })) })] })) : null, summary.changesError ? (_jsxs(_Fragment, { children: [_jsx("dt", { children: t("ui.summary.changesError") }), _jsx("dd", { children: errorMessage(messages, summary.changesError.code) })] })) : null, summary.losses ? (_jsxs(_Fragment, { children: [_jsx("dt", { children: t("ui.summary.losses") }), _jsx("dd", { children: _jsx("ul", { children: summary.losses.map((loss, index) => (_jsx("li", { children: `${patternLabel(messages, preferences.labels, loss.pattern)} · ${loss.pattern}/${loss.profile} ${loss.kind} ${loss.id} = ${String(loss.value)}` }, index))) }) })] })) : null] })) : null, dialog.kind === "leave" && dialog.state.changes.length > 0 ? (_jsx("ul", { children: renderChangeList(messages, dialog.state.changes).map((line, index) => _jsx("li", { children: line }, index)) })) : null, _jsxs("div", { className: "me-actions", children: [_jsx(ButtonSlot, { label: t("ui.confirm"), onAction: () => void closeDialog(dialog.kind, "confirm"), children: t("ui.confirm") }), _jsx(ButtonSlot, { label: t("ui.cancel"), onAction: () => void closeDialog(dialog.kind, "cancel"), children: t("ui.cancel") })] })] })) : null;
    const displayError = error ?? optionsError;
    const errorText = displayError
        ? (displayError.errors && displayError.errors.length > 0
            ? publishErrorText(messages, locale, displayError.errors)
            : policyReason(displayError, messages, locale))
        : null;
    const unsavedChanges = useMemo(() => {
        if (!state.config || !state.baseline)
            return [];
        const diff = diffDesign(state.baseline, state.config, session.manifest === undefined ? undefined : { manifest: session.manifest });
        return diff.ok ? diff.value : [];
    }, [state.config, state.baseline, session.manifest]);
    const modesOptions = [
        { value: "working", label: t("ui.work") },
        { value: "published", label: t("ui.published") },
    ];
    const previewMode = previewSync.desiredMode;
    const previewTargetChoice = binding ? choosePreviewTarget(binding, previewMode, previewSync.confirmedPath ?? binding.initial.path) : null;
    const dialogComponent = dialog ? (_jsx("div", { className: "me-dialog-backdrop", onPointerDown: event => { if (event.target === event.currentTarget)
            event.preventDefault(); }, onMouseDown: event => { if (event.target === event.currentTarget)
            event.preventDefault(); }, onClick: event => { if (event.target === event.currentTarget)
            event.stopPropagation(); }, children: _jsx("div", { ref: dialogRef, tabIndex: -1, children: _jsx(DialogSlot, { label: dialogTitle, description: dialogDescription, open: true, onOpenChange: open => { if (!open && dialogStateRef.current)
                    void closeDialog(dialogStateRef.current.kind, "cancel"); }, children: dialogChildren }) }) })) : null;
    if (!validation.ok) {
        const invalidMessages = session.preferences().messages;
        return (_jsxs("div", { lang: locale, className: scopeClass, "data-editor-theme": effectiveTheme, "data-editor-motion": effectiveMotion, "data-editor-panel": preferences.values.editorPanel, children: [_jsx("style", { dangerouslySetInnerHTML: { __html: css } }), _jsx("div", { role: "alert", className: "me-error", children: messageFor(invalidMessages, "error.editor.config-invalid") })] }));
    }
    return (_jsx(PreviewCoordinatorContext.Provider, { value: coordinator, children: _jsxs("div", { ref: rootRef, lang: locale, className: scopeClass, "data-editor-theme": effectiveTheme, "data-editor-motion": effectiveMotion, "data-editor-panel": preferences.values.editorPanel, "data-editor-density": preferences.values.editorDensity, "data-preview-status": previewSync.status, "data-preview-confirmed": previewSync.confirmedMode ?? "none", onFocusCapture: event => {
                if (event.target instanceof HTMLElement)
                    lastFocusRef.current = event.target;
            }, onKeyDown: event => {
                if (dialogStateRef.current !== null)
                    return;
                if (!(event.ctrlKey || event.metaKey) || event.altKey)
                    return;
                if (isTextEntry(event.target))
                    return;
                const key = event.key.toLowerCase();
                if (key !== "z")
                    return;
                event.preventDefault();
                if (event.shiftKey)
                    void runSerializedCommand("design.redo", {});
                else
                    void runSerializedCommand("design.undo", {});
            }, children: [_jsx("style", { dangerouslySetInnerHTML: { __html: css } }), _jsxs("div", { ref: contentRef, children: [_jsxs("header", { children: [chrome ? (_jsx("div", { ref: chromeRef, className: "me-chrome", children: chrome({ requestLeave: requestLeaveApi, published: published ?? null }) })) : null, _jsx("h1", { children: t("editor.title") }), _jsxs("p", { className: "me-status me-inline", children: [_jsx("span", { className: state.dirty ? "me-badge me-badge-strong me-dirty" : "me-badge", children: state.dirty ? t("ui.dirty") : t("ui.saved") }), _jsx("span", { className: "me-badge", children: t(`ui.origin.${state.origin}`) }), _jsx("span", { className: "me-muted", children: published ? `${t("ui.revision")} ${published.revision}` : t("ui.noPublished") })] }), publishedInvalid && publishedErrorText ? (_jsx("div", { role: "alert", className: "me-error", children: publishedErrorText })) : null, _jsxs("div", { ref: actionBarRef, className: "me-actions", role: "toolbar", "aria-label": t("editor.title"), children: [_jsxs("div", { className: "me-action-group", children: [_jsx(ButtonSlot, { label: t("editor.undo"), disabled: !state.canUndo, onAction: () => { void runSerializedCommand("design.undo", {}); }, children: t("editor.undo") }), _jsx(ButtonSlot, { label: t("editor.redo"), disabled: !state.canRedo, onAction: () => { void runSerializedCommand("design.redo", {}); }, children: t("editor.redo") }), _jsx(ButtonSlot, { label: t("editor.reset"), onAction: () => { void runSerializedCommand("design.reset", {}); }, children: t("editor.reset") })] }), _jsxs("div", { className: "me-action-group", children: [_jsx(ButtonSlot, { label: t("editor.save"), onAction: () => { void runSerializedCommand("design.save", {}); }, children: t("editor.save") }), _jsx(ButtonSlot, { label: t("editor.reload"), onAction: () => { void handleReload(); }, children: t("editor.reload") }), _jsx("span", { className: "me-primary-action", children: _jsx(ButtonSlot, { label: t("editor.publish"), onAction: () => { void runSerializedCommand("design.publish", {}); }, children: t("editor.publish") }) })] }), _jsxs("div", { className: "me-action-group", children: [_jsx(ButtonSlot, { label: t("editor.migrate"), onAction: () => { void runSerializedCommand("design.migrate", {}); }, children: t("editor.migrate") }), _jsx(ButtonSlot, { label: t("editor.leave"), onAction: () => { void handleLeave(); }, children: t("editor.leave") })] })] }), _jsx("div", { role: "status", "aria-live": "polite", className: "me-hint", children: statusKey ? t(statusKey) : "" }), errorText ? _jsxs("div", { role: "alert", className: "me-error", children: [errorText, displayError?.code === "editor.unsaved-changes" ? ` ${t("ui.saveFirst")}` : ""] }) : null, previewSync.error ? (_jsx("div", { role: "alert", className: "me-error", children: `${t("ui.preview.error")}: ${previewSync.error.reason?.reason === "missing-target" ? t("ui.preview.compare.unavailable") : errorMessage(messages, previewSync.error.code)}` })) : null] }), _jsxs("div", { className: "me-layout", children: [_jsxs("main", { className: "me-stack me-main", children: [_jsxs(EditorSection, { id: `${instanceId}-identity`, title: t("ui.identity"), description: t("ui.identity.description"), defaultOpen: true, children: [identity ? (_jsxs("fieldset", { children: [_jsx("legend", { children: t("ui.brand") }), _jsxs("div", { className: "me-field", children: [_jsx("label", { htmlFor: `${instanceId}-hex`, children: t("ui.brandHex") }), _jsx("input", { ref: hexInputRef, id: `${instanceId}-hex`, type: "text", value: hexDraft, "aria-invalid": hexError ? "true" : undefined, "aria-describedby": hexError ? `${instanceId}-hex-error` : undefined, onChange: event => { hexDirtyRef.current = true; hexEditRef.current++; setHexDraft(event.currentTarget.value); }, onBlur: () => { void commitHex(); }, onKeyDown: event => {
                                                                        if (event.key === "Enter") {
                                                                            event.preventDefault();
                                                                            void commitHex();
                                                                        }
                                                                    } }), hexError ? _jsx("span", { id: `${instanceId}-hex-error`, role: "alert", className: "me-reason", children: hexError }) : null] }), _jsx(RangeControl, { resetKey: sessionRevision, label: t("ui.brandLightness"), value: identity.brand.l, min: limits.brand.l.min, max: limits.brand.l.max, step: limits.brand.l.step, unit: "", disabled: outOfLimit(identity.brand.l, limits.brand.l), reason: limitReason(identity.brand.l, limits.brand.l), onCommit: value => commitIdentity(current => ({ ...current, brand: { ...current.brand, l: value } })) }, "brand-l"), _jsx(RangeControl, { resetKey: sessionRevision, label: t("ui.brandChroma"), value: identity.brand.c, min: limits.brand.c.min, max: limits.brand.c.max, step: limits.brand.c.step, unit: "", disabled: outOfLimit(identity.brand.c, limits.brand.c), reason: limitReason(identity.brand.c, limits.brand.c), onCommit: value => commitIdentity(current => ({ ...current, brand: { ...current.brand, c: value } })) }, "brand-c"), _jsx(RangeControl, { resetKey: sessionRevision, label: t("ui.brandHue"), value: identity.brand.h, min: limits.brand.h.min, max: limits.brand.h.max, step: limits.brand.h.step, unit: "\u00B0", disabled: outOfLimit(identity.brand.h, limits.brand.h), reason: limitReason(identity.brand.h, limits.brand.h), onCommit: value => commitIdentity(current => ({ ...current, brand: { ...current.brand, h: value } })) }, "brand-h")] })) : null, identity ? (_jsxs("fieldset", { children: [_jsx("legend", { children: t("ui.identity") }), _jsx(SelectSlot, { label: t("ui.contrast"), value: identity.contrast, options: [{ value: "standard", label: t("ui.contrast.standard") }, { value: "high", label: t("ui.contrast.high") }], onValueChange: value => { if (value === "standard" || value === "high")
                                                                void commitIdentity({ contrast: value }); } }), _jsx(SelectSlot, { label: t("ui.fonts"), value: identity.fonts, options: fontOptions, onValueChange: value => {
                                                                if (!fontOptions.some(option => option.value === value) || value === identity.fonts)
                                                                    return;
                                                                void commitIdentity({ fonts: value });
                                                            } }), _jsx(RangeControl, { resetKey: sessionRevision, label: t("ui.space"), value: identity.space, min: limits.space.min, max: limits.space.max, step: limits.space.step, unit: "px", disabled: outOfLimit(identity.space, limits.space), reason: limitReason(identity.space, limits.space), onCommit: value => commitIdentity(current => ({ ...current, space: value })) }, "space"), _jsx(RangeControl, { resetKey: sessionRevision, label: t("ui.radius"), value: identity.radius, min: limits.radius.min, max: limits.radius.max, step: limits.radius.step, unit: "px", disabled: outOfLimit(identity.radius, limits.radius), reason: limitReason(identity.radius, limits.radius), onCommit: value => commitIdentity(current => ({ ...current, radius: value })) }, "radius"), _jsx(RangeControl, { resetKey: sessionRevision, label: t("ui.motion"), value: identity.motion, min: limits.motion.min, max: limits.motion.max, step: limits.motion.step, unit: "ms", disabled: outOfLimit(identity.motion, limits.motion), reason: limitReason(identity.motion, limits.motion), onCommit: value => commitIdentity(current => ({ ...current, motion: value })) }, "motion")] })) : null] }), _jsx(EditorSection, { id: `${instanceId}-pattern`, title: t("ui.pattern"), description: t("ui.pattern.description"), defaultOpen: true, children: state.config ? (_jsx(SelectSlot, { label: t("ui.pattern"), value: state.config.activePattern, options: patternOptions, onValueChange: pattern => {
                                                    const config = stateRef.current.config;
                                                    const manifestVersion = sessionRef.current.manifest?.patterns.find(item => item.id === pattern)?.version;
                                                    const version = config?.patterns[pattern] ?? manifestVersion;
                                                    if (version === undefined)
                                                        return;
                                                    void runSerializedCommand("design.setPattern", { pattern, version });
                                                } })) : null }), _jsxs(EditorSection, { id: `${instanceId}-controls`, title: t("ui.controls"), description: t("ui.controls.description"), defaultOpen: true, children: [controlGroups, _jsxs("div", { className: "me-stack", children: [_jsx("h3", { children: t("ui.suspended") }), suspendedView] })] }), _jsx(EditorSection, { id: `${instanceId}-sections`, title: t("ui.sections"), description: t("ui.sections.description"), defaultOpen: true, children: options ? Object.entries(options.sections).map(([id, section]) => {
                                                const encode = (pattern, variant) => JSON.stringify({ pattern: pattern ?? null, variant });
                                                const optionsList = section.values.map(option => ({
                                                    value: encode(option.pattern, option.variant),
                                                    label: `${option.pattern ? `${patternLabel(messages, preferences.labels, option.pattern)} · ` : ""}${variantLabel(messages, preferences.labels, option.variant, section.type)}`,
                                                    disabled: !option.allowed,
                                                    reason: option.allowed ? undefined : optionReason(messages, locale, option),
                                                }));
                                                return (_jsx(RadioSlot, { label: sectionName(id, section.type), value: encode(section.pattern, section.effective), options: optionsList, onValueChange: encoded => {
                                                        let parsed;
                                                        try {
                                                            parsed = JSON.parse(encoded);
                                                        }
                                                        catch {
                                                            return;
                                                        }
                                                        const chosen = section.values.find(option => (option.pattern ?? null) === parsed.pattern && option.variant === parsed.variant);
                                                        if (!chosen || !chosen.allowed)
                                                            return;
                                                        void runSerializedCommand("design.setSection", { section: id, variant: chosen.variant, ...(chosen.pattern ? { pattern: chosen.pattern } : {}) });
                                                    } }, id));
                                            }) : null }), _jsxs(EditorSection, { id: `${instanceId}-presets`, title: t("ui.presets"), description: t("ui.presets.description"), defaultOpen: false, children: [_jsxs("ul", { className: "me-form-list", children: [_jsxs("li", { className: "me-field", children: [_jsx("label", { htmlFor: `${instanceId}-preset-id`, children: t("ui.presetId") }), _jsx("input", { id: `${instanceId}-preset-id`, type: "text", value: presetId, onChange: event => setPresetId(event.currentTarget.value) })] }), _jsxs("li", { className: "me-field", children: [_jsx("label", { htmlFor: `${instanceId}-preset-version`, children: t("ui.presetVersion") }), _jsx("input", { id: `${instanceId}-preset-version`, type: "text", value: presetVersion, onChange: event => setPresetVersion(event.currentTarget.value) })] }), _jsx("li", { className: "me-field", children: _jsx(SelectSlot, { label: t("ui.presetMode"), value: presetMode, options: [{ value: "merge", label: t("ui.mode.merge") }, { value: "replace", label: t("ui.mode.replace") }], onValueChange: value => { if (value === "merge" || value === "replace")
                                                                    setPresetMode(value); } }) })] }), _jsx("div", { className: "me-actions", children: _jsx(ButtonSlot, { label: t("editor.applyPreset"), onAction: () => { void handleApplyPreset(); }, disabled: presetId === "" || presetVersion === "", children: t("editor.applyPreset") }) })] }), _jsxs(EditorSection, { id: `${instanceId}-revisions`, title: t("ui.revisions"), description: t("ui.revisions.description"), defaultOpen: false, onToggle: open => { if (open && !revisionsLoadedRef.current && !revisionsLoading)
                                                void handleRevisions(); }, children: [revisionsLoading ? _jsx("p", { className: "me-hint", role: "status", children: t("ui.revisions.loading") }) : null, revisions === null ? null : revisions.length === 0 ? (_jsx("p", { className: "me-hint", children: t("ui.revisions.empty") })) : (_jsx("ul", { className: "me-list me-revision-list", children: revisions.map(item => (_jsxs("li", { children: [_jsxs("div", { className: "me-list-main", children: [_jsx("span", { className: "me-badge", children: `#${item.number}` }), _jsx("span", { children: formatPublishedAt(locale, item.publishedAt) }), _jsx("span", { className: "me-muted", children: `${t("ui.revisions.by")} ${item.actor}` }), item.restoredFrom === null ? null : (_jsx("span", { className: "me-muted", children: `${t("ui.revisions.restoredFrom")} #${item.restoredFrom}` }))] }), _jsx(ButtonSlot, { label: `${t("editor.restore")} #${item.number}`, onAction: () => { void handleRestoreValue(item.number); }, children: `${t("editor.restore")} #${item.number}` })] }, item.number))) })), _jsx("div", { className: "me-actions", children: _jsx(ButtonSlot, { label: t("editor.revisions"), onAction: () => { void handleRevisions(); }, children: t("editor.revisions") }) }), _jsx("h3", { children: t("ui.revisions.manual") }), _jsxs("ul", { className: "me-form-list", children: [_jsxs("li", { className: "me-field", children: [_jsx("label", { htmlFor: `${instanceId}-revision-number`, children: t("ui.revisionNumber") }), _jsx("input", { id: `${instanceId}-revision-number`, type: "text", value: revisionNumber, onChange: event => setRevisionNumber(event.currentTarget.value) })] }), _jsx("li", { className: "me-field", children: _jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: revisionReplace, onChange: event => setRevisionReplace(event.currentTarget.checked) }), _jsx("span", { children: t("ui.revisionReplace") })] }) }), _jsxs("li", { className: "me-field", children: [_jsx("label", { htmlFor: `${instanceId}-revision-limit`, children: t("ui.revisions.limit") }), _jsx("input", { id: `${instanceId}-revision-limit`, type: "number", min: 1, max: 200, value: revisionLimit, onChange: event => setRevisionLimit(event.currentTarget.value) })] }), _jsxs("li", { className: "me-field", children: [_jsx("label", { htmlFor: `${instanceId}-revision-before`, children: t("ui.revisions.before") }), _jsx("input", { id: `${instanceId}-revision-before`, type: "number", min: 1, value: revisionBefore, onChange: event => setRevisionBefore(event.currentTarget.value) })] })] }), _jsx("div", { className: "me-actions", children: _jsx(ButtonSlot, { label: t("editor.restore"), onAction: () => { void handleRestore(); }, children: t("editor.restore") }) })] }), _jsxs(EditorSection, { id: `${instanceId}-compare`, title: t("ui.compare.title"), description: t("ui.compare.description"), defaultOpen: false, children: [_jsx(ButtonSlot, { label: t("ui.compare.run"), onAction: () => { void handleCompare(); }, children: t("editor.compare") }), comparison ? (_jsxs(_Fragment, { children: [_jsx("h3", { children: t("ui.preview.compare") }), comparison.length === 0 ? _jsx("p", { children: t("ui.summary.noChanges") }) : (_jsx("ul", { className: "me-list", children: renderChangeList(messages, comparison).map((line, index) => _jsx("li", { children: line }, index)) }))] })) : null, unsavedChanges.length > 0 ? (_jsxs(_Fragment, { children: [_jsx("h3", { children: t("ui.preview.changes") }), _jsx("ul", { className: "me-list", children: renderChangeList(messages, unsavedChanges).map((line, index) => _jsx("li", { children: line }, index)) })] })) : null] }), _jsxs(EditorSection, { id: `${instanceId}-preferences`, title: t("ui.preferences"), description: t("ui.preferences.description"), defaultOpen: false, children: [optionSelect("locale", "pref.locale", preferences.availableLocales, preferences.locale, locked("locale"), value => { void handleUpdatePreference("locale", value); }), optionSelect("theme", "pref.theme", ["light", "dark", "system", "inherit"], preferences.values.theme, locked("theme"), value => { void handleUpdatePreference("theme", value); }), optionSelect("motion", "pref.motion", ["full", "reduced", "system"], preferences.values.motion, locked("motion"), value => { void handleUpdatePreference("motion", value); }), optionSelect("editorDensity", "pref.editorDensity", ["comfortable", "compact"], preferences.values.editorDensity, locked("editorDensity"), value => { void handleUpdatePreference("editorDensity", value); }), optionSelect("editorPanel", "pref.editorPanel", ["start", "end"], preferences.values.editorPanel, locked("editorPanel"), value => { void handleUpdatePreference("editorPanel", value); }), optionSelect("previewTheme", "pref.previewTheme", ["editor", "light", "dark", "system"], preferences.values.previewTheme, locked("previewTheme"), value => { void handleUpdatePreference("previewTheme", value); }), optionSelect("previewMotion", "pref.previewMotion", ["editor", "full", "reduced"], preferences.values.previewMotion, locked("previewMotion"), value => { void handleUpdatePreference("previewMotion", value); }), optionSelect("previewCompare", "pref.previewCompare", ["working", "published"], preferences.values.previewCompare, locked("previewCompare"), value => { void handleUpdatePreference("previewCompare", value); }), optionSelect("undoAfterSave", "pref.undoAfterSave", ["keep", "clear"], preferences.values.undoAfterSave, locked("undoAfterSave"), value => { void handleUpdatePreference("undoAfterSave", value); }), optionSelect("leaveWithUnsaved", "pref.leaveWithUnsaved", ["confirm", "always-confirm"], preferences.values.leaveWithUnsaved, locked("leaveWithUnsaved"), value => { void handleUpdatePreference("leaveWithUnsaved", value); }), _jsxs("div", { className: "me-field", children: [_jsx("label", { htmlFor: `${instanceId}-preview-width`, children: t("pref.previewDefaultWidth") }), _jsx("input", { ref: widthInputRef, id: `${instanceId}-preview-width`, type: "number", min: 280, max: 2560, step: 1, value: widthDraft, "aria-disabled": locked("previewDefaultWidth") ? "true" : undefined, readOnly: locked("previewDefaultWidth"), "aria-invalid": widthError ? "true" : undefined, "aria-describedby": [locked("previewDefaultWidth") ? `${instanceId}-preview-width-desc` : undefined, widthError ? `${instanceId}-preview-width-error` : undefined]
                                                                .filter(Boolean).join(" ") || undefined, onChange: event => {
                                                                if (locked("previewDefaultWidth"))
                                                                    return;
                                                                const text = event.currentTarget.value;
                                                                widthDirtyRef.current = true;
                                                                setWidthDraft(text);
                                                                setWidthError(validWidthDraftText(text, 280, 2560) === null ? t("ui.preview.widthRange") : null);
                                                            }, onBlur: () => { void commitWidthDraft(); }, onKeyDown: event => {
                                                                if (event.key === "Enter") {
                                                                    event.preventDefault();
                                                                    void commitWidthDraft();
                                                                }
                                                            } }), locked("previewDefaultWidth") ? _jsx("span", { id: `${instanceId}-preview-width-desc`, className: "me-reason", children: t("ui.locked") }) : null, widthError ? _jsx("span", { id: `${instanceId}-preview-width-error`, role: "alert", className: "me-reason", children: widthError }) : null] }), _jsxs("div", { className: "me-field", children: [_jsx("label", { htmlFor: `${instanceId}-history-depth`, children: t("pref.historyDepth") }), _jsx("input", { ref: historyInputRef, id: `${instanceId}-history-depth`, type: "number", min: 1, max: 200, step: 1, value: historyDraft, "aria-disabled": locked("historyDepth") ? "true" : undefined, readOnly: locked("historyDepth"), "aria-invalid": historyError ? "true" : undefined, "aria-describedby": [locked("historyDepth") ? `${instanceId}-history-depth-desc` : undefined, historyError ? `${instanceId}-history-depth-error` : undefined]
                                                                .filter(Boolean).join(" ") || undefined, onChange: event => {
                                                                if (locked("historyDepth"))
                                                                    return;
                                                                const text = event.currentTarget.value;
                                                                historyDirtyRef.current = true;
                                                                setHistoryDraft(text);
                                                                setHistoryError(validHistoryDraftText(text) === null ? t("ui.historyDepthRange") : null);
                                                            }, onBlur: () => { void commitHistoryDraft(); }, onKeyDown: event => {
                                                                if (event.key === "Enter") {
                                                                    event.preventDefault();
                                                                    void commitHistoryDraft();
                                                                }
                                                            } }), locked("historyDepth") ? _jsx("span", { id: `${instanceId}-history-depth-desc`, className: "me-reason", children: t("ui.locked") }) : null, historyError ? _jsx("span", { id: `${instanceId}-history-depth-error`, role: "alert", className: "me-reason", children: historyError }) : null] }), _jsxs("div", { className: "me-stack", children: [_jsx("h3", { children: t("ui.preferences.diagnostics") }), preferences.diagnostics.length === 0 ? _jsx("p", { className: "me-hint", children: t("ui.preferences.diagnostics.empty") }) : (_jsx("ul", { className: "me-list", children: preferences.diagnostics.map((diagnostic, index) => (_jsx("li", { children: `${messageFor(messages, `diagnostic.${diagnostic.code}`)} · ${t(`pref.layer.${diagnostic.layer}`)}${diagnostic.option ? ` · ${t(`pref.${diagnostic.option}`)}` : ""}` }, index))) }))] })] })] }), _jsxs("aside", { className: "me-stack me-preview", "aria-labelledby": `${instanceId}-preview`, children: [_jsx("h2", { id: `${instanceId}-preview`, children: t("editor.preview") }), _jsx(RadioSlot, { label: t("ui.previewTarget"), value: previewMode, options: modesOptions, onValueChange: value => { coordinator.requestTarget(value); } }), previewTargetChoice === null ? _jsx("p", { className: "me-hint", children: t("ui.preview.compare.unavailable") }) : null, _jsx(PreviewFrame, { options: {
                                                binding: binding,
                                                title: t("editor.preview"),
                                                widths: preferences.values.previewWidths,
                                                initialWidth: preferences.values.previewDefaultWidth,
                                                ...(onWidthChange ? { onWidthChange } : {}),
                                            }, working: workingRef.current })] })] })] }), dialogComponent] }) }));
}
