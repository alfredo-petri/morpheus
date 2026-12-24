# Design preview

Available since v0.9.0 as the preview server, the window protocol and the editor-side host (spec 005 M3c), together with the visual React editor in `@alfredo-petri/morpheus/react/editor`; see the [visual design editor guide](editor-ui.md). The preview renders the real page of your host in an iframe on its own HTTPS origin, with its own session, cookie and CSRF token, distinct from the administration. `@alfredo-petri/morpheus/preview` carries the shared constants, types and message schema; `@alfredo-petri/morpheus/preview/server` authorizes and loads a preview without any framework dependency; `@alfredo-petri/morpheus/preview/client` is the only code an editor document and the preview page import, and never receives a credential, session, policy or secret. The server entry imports only relative modules, `zod` and types of `./publication` and `./core`; the client entry imports relative modules and `zod` and never reaches the server, publication, core schemas or React. Only the public rendering entries (`./css`, `./tailwind`, `./react`) are under the bundle budget; the preview, editor and MCP entries are measured and reported apart.

## Imports

| Entry point | Exports |
| --- | --- |
| `@alfredo-petri/morpheus/preview` | `PREVIEW_ACTIONS`, `PREVIEW_ERROR_CODES`, `PREVIEW_PROTOCOL`, `previewMessageSchema` and the types `PreviewAction`, `PreviewErrorCode`, `PreviewClientErrorCode`, `PreviewConnectStatus`, `PreviewTarget`, `PreviewError`, `EditorPreviewBinding`, `PreviewUpdate`, `PreviewNavigateTarget`, `PreviewMessage` |
| `@alfredo-petri/morpheus/preview/server` | `createPreviewServer`, `authorizePreviewRequest`, `loadPreview`, `compareLoadedPreviewConfigs`, `planPreviewReads`, `validatePreviewLocale`, `validatePreviewConfig`, `renderPreviewBootstrap` and their types: `PreviewAuthorization`, `PreviewAuthResult`, `PreviewServerDeps`, `PreviewServerRequest`, `PreviewStructuralBody`, `PreviewRoute`, `PreviewRead`, `PreviewReadPlan`, `PreviewLoadResult`, `PreviewComparisonResult`, `PreviewComparisonError`, `PreviewComparisonErrorCode`, `PreviewLocaleStore`, `VerifiedPreviewSession`, `PreviewSessionResolution`, `PreviewPolicy`, `PreviewCsrf` |
| `@alfredo-petri/morpheus/preview/client` | `createPreviewHost`, `connectPreview`, `PreviewBootstrapError` and the types `PreviewHost`, `PreviewHostCallbacks`, `PreviewHostFrame`, `PreviewHostOptions`, `PreviewFrameOptions`, `PreviewSubmitResult`, `ResolvedPreviewUpdate`, `PreviewClientConnection` |

`./preview/client` and `./preview/server` are prohibited in the opposite side and in `./react`; `./preview` has no helpers. There is no production dependency new and no framework in the server: `createPreviewServer` is the pure authorization state machine and `createPreviewHost`/`connectPreview` work on any DOM through the injected `document`, `window` and frame.

## Policy actions

The preview has its own action, denied by default, outside `PublicationAction`: `PUBLICATION_ACTIONS` and `PUBLICATION_ERROR_CODES` do not change. `PreviewPolicy` receives the verified session, target, reads and compare flag; only an explicit `{ allowed: true }` authorizes, and a denied answer, a malformed answer or an exception is a refusal without its message. Reads (`draft.read`, `published.read`) and `compare` keep using your publication policy.

| Action | Port | When |
| --- | --- | --- |
| `preview.render` | `PreviewPolicy` | After the CSRF check and the locale, in `authorize`, and asked again in `loadPreview` before any read, comparison or persistence |

## Publication policy actions

| Action | Port | When |
| --- | --- | --- |
| `compare` | `publicationPolicy` | On a route with `compare: true`, after `preview.render` and before any read; asked again in `loadPreview` |
| `draft.read` / `published.read` | `publicationPolicy` | Once for each read of the plan, in plan order, before any read |

## Server configuration

`createPreviewServer(deps)` validates everything before answering and `authorizePreviewRequest(deps, request)` is the same authorizer: neither reads a design, renders or persists. Invalid configuration throws a `TypeError` whose message names the field and never echoes a value.

