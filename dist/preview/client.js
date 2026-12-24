import { deepFreeze, isRecord } from "../core/own.js";
import { assertCssVariableSets, isValidCssVariable } from "../internal/css-values.js";
import { validateEditorPreviewBinding } from "../internal/preview-binding.js";
import { BOOTSTRAP_SLOT, isHttpsOrigin, isNonce, LOAD_PARAMETER, previewUrl } from "../internal/preview-paths.js";
import { editorMessageSchema, isPageErrorCode, pageMessageSchema, updateSchema } from "./messages.js";
import { PREVIEW_PROTOCOL } from "./types.js";
/** The page has no valid bootstrap, so it cannot answer the editor. */
export class PreviewBootstrapError extends Error {
    name = "PreviewBootstrapError";
    code = "preview.bootstrap-invalid";
    reason;
    constructor(reason) {
        super("The preview page has no valid bootstrap");
        if (reason)
            this.reason = reason;
    }
}
const TIMEOUT_MS = 30_000;
/** How long a document that loaded unasked may take to speak before it counts as a browser page. */
const SILENCE_MS = 2000;
const CONTROL = "--morpheus-control-";
/** Performance marks of the update latency; only the last one of each is kept. */
function mark(performance, name) {
    if (typeof performance?.mark !== "function")
        return;
    performance.clearMarks(name);
    performance.mark(name);
}
/** Checks names and values that the closed schema leaves open. */
function hasValidValues(update) {
    try {
        assertCssVariableSets(update.variables);
    }
    catch {
        return false;
    }
    const { light, dark } = update.variables;
    return [light.full, light.reduced, dark.full, dark.reduced].every(map => Object.keys(map).every(name => !name.startsWith(CONTROL)))
        && Object.entries(update.rangeControls).every(([name, value]) => isValidCssVariable(name, value));
}
/**
 * Editor side of the preview. It sends visual changes as messages and everything structural as a
 * form POST from the editor document, and accepts messages only from the exact window, origin and
 * document it is waiting for.
 */
