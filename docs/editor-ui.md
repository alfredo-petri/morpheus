# Visual design editor

Available since v0.9.0 as `@alfredo-petri/morpheus/react/editor`. `DesignEditor` renders the visual editor over an `EditorSession` or the host's browser proxy; `PreviewFrame` mounts the isolated preview and connects it to `createPreviewHost`; `validateEditorPreviewBinding` checks the host data before any iframe exists. The editor consumes the same session, catalogs, preferences, commands, confirmations and preview protocol as the headless [editor session](editor.md) and the [design MCP](design-mcp.md). No production dependency is added: React and React DOM remain optional peers (`^18.2.0 || ^19.0.0`).

## Imports

| Entry point | Exports |
| --- | --- |
| `@alfredo-petri/morpheus/react/editor` | `DesignEditor`, `PreviewFrame`, `validateEditorPreviewBinding`, the native slots `EditorButton`, `EditorDialog`, `EditorRadioGroup`, `EditorSelect`, `nativeEditorComponents`, `RangeControl`, the path helper `choosePreviewTarget`, and the types `DesignEditorProps`, `DesignEditorComponents`, `EditorSlotProps`, `EditorSlotOption`, `DesignEditorChromeApi`, `EditorPreviewBinding`, `PreviewFrameOptions`, `PreviewFrameProps`, `PreviewWorkingGetters`, `PreviewHostCallbacks`, `PreviewErrorState` |

`./react/editor` imports only relative modules, React and `react/jsx-runtime`; it never imports `./preview/server`, publication, MCP, Node APIs, `react-dom/client` or `react-dom/server`. It stays outside the public bundle budget; its administrative bundle is measured and has a proposed ceiling.

## Single owner of state

`DesignEditor` depends on the `EditorSession` interface and holds no competing copy of the configuration: `state()`, `preferences()` and snapshots from `subscribe` are frozen references from the single owner, so an edit made by MCP, a confirmation, a reload or a preference update reaches the controls, the chrome, the preview getters and `navigate`/`submitStructural` without a second store. `DesignEditor` does not accept `messages`, `preferences` or `locale` props; it reads only `session.preferences()`, including `catalogs`, `lockedOptions`, `labels` and `effective` values, and changes preferences only through `session.updatePreferences`. Locked or invalid preference values are rejected without changing the rendered state. After a denied `design.options` on the same session the last displayed options and state stay visible and the typed error is announced; changing the `session` clears the options before loading the new session so nothing from the old session remains.

The editor reports `prefers-reduced-motion: reduce` through `session.updateSystemReducedMotion` from a layout effect and a media listener, never writing `localStorage` or DOM storage. `inheritedTheme` is a host signal carried by the session (`updateInheritedTheme`), not a DOM read. The rendered editor theme and motion come from the resolved preferences; the CSS also carries the system media floor, so the appearance and motion are right on the first paint and are not corrected only by a passive effect. The chrome uses the published admin snapshot `session.state().published`; when that revision does not resolve, a neutral AA palette (light or dark) keeps the editor readable, shows the structured error and leaves Migrate and Publish operable by keyboard. Editing the draft never changes the chrome or `published` until Publish or Reload.

## Controls, slots and confirmations