- `previewOrigin` is an exact HTTPS origin, distinct from every editor and from the administration. `allowedEditorOrigins` is a non-empty list of exact HTTPS origins with hosts distinct from one another and from the preview.
- `registrableDomain` is the registrable domain declared by the host (for example `example.com` or `example.co.uk`); the check compares names and nothing else. With `a.github.io` declared, `b.github.io` is refused because it does not end in `.a.github.io`; declaring `github.io` would pass the check and be wrong, because it is a public suffix shared by strangers. Each preview and editor hostname must equal the domain or end in `.` + domain on a label boundary (`evil-example.co.uk` is rejected). Single-label domains, including `localhost`, are always rejected; `.localhost` domains are accepted only with `development: true` and IP literals are always rejected. No public suffix list is consulted; the host is responsible for the domain being right. Keep the editor and preview as subdomains of one site so the host-only preview cookie travels with the iframe GET and the editor form POST. `example.com` (`preview.example.com`, `editor.example.com`) is the validated example; `morpheus.localhost` works only in the browsers and systems where the same-site cookie test passes (WebKit on macOS is a known exception).
- `routes` is a non-empty list of `PreviewRoute`: each has `path`, `method` (`GET` or `POST`), `context` (a valid core `DesignContext`: organization and surface), `target` (`draft` or `published`), `needsPublishedBase` and `compare`. The key is `(method, path)`: `GET /preview` and `POST /preview` are two valid routes, a duplicate pair is refused. A path may have only `GET`; a host with only published routes is valid. `needsPublishedBase` on a published route is refused, and a comparing route must plan both reads. Paths follow one grammar: a single leading `/`, no `//`, `@`, `\`, control, query or fragment, and `new URL(path, previewOrigin).origin === previewOrigin`. A locale segment declared in `localePathPrefixes` (case-insensitive exact segment, for example `en`, `pt-br`, `es`) is refused in a URL of GET or POST.
- `verifySession({ ...request, expectedContext })` receives the opaque `request.credential` your route extracted from the request (cookie or header) and, as `expectedContext`, the context of the matched trusted route, never one from the client. Store the organization and surface in the preview session when you create it and return that stored context: never return `expectedContext` as the context of the session, because the comparison would always pass and a session of one organization would read the drafts of another. Use `expectedContext` only to pick among several sessions stored under one credential. It returns `{ status: "valid", session }` with `VerifiedPreviewSession` (`sessionId`, `actor`, `context`, `editorOrigin`, `locale`, `availableLocales`, `previewTheme`, `previewMotion`), `{ status: "expired" }` or `{ status: "denied" }`. The returned session must have exactly the route context (same organization and surface), an `editorOrigin` in the list, a `locale` in `availableLocales`, `previewTheme` in `light`/`dark`/`system` and `previewMotion` in `full`/`reduced`; otherwise the answer is `preview.session-invalid`. An exception in the check is also `preview.session-invalid` without its message.
- `csrf` receives `{ token, session }` with the whole verified session and must confirm that the token belongs to the organization, surface, actor and session ID together (for example an HMAC of the four values compared in constant time); a token for the same session ID with another actor or context is false. A malformed or missing token is refused before calling the port.
- `policy` and `publicationPolicy` are mandatory and denied by default.
- `clock` (the publication `Clock` port) expires authorizations; `authorizationTtlMs` defaults to and is capped at 30000 ms.

## Order of a preview request

Both `authorize` and `loadPreview` keep the same single order; the first failure wins and later steps never run.

| Step | Check | Error |
| --- | --- | --- |
| 0 | `rawUrl`: string path, decoded path equal to `request.path`, no fragment or malformed percent-encoding; GET requires exactly one `morpheus_load=<base64url 22–43>` and no other query; POST accepts no query; no declared locale in any path segment | `preview.config-invalid` |
| 1 | Exact route for `(method, path)`; GET with any body (even `{}` or only `locale`) is refused; POST body has only `config` (a plain JSON object on draft routes, refused on published routes), `locale`, `theme`, `motion` and a valid `nonce`; `theme` is `light`/`dark`/`system`, `motion` is `full`/`reduced`; `Origin` must be present in a POST, belong to `allowedEditorOrigins` and never be `previewOrigin`; in a GET it may be missing or must belong to `{ previewOrigin } ∪ allowedEditorOrigins` | `preview.config-invalid` or `preview.origin-rejected` |
| 2 | `verifySession` with the route context; valid session shape and exact context match; then the exact editor Origin: POST requires `request.origin === session.editorOrigin`, GET with an Origin accepts only `session.editorOrigin` or `previewOrigin` | `preview.session-invalid` or `preview.origin-rejected` |
| 3 | POST only: CSRF token format and `csrf.verify` | `preview.csrf-invalid` |
| 4 | POST only: `validatePreviewLocale({ session, locale: body.locale })` | `preview.locale-unavailable` |
| 5 | `planPreviewReads(route)`: `published` reads `published`; `draft` reads `draft`, plus `published` with `needsPublishedBase`; `compare` always reads both | — |
| 6 | `policy.authorize({ action: "preview.render", ... })` | `preview.unauthorized` |
| 7 | With `compare: true`, `publicationPolicy.authorize({ action: "compare", ... })` | `preview.compare-denied` |
| 8 | Each read of the plan, in order, authorized in `publicationPolicy` before any read | `preview.read-denied` |

A client never sends `actor`, `context`, `sessionId`, `credential`, `target`, `reads` or `compare`; an extra structural field is refused at step 1 or ignored by the closed parsers. `config` is parsed by the host from the form field (strict `JSON.parse`; malformed text stays text and is refused as `preview.config-invalid` at step 1 before the session) and handed as a parsed plain object; the semantic validation (`resolveDesign` against the verified context and your capabilities and manifest) happens only in `loadPreview`.

The successful result returns the verified session, method, target, reads, compare, `embedOrigin` (`session.editorOrigin`), the effective `locale`, `explicitLocale`, the effective `theme` (`body.theme ?? session.previewTheme`, so `system` stays `system`) and `motion` (`body.motion ?? session.previewMotion`), `resultNonce` (the validated `morpheus_load` of the GET or `body.nonce` of the POST) and a frozen copy of the body. A refusal carries `resultNonce` when the correlation itself was valid and `embedOrigin` equal to `session.editorOrigin` after a verified session, or to the single allowed editor origin before the session when there is exactly one. With two or more allowed editors before the session `embedOrigin` is `null`: the route writes `frame-ancestors` with the configured list and emits neither bootstrap nor message, so `connectPreview` throws `PreviewBootstrapError` (`preview.bootstrap-invalid`, client-only) and the editor reports `{ code: "preview.timeout", reason: { phase: "initial" } }` on GET or `preview.timeout` on POST. When the correlation itself is invalid (step 0), `resultNonce` is `null` and there is no bootstrap either.

## Authorization and loading

An authorization is opaque: a frozen object branded by a non-enumerable private `Symbol()` created in the module instance, registered in a private `WeakSet` and with its single use and expiry in a private `WeakMap` of the same instance. `loadPreview(auth, { publication, policy, publicationPolicy, capabilities, manifest, localeStore, clock })` accepts only the exact object issued by the instance that runs it: a fabricated, spread, cloned or branded copy, a consumed one (including concurrent second use and reuse after a failed load) or one expired by the clock (`now >= expiresAt`) returns `preview.invalid-authorization` with zero reads. An authorization issued by another copy or bundle of `./preview/server` is refused in the same way, so load `authorize` and `loadPreview` from one copy of the module.

After consuming the authorization, `loadPreview` asks `policy` (`preview.render` → `preview.unauthorized`) and, when comparing, `publicationPolicy` (`compare` → `preview.compare-denied`) again, before reading, comparing or persisting. It then reads exactly `auth.reads` once through `publication.draft`/`publication.published` with the verified context and actor: `publication.unauthorized` becomes `preview.read-denied`, `publication.context-mismatch` and `publication.invalid` become `preview.snapshot-invalid`, and an exception of the port becomes `preview.snapshot-invalid` with `{ read, issue: "unavailable" }`, never the original message. The configuration to validate is `body.config` on a draft POST, the stored draft config on a draft GET or locale-only POST, and the published head on a published route (a published POST never carries `config`). It is resolved with your capabilities, manifest and the verified context; a failure is `preview.config-invalid` with the structured `errors`.

Absence of snapshots follows one matrix for draft routes (`C` body config, `N` needsPublishedBase, `M` compare, `D` stored draft, `P` published head):

| C | N | M | D✓ P✓ | D✗ P✓ | D✓ P✗ | D✗ P✗ |
| --- | --- | --- | --- | --- | --- | --- |
| absent | false | false | OK | `preview.draft-not-found` | OK | `preview.draft-not-found` |
| absent | false | true | OK | `preview.draft-not-found` | comparison `revision.not-found` | `preview.draft-not-found` |
| absent | true | false | OK | `preview.draft-not-found` | `preview.published-not-found` | `preview.draft-not-found` |
| absent | true | true | OK | `preview.draft-not-found` | comparison `revision.not-found` | `preview.draft-not-found` |
| present | false | false | OK | OK | OK | OK |
| present | false | true | OK | comparison `draft.not-found` | comparison `revision.not-found` | comparison `draft.not-found` |
| present | true | false | OK | OK | `preview.published-not-found` | `preview.published-not-found` |
| present | true | true | OK | comparison `draft.not-found` | comparison `revision.not-found` | comparison `draft.not-found` |

`OK` returns the validated draft candidate (or the stored draft when no candidate exists) with `resolution`; with `M` it also returns `comparison`. `preview.draft-not-found` and `preview.published-not-found` are top-level errors before persisting a locale or rendering. On a published route the target config is the head: without a head it is `preview.published-not-found` even when comparing; with a head and comparing without a draft the comparison is `{ ok: false, error: { code: "draft.not-found" } }` inside an `ok: true` result. Policy, validation and port failures come before any cell. The top-level codes never include `draft.not-found` or `revision.not-found`: those belong only to `PreviewComparisonError` inside `comparison`.

A successful result returns `{ target, reads, compare, comparison, locale, theme, motion, config, resolution }`, already effective for your renderer: `theme`/`motion` are `light`/`dark`/`system` and `full`/`reduced`, from the session on GET (the client gives no theme or motion hint to GET) and from the validated fields on POST. Only a POST with an explicit locale persists it, after the configuration is valid and before returning, through `localeStore.saveLocale({ key: { organization, surface, actor, sessionId }, locale })`; the key is the whole session, so the same `sessionId` in another context or actor never shares it. GET never persists. A rejection of `localeStore` propagates and nothing is rendered. `loadPreview` never saves or publishes.

## Comparison

`compareLoadedPreviewConfigs({ working, published, context, manifest })` compares the snapshots already read, always published (base) to draft (candidate), with the semantics of `publication.compare`: `working: null` is `draft.not-found` (checked first), `published: null` is `revision.not-found`, a newer schema or pattern version on either side is `schema.unsupported-version` with `reason.side` (`from` published, `to` working) even when both sides agree, old versions that agree still compare and old versions that differ are `migration.required`, and any other `diffDesign` failure is `publication.invalid` with its `errors`. With an active Hybrid it passes the manifest, so `effective` covers the profiles of the sources used by its sections. One documented exception to service parity: when both snapshots are missing the preview answers `draft.not-found`, while the service loads the head first and answers `revision.not-found`; both results are tested. With `compare: true` and a target configuration available, missing snapshots therefore come back as `comparison` inside an `ok: true` result and never as top-level errors.

## Preview page and bootstrap

The page of the preview calls the public renderer on the server and `connectPreview` in the iframe. `renderPreviewBootstrap({ resultNonce, status, cspNonce })` is the only place of the iframe document that writes the correlation; it validates every input (`TypeError` for a malformed correlation, a CSP nonce with whitespace, quote or tag characters, or a status that is not `"ready"` or an error page code) and returns one inline `<script nonce="...">` that assigns a frozen `{ resultNonce, status }` to `globalThis[Symbol.for("morpheus.preview.bootstrap")]`. It calls nothing. On GET, the correlation is also the single `morpheus_load` query parameter of the iframe URL (random, not a credential). `resultNonce` never appears in `data-*`, a hidden input or any other point of the iframe DOM, and no session, configuration, token, credential, actor or context appears in the URL, DOM, HTML or messages. For the temporary form created by the editor, outside the iframe, the pending `nonce` hidden field is the legitimate correlation.

`connectPreview({ editorOrigin, allowedVariables, allowedRangeControls, apply })` takes the slot once, deletes it and validates it; missing, consumed or invalid slot throws `PreviewBootstrapError` with `name: "PreviewBootstrapError"`, `code: "preview.bootstrap-invalid"` (client-only, outside `PREVIEW_ERROR_CODES`) and sends nothing. It checks `editorOrigin` (HTTPS origin without path) and the allowed lists before taking the slot. With status `"ready"` it sends exactly one `morpheus:ready` with the correlation to `editorOrigin`; with `{ error: { code } }` it sends only `morpheus:error` with that code once and never `morpheus:ready`. Subsequent `morpheus:error` and `morpheus:focus-editor` cross only through the explicit `reportError(error)` (code in `PREVIEW_ERROR_CODES` except the host-only ones, `reason` of stable identifiers and numbers, at most 16 keys, never free text) and `focusEditor()` helpers; `dispose()` removes listeners and silences sends.

Exactly four message types exist, validated by a closed Zod schema (`previewMessageSchema`): `morpheus:ready` and `morpheus:error` (page to editor, mandatory `nonce`, error `code` never `preview.superseded`, `preview.timeout`, `preview.disposed` or `preview.bootstrap-invalid`), `morpheus:focus-editor` (page to editor, mandatory `nonce`, only accepted with the bound correlation of the current document and without pending submission) and `morpheus:update` (editor to page). Directions, unknown types, extra fields or another protocol are refused. The page receives updates only with `event.origin === editorOrigin` and `event.source === window.parent`; the editor accepts messages only with `event.origin === previewOrigin` and `event.source === frame.contentWindow`; `targetOrigin` is always an explicit origin (`editorOrigin` or `previewOrigin`), never `"*"`.

`PreviewUpdate` carries the visual change after the first paint: `theme` (`light`/`dark`/`system`, preserved as sent), `motion` (`full`/`reduced`), `variables` with the four maps `light`/`dark` × `full`/`reduced` of `toCssVariables` without `--morpheus-control-*`, and `rangeControls` with the range control values (for example `--morpheus-control-reading-width: "72ch"`). `rangeControls` accepts only finite numbers with optional sign and `ch`/`px`; `variables` accepts only the host whitelist and the common value validator (colors `#rrggbb`, exact quoted font grammar, non-negative `px`/`ms`, required names in every map, `0ms` duration in reduced maps); a key outside the whitelist, a `--morpheus-control-*` in `variables`, a malformed value or any structural field (`pattern`, choice controls, config, locale, `theme: "inherit"`) is refused without calling `apply` and without reporting anything. `connectPreview` chooses the effective map: `theme: "system"` by `prefers-color-scheme`, motion `reduced` when `motion: "reduced"` or `prefers-reduced-motion` matches (the reduced map has `0ms`, so full duration is never applied under reduced media), and it applies again when either media changes, preserving `system` and the reduced floor after later updates. Without `matchMedia` it never assumes full motion. It never reads or writes `localStorage`, `sessionStorage` or cookies of the admin or site; the host page writes `data-morpheus-theme`, the `dark` class only for `dark`, and `data-morpheus-motion` on the `<html>` of the iframe from `theme`/`motion` of the load result on the first paint of GET and POST, so `system` resolves by CSS media query with no script or flash and the reduced-motion media floor is always emitted. The host stylesheet scopes the surface with `toCssText`; the preview page may adjust inline variables only through `morpheus:update`. Each update also marks `performance.mark("morpheus:update-sent")` in the editor and `performance.mark("morpheus:update-applied")` in the page (keeping the latest mark) so hosts and tests can measure the latency.