export function createPreviewHost(frame, binding, options) {
    const checked = validateEditorPreviewBinding(binding);
    if (!checked.ok)
        throw new TypeError(`Invalid editor preview binding: ${String(checked.error.reason.field)}`, { cause: checked.error });
    const { previewOrigin, previewPaths, routeTargets, csrf, initial } = checked.value;
    const { document, window, getWorkingConfig, getWorkingLocale, getWorkingTheme, getWorkingMotion, timeoutMs = TIMEOUT_MS, callbacks = {} } = options;
    // Names that start with an underscore are browsing context keywords such as _top.
    if (typeof frame?.name !== "string" || frame.name === "" || frame.name.startsWith("_") || typeof frame.postMessage !== "function" || !frame.contentWindow)
        throw new TypeError("Invalid preview frame");
    if (![getWorkingConfig, getWorkingLocale, getWorkingTheme, getWorkingMotion].every(getter => typeof getter === "function"))
        throw new TypeError("Invalid working getters");
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1)
        throw new TypeError("Invalid timeoutMs");
    let path = initial.path;
    let armed = null;
    /** The document asked for last; null once the browser history replaced it. */
    let current = null;
    let latest = null;
    /** Correlations of earlier documents and whether each one already answered. */
    const obsolete = new Map();
    let disposed = false;
    /** Runs while a document nobody asked for has loaded without speaking. */
    let silence;
    let element = null;
    const refusal = (code, reason) => deepFreeze({ ok: false, error: { code, ...(reason ? { reason } : {}) } });
    /** Runs a host callback; its failure must not stop the protocol. */
    function notify(run) {
        try {
            run();
        }
        catch (error) {
            window.setTimeout(() => { throw error; }, 0);
        }
    }
    const report = (error) => { notify(() => callbacks.onError?.(error)); };
    function deliver() {
        if (!latest || current?.answer !== "ready" || current.target.kind !== "draft")
            return;
        mark(window.performance, "morpheus:update-sent");
        const message = { type: "morpheus:update", protocol: PREVIEW_PROTOCOL, update: latest };
        frame.postMessage(message, previewOrigin);
    }
    function clearSilence() {
        window.clearTimeout(silence);
        silence = undefined;
    }
    /** Leaves the current document behind: nothing it still sends counts. */
    function retire() {
        clearSilence();
        if (!current)
            return;
        const { nonce, answer, resolve, timer, abandoned } = current;
        window.clearTimeout(timer);
        if (!abandoned)
            obsolete.set(nonce, answer !== null || obsolete.get(nonce) === true);
        current = null;
        resolve?.(refusal(disposed ? "preview.disposed" : "preview.superseded"));
    }
    /** Starts the life of the next document. Call it right before the load or the submission. */
    function begin(nonce, target, resolve, restorePath) {
        // A document replaced before firing its load event may still fire one stale load event.
        const staleLoads = current !== null && !current.loaded ? 1 : 0;
        retire();
        const next = {
            nonce, target, staleLoads, resolve, rendered: resolve && target.kind === "draft" ? latest : null, answer: null, expired: false, pendingError: null, submitted: resolve !== undefined, abandoned: false, loaded: false,
            timer: window.setTimeout(() => {
                next.expired = true;
                const { resolve: settle } = next;
                next.resolve = undefined;
                if (resolve) {
                    // The submission failed; abandon its document and restore the previous path so the next
                    // structural edit posts to the document still announced by the caller.
                    next.abandoned = true;
                    if (restorePath !== undefined)
                        path = restorePath;
                    settle?.(refusal("preview.timeout"));
                }
                else
                    report({ code: "preview.timeout", reason: { phase: "initial" } });
            }, timeoutMs),
        };
        current = next;
    }
    /** The browser history put another document in the iframe, so it no longer shows the working design. */
    function outOfHistory() {
        // A document that never answered was already reported and can still answer late.
        if (current?.answer)
            retire();
        clearSilence();
        report({ code: "preview.superseded", reason: { phase: "history" } });
    }
    function accept(document, error) {
        window.clearTimeout(document.timer);
        document.answer = error ? error.code : "ready";
        if (!error && document.rendered !== null && latest === document.rendered)
            latest = null;
        deliver();
        const { resolve } = document;
        document.resolve = undefined;
        resolve?.(error ? refusal(error.code, error.reason) : deepFreeze({ ok: true }));
        if (error)
            report(error);
        else
            notify(() => callbacks.onReady?.());
    }
    /** The current document spoke as it does when it connects: the iframe loaded its URL again. */
    function again(document) {
        if (silence === undefined)
            document.loaded = false;
        clearSilence();
        deliver();
    }
    function onMessage(event) {
        if (event.origin !== previewOrigin || !event.source || event.source !== frame.contentWindow)
            return;
        const parsed = pageMessageSchema.safeParse(event.data);
        if (!parsed.success)
            return;
        const message = parsed.data;
        const { nonce } = message;
        const error = message.type === "morpheus:error" ? deepFreeze({ code: message.code, ...(message.reason ? { reason: message.reason } : {}) }) : null;
        if (current?.nonce === nonce) {
            if (current.abandoned)
                return;
            if (!current.answer) {
                if (message.type !== "morpheus:focus-editor")
                    accept(current, error);
            }
            else if (message.type === "morpheus:focus-editor") {
                if (current.answer === "ready")
                    notify(() => callbacks.onFocusEditor?.());
            }
            else if (!error) {
                // A successful reload after an error page restores the channel and announces readiness.
                const recovered = current.answer !== "ready";
                current.pendingError = null;
                if (recovered)
                    current.answer = "ready";
                again(current);
                if (recovered)
                    notify(() => callbacks.onReady?.());
            }
            else if (silence !== undefined && current.answer === "ready") {
                // The iframe reloaded and the new document is an error page: stop delivering updates.
                current.answer = error.code;
                current.pendingError = null;
                clearSilence();
                report(error);
            }
            else {
                // An error page repeats its own code when it connects again; any other error happened later.
                // A reasonless error after the document load may be the error page of a reload whose load event
                // arrives after its message; the next load confirms it and stops updates without a false history.
                if (current.answer === "ready" && !error.reason && current.loaded && !current.submitted)
                    current.pendingError = error;
                else
                    current.pendingError = null;
                if (error.code === current.answer && !error.reason)
                    again(current);
                report(error);
            }
            return;
        }
        if (message.type === "morpheus:focus-editor" || !obsolete.has(nonce))
            return;
        // A document says ready once. A second one with a correlation already answered is the same URL
        // rendered again by the browser history; a first one is just late.
        const returned = message.type === "morpheus:ready" && obsolete.get(nonce);
        if (returned && (!current || current.answer || current.expired))
            outOfHistory();
        else
            obsolete.set(nonce, true);
    }
    /** The history can also bring a browser error page for an old POST, which never says anything. */
    function onLoad() {
        if (!current)
            return;
        if (current.staleLoads > 0) {
            current.staleLoads--;
            return;
        }
        if (current.pendingError !== null && current.answer === "ready" && current.loaded) {
            current.answer = current.pendingError.code;
            current.pendingError = null;
            clearSilence();
            return;
        }
        if (!current.loaded)
            current.loaded = true;
        else if (current.answer) {
            clearSilence();
            silence = window.setTimeout(outOfHistory, Math.min(SILENCE_MS, timeoutMs));
        }
    }
    function watchFrame() {
        const { contentWindow } = frame;
        const found = contentWindow ? [...document.querySelectorAll("iframe")].find(candidate => candidate.contentWindow === contentWindow) ?? null : null;
        if (found === element)
            return;
        element?.removeEventListener("load", onLoad);
        element = found;
        element?.addEventListener("load", onLoad);
    }
    function working(target, locale) {
        try {
            const values = { locale: locale ?? getWorkingLocale(), theme: getWorkingTheme(), motion: getWorkingMotion() };
            if (typeof values.locale !== "string" || !updateSchema.pick({ theme: true, motion: true }).safeParse({ theme: values.theme, motion: values.motion }).success)
                return undefined;
            const config = target.kind === "draft" ? getWorkingConfig() : null;
            return { ...values, ...(config === null || config === undefined ? {} : { config: JSON.stringify(config) }) };
        }
        catch {
            return undefined;
        }
    }
    function send(action, fields) {
        const container = document.createElement("div");
        container.hidden = true;
        const form = document.createElement("form");
        form.setAttribute("method", "post");
        form.setAttribute("action", action);
        form.setAttribute("target", frame.name);
        form.setAttribute("accept-charset", "utf-8");
        const inputs = document.createElement("div");
        form.append(inputs);
        container.append(form);
        // From here on a field named like a form member (submit, action, remove) hides that member, so
        // the form object is not touched again.
        for (const [name, value] of Object.entries(fields)) {
            const input = document.createElement("input");
            input.setAttribute("type", "hidden");
            input.setAttribute("name", name);
            input.setAttribute("value", value);
            inputs.append(input);
        }
        document.body.append(container);
        try {
            const { submit } = Object.getPrototypeOf(document.createElement("form"));
            submit.call(form);
        }
        finally {
            container.remove();
        }
    }
    function newNonce() {
        const bytes = window.crypto.getRandomValues(new Uint8Array(24));
        return window.btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_");
    }
    function submit(destination, locale) {
        if (disposed)
            return Promise.resolve(refusal("preview.disposed"));
        const invalid = (reason) => Promise.resolve(refusal("preview.config-invalid", { reason }));
        if (typeof destination !== "string" || !previewPaths.includes(destination))
            return invalid("invalid-path");
        const target = routeTargets[`POST ${destination}`];
        const url = previewUrl(destination, previewOrigin);
        if (!target || !url)
            return invalid("missing-post-route");
        const values = working(target, locale);
        if (!values)
            return invalid("working-values");
        return new Promise(resolve => {
            const nonce = newNonce();
            const previousPath = path;
            path = destination;
            watchFrame();
            begin(nonce, target, resolve, previousPath);
            send(url.href, { [csrf.field]: csrf.token, nonce, ...values });
        });
    }
    window.addEventListener("message", onMessage);
    return {
        url() {
            const url = previewUrl(initial.path, previewOrigin);
            if (armed === null || !url)
                throw new TypeError("Call beginExternalLoad before reading the preview URL");
            url.search = `?${LOAD_PARAMETER}=${armed}`;
            return url.href;
        },
        update(update) {
            const parsed = updateSchema.safeParse(update);
            if (!parsed.success || !hasValidValues(parsed.data))
                throw new TypeError("Invalid preview update");
            if (disposed)
                return;
            latest = deepFreeze(parsed.data);
            deliver();
        },
        navigate: (target, submission) => submit(target?.path, submission?.locale),
        submitStructural: submission => submit(path, submission?.locale),
        beginExternalLoad(correlationId) {
            // A repeated correlation would let a message of the earlier document pass for the new one.
            if (!isNonce(correlationId) || correlationId === armed || obsolete.has(correlationId))
                throw new TypeError("Invalid correlation");
            if (disposed)
                return;
            armed = correlationId;
            path = initial.path;
            watchFrame();
            begin(correlationId, initial.target);
        },
        dispose() {
            if (disposed)
                return;
            disposed = true;
            window.removeEventListener("message", onMessage);
            element?.removeEventListener("load", onLoad);
            retire();
            latest = null;
        },
    };
}
/** Takes the bootstrap out of its public slot; it works once. */
function takeBootstrap() {
    const slot = Symbol.for(BOOTSTRAP_SLOT);
    const scope = globalThis;
    const value = scope[slot];
    delete scope[slot];
    if (value === undefined)
        throw new PreviewBootstrapError({ issue: "missing" });
    if (isRecord(value) && Object.keys(value).length === 2 && isNonce(value.resultNonce)) {
        const { resultNonce, status } = value;
        if (status === "ready")
            return { resultNonce, error: null };
        if (isRecord(status) && Object.keys(status).length === 1 && isRecord(status.error) && isPageErrorCode(status.error.code))
            return { resultNonce, error: status.error.code };
    }
    throw new PreviewBootstrapError({ issue: "invalid" });
}
/**
 * Page side of the preview. It answers the editor once with the status of the bootstrap and applies
 * the visual changes that pass the allowed lists and the common value validator.
 */