Controls are projected from `design.options`: choice controls and section variants render as radio groups with every value visible, blocked values focusable via `aria-disabled` and their structured reason in `aria-describedby`; numeric controls render as ranges; suspended preferences stay visible with their stored values. Pattern and font choices use selects. Range inputs emit exactly one command per gesture (intermediate `input` events move only the thumb; the ending `change`/`pointerup` commits once) and one command per keyboard key (arrows, `PageUp`/`PageDown`, `Home`/`End`). Identity ranges derive their bounds and step from the core identity schema and, for corner radius, the active pattern's limit in the supplied manifest; `EditorSession.manifest` is an optional additive read, so an older host proxy without it falls back to schema-only bounds. A stored value outside the active bounds stays visible but is blocked with `aria-disabled` and the structured reason, never offered as a valid range value. Section names and variant labels are resolved by section type (`articles.list` and `projects.list` stay distinct) through `HostManifestLabels`, then the resolved catalog, then the raw ID. `historyDepth`, `previewDefaultWidth`, brand hex and the revision/preset query inputs keep a local draft; `historyDepth` and `previewDefaultWidth` commit only on blur or Enter with range validation, so typing an intermediate value never trims undo/redo history. A focused hex, width or history field only preserves a draft after the user typed in it: external changes without typing and a `session` change update the field and blur emits no command, while a typed draft survives same-session changes and is discarded on a session switch. Committing an initial preview width outside `previewWidths` shows the resolved fallback width and the editor notice. A refused or failed brand hex command restores the current color and clears the dirty draft, while text typed after Enter is not overwritten by that pending response; a session change resets all range controls to the new session values and ignores pending responses from the old session. Identity edits, presets, restore, migrate, reset, undo and redo use the same commands as MCP; `Ctrl`/`Cmd`+`Z` and `Shift`+`Ctrl`/`Cmd`+`Z` work outside text fields. The first paint of the preview iframe fixes `color-scheme: light dark`, so a `system` preview follows the system and not the administrator theme.

Sensitive actions (`design.publish`, preset `replace`, restore `replace`, migrate `withLosses`) first show a confirmation dialog with the typed summary (`command`, `draftVersion`, `head`, `changes`/`changesError` or `losses`) and use the token only after Confirm; Cancel changes nothing and returns focus to the opener. `design.publish` on a dirty session shows `editor.unsaved-changes` and guides to Save without a discard option. Reload, `applyPreset`, `restore` and `migrate` on a dirty session ask for explicit discard and pass `discard: true` only after approval, preserving local state on cancel or refusal. Leaving calls `requestLeave`; cancellation preserves state and focus. The browser only supports a native `beforeunload` prompt; the editor registers it while changes are unsaved.

Hosts may replace primitives through typed `DesignEditorComponents` slots (`button`, `dialog`, `radioGroup`, `select` with `EditorSlotProps`). A slot receives labels, descriptions, states, values and options — never `DesignConfig`, credentials or raw HTML. `radioGroup` and `select` call `onValueChange(value)` only with an enabled known option; `button` uses `onAction`; `dialog` uses `open` and `onOpenChange`. Without a slot, native accessible HTML primitives are used. `chrome` receives `{ requestLeave, published }` for the host's own administration top bar and uses `requestLeave` before navigation, session switch or exit. `PreviewHost.navigate` and `submitStructural` never put configuration, locale, theme or motion in `postMessage`; structural changes use a temporary cross-origin form POST in the editor document with a fresh correlation per submission. A custom `dialog` slot that renders through a React portal (for example a shadcn/ui `DialogPortal`) mounts outside the editor dialog wrapper; the built-in focus trap, backdrop containment and focus return stay on the wrapper, so the host component must provide its own focus trap and modal semantics for portal dialog content. The native `EditorDialog` and custom dialogs rendered inside the wrapper keep the built-in focus trap.

### Comparison path rule

Switching between Working and Published resolves a route path deterministically from `binding.previewPaths` and `routeTargets`. Navigation always POSTs, so the rendered document is always `routeTargets["POST " + path]` and never a GET-only target:

1. keep the current path when its POST target matches the desired target;
2. otherwise choose the first path in `previewPaths` order with a POST target matching the desired target;
3. if no path has that POST target (a GET-only route, a path whose GET and POST targets differ, or Working on a published-only host), report `preview.config-invalid` with a typed error and keep the announced mode unchanged without submitting anything.

The comparison panel displays `design.compare` returned by the service without recomputing `effective`, and lists unsaved work changes separately.