## Editor side

`createPreviewHost` checks the typed host data before anything is sent, and throws when it is invalid. The same check is exported as `validateEditorPreviewBinding(binding)` from `./react/editor`, with the visual editor; `./preview/client` does not export it. It requires HTTPS `editorOrigin` and `previewOrigin` without credentials, path, query or fragment and different from each other; `previewPaths` non-empty and unique with the path grammar; `routeTargets` keyed `"GET /path"` or `"POST /path"` covering exactly `previewPaths` with at least a GET or a POST per path (a GET-only path and published-only hosts are valid); `csrf.field` matching `^[A-Za-z][A-Za-z0-9_-]{0,31}$` and not one of `locale`, `nonce`, `theme`, `motion`, `config` in any case; `csrf.token` as base64url 22–43; `initial.path` with a GET and `initial.target` equal to that GET target. The function returns `{ ok: true, value }` with a frozen copy or `{ ok: false, error: { code: "editor.config-invalid", reason: { field } } }`. The target of a route comes only from `routeTargets`, never from a separate pair: only the POST target decides whether the form includes `config`.

`createPreviewHost(frame, binding, options)` validates the binding (invalid throws `TypeError` with the error as `cause`), the frame (a `name` that is not empty nor a navigation keyword such as `_top`, `postMessage` and a `contentWindow` that is not null, so mount the iframe first) and the explicit options: `document` and `window` of the editor, the four working getters `getWorkingConfig`, `getWorkingLocale`, `getWorkingTheme`, `getWorkingMotion` (in the editor document, reading your single preference source), `timeoutMs` (positive integer, default 30000) and callbacks. Getters are read at the moment of each POST; invalid theme/motion or a failing getter resolves `preview.config-invalid` with `{ reason: "working-values" }` without submitting.