export function connectPreview(options) {
    const { editorOrigin, allowedVariables, allowedRangeControls, apply } = options;
    if (!isHttpsOrigin(editorOrigin))
        throw new TypeError("Invalid editorOrigin");
    if (typeof apply !== "function")
        throw new TypeError("Invalid apply");
    if (!Array.isArray(allowedVariables) || !allowedVariables.every(name => typeof name === "string" && name.startsWith("--morpheus-") && !name.startsWith(CONTROL)))
        throw new TypeError("Invalid allowedVariables");
    if (!Array.isArray(allowedRangeControls) || !allowedRangeControls.every(name => typeof name === "string" && name.startsWith(CONTROL)))
        throw new TypeError("Invalid allowedRangeControls");
    const variables = new Set(allowedVariables);
    const rangeControls = new Set(allowedRangeControls);
    const { resultNonce, error } = takeBootstrap();
    const editor = window.parent;
    const media = typeof window.matchMedia === "function"
        ? { dark: window.matchMedia("(prefers-color-scheme: dark)"), reduced: window.matchMedia("(prefers-reduced-motion: reduce)") }
        : null;
    let latest = null;
    let disposed = false;
    const send = (message) => { editor.postMessage(message, editorOrigin); };
    const common = { protocol: PREVIEW_PROTOCOL, nonce: resultNonce };
    function applyLatest() {
        if (!latest)
            return;
        const theme = latest.theme === "system" ? media?.dark.matches ? "dark" : "light" : latest.theme;
        // Without media to observe, the reduced map is the one that can never be wrong.
        const motion = latest.motion === "reduced" || !media || media.reduced.matches ? "reduced" : "full";
        apply(Object.freeze({ theme, motion, variables: latest.variables[theme][motion], rangeControls: latest.rangeControls }));
        mark(window.performance, "morpheus:update-applied");
    }
    function onMessage(event) {
        if (event.origin !== editorOrigin || event.source !== editor)
            return;
        const parsed = editorMessageSchema.safeParse(event.data);
        if (!parsed.success)
            return;
        const { update } = parsed.data;
        const maps = [update.variables.light.full, update.variables.light.reduced, update.variables.dark.full, update.variables.dark.reduced];
        if (!hasValidValues(update) || !maps.every(map => Object.keys(map).every(name => variables.has(name))))
            return;
        if (!Object.keys(update.rangeControls).every(name => rangeControls.has(name)))
            return;
        latest = deepFreeze(update);
        applyLatest();
    }
    /** The page speaks once when it connects and again when the browser restores it from its cache. */
    function announce() {
        send(error ? { type: "morpheus:error", ...common, code: error } : { type: "morpheus:ready", ...common });
    }
    function onShow(event) {
        if (event.persisted && !disposed)
            announce();
    }
    window.addEventListener("message", onMessage);
    window.addEventListener("pageshow", onShow);
    media?.dark.addEventListener("change", applyLatest);
    media?.reduced.addEventListener("change", applyLatest);
    announce();
    return Object.freeze({
        reportError(reported) {
            const parsed = pageMessageSchema.safeParse({
                type: "morpheus:error", ...common, code: reported?.code, ...(reported?.reason === undefined ? {} : { reason: reported.reason }),
            });
            if (!parsed.success)
                throw new TypeError("Invalid preview error");
            if (!disposed)
                send(parsed.data);
        },
        focusEditor() {
            if (!disposed)
                send({ type: "morpheus:focus-editor", ...common });
        },
        dispose() {
            disposed = true;
            window.removeEventListener("message", onMessage);
            window.removeEventListener("pageshow", onShow);
            media?.dark.removeEventListener("change", applyLatest);
            media?.reduced.removeEventListener("change", applyLatest);
        },
    });
}