The editor coordinates the preview internally with separate desired and confirmed targets and one pending navigation or structural submission at a time. Responses and callbacks from an older host or operation are discarded; a structural edit during a pending target switch waits and appears when returning to Working. A navigation timeout to Published reverts the announced target to Working, abandons the timed-out document and restores the host path; a late answer from it is ignored and the next structural edit posts to `/preview` with `config`, keeping the announced target and the displayed document aligned. Changing the language in Editor settings calls `updatePreferences` and POSTs the new locale to the current target (draft with `config`, published without it), preserving the draft and never saving. When `PreviewHost` reports `preview.superseded` with `phase: "history"`, the editor resynchronises once with `submitStructural()` and keeps applying the next edits without a loop. A session with `origin: "empty"` and `initialConfig` receives the automatic initial structural POST after the real `preview.draft-not-found` error page, without saving or changing its draft version. A binding change or StrictMode never shows a stale preview error or POSTs before the new host is ready, and `PreviewFrame` reads the latest working getters at every submission even when its binding is unchanged. A preview error page left by a structural submission, a Published-to-Working navigation or a history resynchronisation is retried once by the next structural edit or undo and returns to `ready` without a loop. The structural sync runs in the command continuation started by the user gesture and reads the signature from the session owner, so WebKit records the iframe form-POST history entry while the gesture token is valid; the effect remains the fallback for MCP and subscription changes.

## Widths and appearance

`DesignEditor` resolves `widths` and `initialWidth` from the effective preferences (`previewDefaultWidth`, falling back to `768` when allowed or else the first allowed width) and forwards `onWidthChange`; the callback never persists a preference. `PreviewFrame` validates `initialWidth` as an integer from 280 to 2560 px, rejects an invalid custom value with `aria-invalid` and keeps the layout iframe at its real pixel width inside a focusable scrolling region.

The layout is built around a preview that stays in view: on wide screens the preview column is sticky inside the viewport, and on narrow screens it appears before the editing form while the DOM keeps the keyboard and reading order (actions → editing sections → preview). The editing sections are native disclosure headings with a button carrying `aria-expanded` and `aria-controls`; `Brand and style`, `Page style`, `Style options` and `Page sections` start open, while `Presets`, `Revision history`, `What changed` and `Editor settings` start collapsed. Opening `Revision history` loads `design.revisions` and renders a list with number, localized date, actor and a per-row restore action; the preset form is presented as a row list and both reuse the existing commands and confirmation flows. `Publish` is the single primary action (brand fill with on-brand text) and the remaining toolbar actions are secondary. Chevron motion uses the duration token and is disabled by `data-editor-motion="reduced"` and the reduced-motion media floor. All surfaces use the host tokens of the published admin revision, or the neutral AA fallback when that revision does not resolve.

Editor catalogs are the session's resolved catalogs: `en` and `pt-BR` are complete and host additions are completed by the base catalog with `locale-fallback`. The default catalogs use plain-language labels, short section descriptions and friendlier error wording; host catalogs may override any key, and the new section-description, revision-list, status and compare keys are optional extensions completed by the base catalog. The editor declares `lang` on its root; the preview document declares `lang` on its iframe `<html>`.

## Formal limitations in 0.9.0

Two spec-005 items are recorded as formal limitations in 0.9.0 instead of new UI or public contract:

- **Preview visual scale.** `PreviewFrame` does not scale or zoom the iframe; it does not implement the visual scale listed in Q08/C14. It exposes the real pixel widths 280–2560 through the width presets and custom width control inside a scrolling region, which preserves real media queries and layout measurement; a visual scale control may be added later without changing the binding or protocol. This is the formal limitation in 0.9.0 for that item, also registered in `specs/005-editor-adapters.md`.
- **Registered preset picker.** The editor does not read the captured preset registry: `EditorSession` intentionally exposes no presets list, so the UI accepts an explicit preset ID/version and merge/replace mode instead of listing registered presets. The host administration or MCP can choose from the registry it owns and call `design.applyPreset`; this is the formal limitation in 0.9.0 for preset selection, also registered in `specs/005-editor-adapters.md`.

## Reference browser proxy

`createEditorSession`, publication, policy, `persistUser`, the `ConfirmationStore` and any HMAC secret stay on the host server. The browser receives an object implementing `EditorSession` over the host transport (the fixture in `fixtures/rendering/preview/host.ts` and `fixtures/rendering/src/lib/editor-proxy.ts` is the executable reference). The transport carries, outside command bodies, URLs and `postMessage`:

- the **session reference** of this tab: the `sessionId` issued by the server when it created that tab's `EditorSession` (the expected `sessionId` per tab, stored in the server's authenticated session lookup);
- the **opaque tab identifier**: a CSPRNG value issued by the server, separate from the session reference;
- the administration session cookie, CSRF and exact `Origin` headers.

The server checks all four values against the whole session key `{ organization, surface, actor, sessionId }` on every request. Swapping only the session reference, only the tab identifier or the CSRF token — or using another actor, organization, surface or `sessionId`, including tab A's identifier in tab B with the same actor and context — returns typed `editor.session-expired` without reading a repository or applying an effect. The tab identifier is used only by the editor proxy, never by MCP.

Every server delivery carries a monotonic per-tab `sequence` in the proxy envelope, outside `EditorState` and the preferences snapshot. The proxy applies a snapshot only when its sequence is greater than the last applied one, so delayed responses never overwrite newer state. The resulting snapshot arrives before the command Promise resolves; `subscribe` forwards snapshots caused by MCP, publish and preference changes; `dispose` forced exists only on the server. If the host stores the user preference layer in `localStorage`, the proxy writes it only after a successful `updatePreferences`. `DesignEditor` needs only the proxy: the same edit made through the UI and through MCP reaches the same draft and the same preview.

## Accessibility (WCAG 2.2 AA)

The editor and preview target WCAG 2.2 AA: complete keyboard operation with logical order (actions → identity → pattern → controls → sections → preview), visible unobstructed focus outline, at least 24 × 24 px targets, labeled controls and descriptions, blocked reasons announced through `aria-describedby`, results in a polite live region and conflicts/errors in `role="alert"`, proper `lang`, reduced motion through preference and media floor, both themes and high contrast, and a modal dialog that traps focus and returns it to the opener. `Escape` inside the preview sends `morpheus:focus-editor` and focuses the first editor control or chrome element. Playwright checks keyboard flows, target sizes, focus return and `axe` with tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22a` and `wcag22aa` in both languages and themes.

Manual checklist: operate the whole flow with only the keyboard (Tab, arrows, `PageUp`/`PageDown`, `Home`/`End`, Enter, Escape); read the editor and preview with a screen reader (labels, reasons, live results, confirmation summaries); verify focus visibility is not obscured at 200% and 400% zoom and at 390 px width; confirm AA contrast of text and blocked reasons in both themes; verify `prefers-reduced-motion: reduce` disables non-essential transitions; test forced colors/high contrast; confirm the preview never flashes a theme or full motion at first paint and keeps `color-scheme: light dark`; verify `lang` switches with the resolved locale.

## Example

```ts
import assert from "node:assert/strict"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { PreviewFrame, validateEditorPreviewBinding } from "@alfredo-petri/morpheus/react/editor"
import type { EditorPreviewBinding } from "@alfredo-petri/morpheus/react/editor"

const binding: EditorPreviewBinding = {
  editorOrigin: "https://editor.example.com:5173",
  previewOrigin: "https://preview.example.com:4443",
  previewPaths: ["/preview", "/published"],
  routeTargets: {
    "GET /preview": { kind: "draft" },
    "POST /preview": { kind: "draft" },
    "GET /published": { kind: "published" },
  },
  csrf: { field: "csrf", token: "t".repeat(32) },
  initial: { path: "/preview", target: { kind: "draft" } },
}

const checked = validateEditorPreviewBinding(binding)
assert.ok(checked.ok)
const html = renderToStaticMarkup(createElement(PreviewFrame, {
  options: { binding, title: "Preview", widths: [360, 768, 1280], initialWidth: 768 },
}))
assert.match(html, /sandbox="allow-scripts allow-forms allow-same-origin"/)
assert.match(html, /color-scheme:\s*light dark/)
assert.doesNotMatch(html, /morpheus_load/)
const missing = { ...binding, previewPaths: ["/other"], routeTargets: {}, initial: { path: "/preview", target: { kind: "draft" as const } } }
assert.equal(validateEditorPreviewBinding(missing).ok, false)
console.log("editor-ui example: PreviewFrame validated the binding without a URL correlation in server markup")
```