- `beginExternalLoad(correlationId)` takes a fresh random correlation per load (base64url 22–43, 16–32 random bytes made by the caller, for example `PreviewFrame` with `crypto.getRandomValues`), and is called before every `src` change or reload. It refuses malformed or repeated values with a `TypeError` without changing state, marks the previous correlation and its bound/pending correlation obsolete, resolves a pending submission with `preview.superseded`, and arms the new expectation. `url()` builds `new URL(initial.path, previewOrigin)` with only `?morpheus_load=<correlation>` and throws before a correlation is armed. No locale, theme, config, session or token is ever in the URL.
- A load or submission is awaited by its exact correlation and target. The first message of a document is accepted once only from the exact origin and window and with the correlation equal to the awaited one; the obsolete set ignores messages of old documents, including a late `morpheus:ready` that arrives before the first message of the new document. Once accepted, that correlation is bound: later `morpheus:error` and `morpheus:focus-editor` with it are runtime events (`onError`, `onFocusEditor`) without resolving any submission, and a repeated `morpheus:ready` with it is ignored as a handshake. On a same-correlation reload, a `morpheus:ready` after an accepted error page restores the channel (`onReady` fires and the last update is delivered), and a `morpheus:error` from a reloaded error page stops updates while an ordinary runtime error of the bound document keeps the channel open. With a submission pending, only its correlation resolves it (`morpheus:ready` → `{ ok: true }`, `morpheus:error` → `{ ok: false, error }`), becomes the bound one and consumes the pending one. Two tabs of the same editor have different correlations and ignore each other even with a valid origin and window; a message from another window or origin is ignored.
- `navigate(target, { locale? })` validates the target path in `previewPaths` (`preview.config-invalid`, `{ reason: "invalid-path" }`) and looks up `routeTargets["POST " + path]` (`preview.config-invalid`, `{ reason: "missing-post-route" }` when there is no POST); `submitStructural({ locale? })` submits the current path. Both build a temporary hidden form in the editor document (never in the iframe), submit it with `method="post"`, `action` built by `new URL(path, previewOrigin)` and `target` equal to the iframe `name`, and remove it right after submitting. Fields: the CSRF token under `csrf.field`, `nonce` (fresh base64url 22–43 per submission), `locale` (the option or `getWorkingLocale()`), `theme` and `motion` from the getters (values validated locally too), and `config` as JSON of `getWorkingConfig()` only when the POST target is `draft`; a published target sends only CSRF, `nonce`, `locale`, `theme` and `motion`, and a null or undefined config is omitted. All fields are created as elements before the form member is hidden by a name such as `submit`, `action`, `method`, `target` or `remove`, and the native submit is called from the form prototype, so those CSRF field names break nothing. Working changes are never saved, `draftVersion` does not change, and structure never crosses `postMessage`.
- Every submission Promise resolves, never rejects: a new valid submission resolves a pending one with `preview.superseded`; no answer within `timeoutMs` resolves with `preview.timeout`. A timed-out submission is abandoned: its late answer is ignored without callbacks or binding, and the host restores the path of the previous document, so the next `submitStructural()` posts to that path (for example `/preview` with `config` after a timed-out navigation to `/published`), keeping the target announced by the coordinator and the displayed document aligned. `dispose()` resolves the pending one with `preview.disposed` and later calls resolve `preview.disposed` without submitting; an invalid path, missing route or working values resolve `preview.config-invalid` without ending a pending submission. The initial load timeout reports `{ code: "preview.timeout", reason: { phase: "initial" } }` to `onError`, without `onReady`; a document that answers late is still bound.
- `update(update)` validates the same schema and common value rules as the page (`TypeError` otherwise), keeps a frozen copy as the last update and sends it (`morpheus:update`, no nonce field) to `previewOrigin` once a document is bound. It applies only after the first ready, and the same last update is sent again after a bound document says ready again: an editor-initiated reload of a dirty session, a reload of the iframe with the same URL, or an `update()` made while a submission was pending, after that submission's ready. An accepted submission to a draft route (its ready) drops the update kept before it, because that POST already rendered the working design; an accepted submission to a published route keeps it, because that page did not. A document whose route target is `published` never receives draft variables: updates wait until a draft document is bound again. Two tabs keep their own update. A refused submission keeps the stored update for the next ready and does not send it to the error page.
- Browser Back after structural submissions leaves another document in the iframe: a `morpheus:ready` with a correlation already answered re-binds nothing; the host drops the bound document, stops sending it updates and reports `{ code: "preview.superseded", reason: { phase: "history" } }` through `onError`. The page announces once when it connects and again whenever the browser restores it from its back/forward cache (`pageshow` with `persisted`), so a cached document is never mistaken for the bound one. A document that loads unasked after the bound one and never answers (the browser error page of an old POST) is reported the same way after a short grace or the timeout; where the engine asks the user to confirm resubmitting an old POST, confirming loads a document that announces again with its old correlation and cancelling keeps the bound one. The editor synchronises again with `submitStructural()`. WebKit records an iframe form-POST history entry only while the user gesture token is active, so the editor submits structural changes from the command continuation initiated by the click and keeps the React effect as the fallback for MCP and subscription changes; a deferred effect drops the entry and Back leaves the editor page instead. A message that arrives after its load event, and a reload of the iframe itself, are not mistaken for history. The host tracks the load events still pending from replaced documents, so a page that calls `connectPreview` after its `load` event still reports Back when that document returns, and chained submissions do not produce a false history warning. Keep the iframe `color-scheme: light dark` so a `system` preview follows the system and not the admin theme.
- `onReady` fires for each document that answers ready (load or submission), `onError` for error pages and runtime errors, and `onFocusEditor` for `focus-editor` of a bound document without pending submission, including a bound error page (so Escape there returns focus to the editor). Exceptions in callbacks do not stop the protocol.

`PreviewFrameOptions` and `PreviewFrame` belong to `./react/editor` (see the [visual design editor guide](editor-ui.md)): they generate the load correlation, set the iframe `name`, `sandbox="allow-scripts allow-forms allow-same-origin"`, `referrerpolicy` and `color-scheme: light dark`, forward `callbacks` and the getters of the editor session, and calculate `widths`/`initialWidth` from the resolved preferences (`768` if allowed, else the first allowed width). An editor mounting its own iframe does exactly the same.

## Browsers, cookies and host obligations

The preview origin serves its own authentication and its own cookie: host-only on the preview origin (`__Host-` name, `Secure`, `Path=/`, no `Domain`, `HttpOnly`), never the administrative cookie. The administrative session cookie of your host is equally host-only on the editor origin (`__Host-`, `Secure`, `Path=/`, no `Domain`, `HttpOnly`), so the browser never sends it to the preview, and the preview document cannot read the preview cookie either. Cookies live in the browser, not in the library. The preview cookie is shared by all tabs of that browser, so a route never derives its context from the credential: the trusted route `context` is the expected context and a session of another organization or surface is `preview.session-invalid` with zero reads. When the administrative session ends (logout or actor change), the host must also end the preview sessions linked to it, so GET and POST with the old cookie return `preview.session-invalid` with zero reads. The reference host removes the linked sessions on `/logout`.

`SameSite=Lax` or `Strict` works between subdomains of the same site; `SameSite=None` is never a workaround. SameSite is not a security boundary against same-site requests from the preview to your administrative endpoints: your host must validate `Origin` and CSRF on every administrative endpoint (S2); the library promise covers what Morpheus controls (host-only `HttpOnly` cookies, origin isolation, preview CSRF, exact Origin checks and reads). The editor page that creates the cross-origin form must send the Origin header: use `strict-origin-when-cross-origin`, `origin-when-cross-origin` or `origin`; `no-referrer` and `same-origin` make the browser send `Origin: null` or none and the POST is refused as `preview.origin-rejected`. Your route answers with `Content-Security-Policy: frame-ancestors <session.editorOrigin>` (on a pre-session error page the single allowed origin, or the configured list when there are several), `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex`. The server page renders on the iframe `<html>` `data-morpheus-theme` (`light`/`dark`/`system`), the class `dark` only when the theme is `dark`, `data-morpheus-motion` (`full`/`reduced`) and `lang` equal to the locale, and writes the host stylesheet with `toCssText` (the `reducedMotion` media floor is mandatory); no tracker, script or permission `allow` is needed beyond the page's own script and form.

The host also limits the size of the POST body it accepts before parsing (a few hundred kilobytes are enough for a validated configuration; the reference host uses 256 KiB and answers 413), parses the form, and builds the iframe URL through `new URL` so a path cannot leave `previewOrigin`. The preview route is not an editing command: it authorizes by `preview.render`, never changes the draft or the publication, and never reads or writes browser storage of the editor or the site. The frame is sandboxed with `allow-scripts allow-forms allow-same-origin` only; no top navigation, popup, modal, download or pointer lock. `postMessage` carries only derived, revalidated changes.

## Error codes

Top-level `PreviewErrorCode` values come from `PREVIEW_ERROR_CODES`. `preview.draft-not-found` and `preview.published-not-found` are top-level errors; `draft.not-found` and `revision.not-found` never are.

| Code | Meaning |
| --- | --- |
| `preview.origin-rejected` | No trusted route for the method and path, or an Origin that does not belong to the allowed list or is not the exact Origin of the session |
| `preview.session-invalid` | Missing, invalid, expired, denied or swapped credential; a session whose context, origin, locale, theme or motion is invalid |
| `preview.csrf-invalid` | Missing or malformed token, or token not bound to the organization, surface, actor and session |
| `preview.unauthorized` | `preview.render` denied or not explicitly allowed by the preview policy, including in `loadPreview` |
| `preview.invalid-authorization` | Authorization fabricated, cloned, spread, from another module instance, consumed or expired |
| `preview.read-denied` | A publication policy denial for a read of the plan, in `authorize` or in `loadPreview` |
| `preview.compare-denied` | The `compare` action of the publication service denied for a comparing route |
| `preview.locale-unavailable` | POST locale outside the session `availableLocales` |
| `preview.config-invalid` | Malformed URL, path, body, nonce, theme or motion; missing POST route; design that does not resolve or does not use the verified context |
| `preview.snapshot-invalid` | A stored snapshot of another context or an invalid one, or a failure of the publication port during `loadPreview` (a thrown port error carries `reason: { read, issue: "unavailable" }`) |
| `preview.draft-not-found` | A draft route without candidate and stored draft, before persisting or rendering |
| `preview.published-not-found` | A published route without a head, or a draft route with a base requirement and no head when not comparing |
| `preview.superseded` | `PreviewHost` only: a newer valid submission, a new load or a document brought back by the browser history replaced the pending or bound one |
| `preview.timeout` | `PreviewHost` only: no answer within `timeoutMs`, of a submission or of the initial load (`phase: "initial"`) |
| `preview.disposed` | `PreviewHost` only: the host was disposed before the submission resolved or after it |

`PreviewComparisonErrorCode` values are those of the publication service for the comparison: `migration.required`, `schema.unsupported-version`, `publication.invalid`, `revision.not-found` and `draft.not-found`, with optional structured `reason` and `errors` compatible with `PublicationError["errors"]`. `preview.bootstrap-invalid` is the single client-only `PreviewClientErrorCode`: it is thrown by `connectPreview` when the bootstrap slot is absent, consumed or invalid and is never accepted or emitted by the server or in a message.

## Limits

There is no framework, transport or HTTP server in the library: your route extracts the cookie or header as the opaque credential, parses the body with a size limit, renders with your own renderers and sets the headers above. There is no cookie per tab or per context; the single preview cookie is only a credential and each route fixes its expected context. No authorization outlives 30 s, is reusable or survives a copy of the module. `PreviewUpdate` never carries configuration, pattern, choice controls, Hybrid origin, locale or credentials. The preview preferences of the editor are resolved in the editor session, not here: the server receives only `previewTheme`/`previewMotion` of the verified session and the validated `theme`/`motion` of a POST.

## Example

Authorize a GET and a POST, load both, see a route of another organization refused without a read, and see the administrative logout end the preview.

```ts
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { DesignConfig, DesignContext, HostCapabilities } from "@alfredo-petri/morpheus/core"
import { referenceManifest } from "@alfredo-petri/morpheus/core"
import { toCssText, toCssVariables } from "@alfredo-petri/morpheus/css"
import type { PreviewServerRequest, VerifiedPreviewSession } from "@alfredo-petri/morpheus/preview/server"
import { createPreviewServer, loadPreview, renderPreviewBootstrap } from "@alfredo-petri/morpheus/preview/server"
import type { PublicationPolicy } from "@alfredo-petri/morpheus/publication"
import { createDesignPublication, createInMemoryDesignRepository } from "@alfredo-petri/morpheus/publication"

const editorOrigin = "https://editor.example.com:5173"
const previewOrigin = "https://preview.example.com:4443"
const context: DesignContext = { organization: "example-org", surface: "public" }
const capabilities: HostCapabilities = {
  sections: [{ id: "intro", type: "hero" }],
  renderers: { hero: ["typographic", "showcase"] },
  fonts: { editorial: { heading: ["Fraunces", "serif"], body: ["Inter", "sans-serif"] } },
}
const config: DesignConfig = {
  schemaVersion: 1,
  context,
  identity: { brand: { l: 0.55, c: 0.15, h: 220 }, contrast: "standard", fonts: "editorial", space: 4, radius: 6, motion: 200 },
  activePattern: "editorial",
  patterns: { editorial: "1.0.0", product: "1.0.0" },
  preferences: {},
}

// Sessions of your host. Each preview session belongs to the administrative session that opened it
// and keeps the organization and surface that person was editing.
const adminSessions = new Set(["admin-1"])
const previewSessions = new Map([["preview-cookie", { admin: "admin-1", sessionId: "preview-1", actor: "editor-7", context }]])
const locales = new Map<string, string>()
const ownerKey = (owner: { organization: string; surface: string; actor: string; sessionId: string }) =>
  JSON.stringify([owner.organization, owner.surface, owner.actor, owner.sessionId])

// The CSRF token covers the organization, surface, actor and session together.
const csrfKey = randomBytes(32)
const csrfToken = (session: Pick<VerifiedPreviewSession, "context" | "actor" | "sessionId">) =>
  createHmac("sha256", csrfKey).update(ownerKey({ ...session.context, actor: session.actor, sessionId: session.sessionId })).digest("base64url")

const clock = { now: () => new Date() }
const policy: PublicationPolicy = {
  authorize: async ({ action, actor }) => ({ allowed: actor === "editor-7" && action !== "publish" }),
}
const repository = createInMemoryDesignRepository()
let reads = 0
const publication = createDesignPublication({
  repository: { ...repository, draft: owner => { reads++; return repository.draft(owner) } },
  policy, clock, manifest: referenceManifest, events: { deliver: async () => {} },
})
const otherContext: DesignContext = { organization: "other-org", surface: "public" }
const route = { path: "/preview", context, target: { kind: "draft" }, needsPublishedBase: false, compare: false } as const
const renderPolicy = { authorize: async ({ session }: { session: VerifiedPreviewSession }) => ({ allowed: session.actor === "editor-7" }) }

const previews = createPreviewServer({
  previewOrigin,
  allowedEditorOrigins: [editorOrigin],
  registrableDomain: "example.com",
  clock,
  localePathPrefixes: ["en", "es"],
  routes: [{ ...route, method: "GET" }, { ...route, method: "POST" }, { ...route, path: "/other", context: otherContext, method: "GET" }],
  verifySession: async ({ credential }) => {
    const found = previewSessions.get(String(credential))
    if (!found || !adminSessions.has(found.admin)) return { status: "expired" }
    const { actor, sessionId, context: stored } = found
    const locale = locales.get(ownerKey({ ...stored, actor, sessionId })) ?? "en"
    // The stored context, never the expected one: the server compares both and refuses a mismatch.
    return {
      status: "valid",
      session: { actor, sessionId, context: stored, editorOrigin, locale, availableLocales: ["en", "es"], previewTheme: "system", previewMotion: "full" },
    }
  },
  csrf: {
    verify: async ({ token, session }) => {
      const [sent, expected] = [Buffer.from(token), Buffer.from(csrfToken(session))]
      return sent.length === expected.length && timingSafeEqual(sent, expected)
    },
  },
  policy: renderPolicy,
  publicationPolicy: policy,
})

/** One preview request of your server, whatever its framework. */
async function respond(request: PreviewServerRequest) {
  const cspNonce = randomBytes(16).toString("base64url")
  const auth = await previews.authorize(request)
  const loaded = auth.ok
    ? await loadPreview(auth, {
      publication, policy: renderPolicy, publicationPolicy: policy, capabilities, manifest: referenceManifest, clock,
      localeStore: { saveLocale: async ({ key, locale }) => { locales.set(ownerKey(key), locale) } },
    })
    : auth
  const { resultNonce, embedOrigin } = auth
  const status = loaded.ok ? "ready" : { error: { code: loaded.error.code } }
  // Without a validated correlation or a single known editor there is nobody to answer.
  const bootstrap = resultNonce !== null && embedOrigin !== null ? renderPreviewBootstrap({ resultNonce, status, cspNonce }) : ""
  const script = `<script type="module" nonce="${cspNonce}" src="/preview-client.js"></script>`
  const { theme, motion, locale } = loaded.ok ? loaded.value : { theme: "system", motion: "reduced", locale: "en" }
  const css = loaded.ok
    ? toCssText(toCssVariables(loaded.value.resolution), {
      surface: '[data-site="example"]',
      dark: theme === "system" ? { media: { prefersColorScheme: "dark" } } : ":where(.dark) &",
      reducedMotion: { selector: '[data-morpheus-motion="reduced"]' },
    })
    : ""
  return {
    status: loaded.ok ? 200 : 403,
    result: loaded.ok ? `${loaded.value.target.kind} ${locale}` : loaded.error.code,
    headers: {
      "Content-Security-Policy": `default-src 'self'; script-src 'nonce-${cspNonce}' 'self'; style-src 'nonce-${cspNonce}' 'self'; frame-ancestors ${embedOrigin ?? editorOrigin}`,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    },
    body: `<!doctype html><html lang="${locale}" data-morpheus-theme="${theme}"${theme === "dark" ? ' class="dark"' : ""} data-morpheus-motion="${motion}">`
      + `<head><style nonce="${cspNonce}">${css}</style>${bootstrap}${script}</head><body data-site="example"></body></html>`,
  }
}

const session = { context, actor: "editor-7", sessionId: "preview-1" }
for (const owner of [context, otherContext]) {
  const saved = await publication.saveDraft({ context: owner, actor: session.actor, config: { ...config, context: owner }, expectedDraftVersion: null })
  if (!saved.ok) throw new Error(saved.error.code)
}

// The iframe loads the draft; the editor then submits the working design in another language.
const load: PreviewServerRequest = {
  method: "GET", path: "/preview", rawUrl: `/preview?morpheus_load=${randomBytes(24).toString("base64url")}`, credential: "preview-cookie",
}
const first = await respond(load)
const second = await respond({
  method: "POST", path: "/preview", rawUrl: "/preview", origin: editorOrigin, credential: "preview-cookie", csrfToken: csrfToken(session),
  body: { config: { ...config, activePattern: "product" }, locale: "es", nonce: randomBytes(24).toString("base64url") },
})

// The same valid cookie on the route of another organization reads nothing.
reads = 0
const other = await respond({ ...load, path: "/other", rawUrl: load.rawUrl.replace("/preview", "/other") })
const otherReads = reads

// Signing out of the administration ends the preview too.
adminSessions.delete("admin-1")
const third = await respond(load)
console.log(`preview example: ${first.status} ${first.result.split(" ")[0]}, ${second.status} ${second.result.split(" ")[1]}, ${third.status} ${third.result}; other organization ${other.status} ${other.result} with ${otherReads} reads`)
```
