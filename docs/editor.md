# Headless editor session

Available since v0.8.0. `@alfredo-petri/morpheus/editor` provides the headless editing contract shared by the browser editor and MCP: applicable options with reasons, layered editor preferences with a single locale/catalog source, the canonical design commands, an asynchronous `EditorSession` with history, dirty tracking, persisted writes, conflicts, migrations, confirmation tokens and typed errors. Since v0.9.0 the visual editor (`@alfredo-petri/morpheus/react/editor`) consumes this session over the browser proxy, together with `PreviewFrame` and the isolated preview; see [visual design editor](editor-ui.md) and [design preview](preview.md). This guide keeps the session and command contract.

## Imports

| Entry point | Exports |
| --- | --- |
| `@alfredo-petri/morpheus/editor` | `designOptions`, `DESIGN_COMMANDS`, `createEditorSession`, `resolveEditorPreferences`, `editorMessages`, `formatDesignError`, `EDITOR_ERROR_CODES` and the types `EditorSession`, `EditorState`, `DesignOptions`, `EditorMessages`, `HostManifestLabels`, `ManifestLabel`, `ToolCatalog`, `UserPreferenceValues`, `UserPreferencePatch`, `EditorInitError` and related types |
| `@alfredo-petri/morpheus/mcp` | Design MCP tools and the embedded skill; see the [design MCP guide](design-mcp.md) |
| `@alfredo-petri/morpheus/react/editor` | `DesignEditor`, `PreviewFrame`, `validateEditorPreviewBinding`, slots and the preview binding types; see the [visual design editor guide](editor-ui.md) |

`./editor` imports only relative modules, `zod` and type-only declarations from `./core` and `./publication`; it has no React, DOM, filesystem, SDK or Node-only dependency. Pass the same `PublicationPolicy`, `Clock`, `manifest` and `presets` you gave to `createDesignPublication`.

## Example

Resolve options, edit, undo, save and publish with confirmation.

```ts
import assert from "node:assert/strict"
import { referenceManifest, type DesignConfig, type HostCapabilities } from "@alfredo-petri/morpheus/core"
import { createDesignPublication, createInMemoryDesignRepository } from "@alfredo-petri/morpheus/publication"
import { createEditorSession, type ConfirmationSummary } from "@alfredo-petri/morpheus/editor"

const context = { organization: "example-org", surface: "public" } as const

const capabilities: HostCapabilities = {
  sections: [{ id: "intro", type: "hero" }, { id: "notes", type: "articles" }, { id: "work", type: "projects" }],
  renderers: { hero: ["typographic", "showcase"], articles: ["list", "cards"], projects: ["list", "grid", "bento"] },
  fonts: { editorial: { heading: ["Fraunces", "serif"], body: ["Inter", "sans-serif"] } },
}

const config: DesignConfig = {
  schemaVersion: 1,
  context,
  identity: { brand: { l: 0.55, c: 0.15, h: 220 }, contrast: "standard", fonts: "editorial", space: 4, radius: 6, motion: 200 },
  activePattern: "editorial",
  patterns: { editorial: "1.0.0", product: "1.0.0" },
  preferences: { editorial: { controls: { readingWidth: 72 } } },
}

// The host supplies trusted context, authorization, time and storage.
const policy = { authorize: async () => ({ allowed: true }) }
const clock = { now: () => new Date("2026-12-23T12:00:00.000Z") }
const repository = createInMemoryDesignRepository()
const manifest = referenceManifest
const publication = createDesignPublication({
  repository,
  policy,
  clock,
  events: { deliver: async () => {} },
  manifest,
})

const session = await createEditorSession({
  publication,
  policy,
  clock,
  context,
  actor: "editor",
  sessionId: "tab-1",
  capabilities,
  manifest,
  preferences: { host: { theme: "system", previewWidths: [360, 768, 1280] } },
  tools: { sensitive: { publish: true } },
  initialConfig: config,
})

const options = await session.execute("design.options", {})
assert.ok(options.ok)
const edited = await session.execute("design.setControl", { control: "readingWidth", value: 70 })
if (!edited.ok || edited.command !== "design.setControl") throw new Error("expected setControl success")
assert.ok(edited.value.dirty)
const undone = await session.execute("design.undo", {})
assert.ok(undone.ok)
const saved = await session.execute("design.save", {})
assert.ok(saved.ok)

// Publishing is sensitive: the first call returns a state-bound challenge, the second confirms it.
const challenge = await session.execute("design.publish", {})
assert.equal(challenge.ok, false)
const error = challenge.ok ? null : challenge.error as { code: string; confirmation?: string; summary?: ConfirmationSummary }
assert.equal(error?.code, "editor.confirmation-required")
assert.ok(error?.confirmation)
assert.equal(error?.summary?.command, "design.publish")
const published = await session.execute("design.publish", {}, { confirmation: error!.confirmation! })
assert.ok(published.ok)
assert.equal(session.state().head, 1)
const snapshot = session.state()
assert.equal(snapshot.published?.revision, 1)
console.log(`editor example: published revision ${snapshot.published?.revision} with confirmation`)
```

## Options

`designOptions(input)` is a pure projection of the active pattern for a validated `DesignInput`. A choice control returns `effective`, `stored` and all `values` with `{ allowed: true }` or `{ allowed: false, code, reason }` derived from manifest constraints and core validation. A range control returns `{ min, max, step, unit }` and effective/stored values without enumerating its domain, so a huge range stays bounded. Sections return the section `type`, the effective variant (and pattern for Hybrid) and every variant with `variant.unsupported` when the host renderer cannot draw it; suspended sections carry the same `type`; in Hybrid each option identifies the `(pattern, variant)` pair and a blocked pair does not hide another source. Suspended preferences remain visible with their stored values and section choices. Fonts and contrast pairs per theme are included; manifest labels are exposed by `session.preferences().labels`. When the stored resolution is invalid, `design.options` fails with `editor.config-invalid` and the same `errors` array carried by `state().resolution`; `design.state` still returns the in-memory state.

## Session lifecycle

`createEditorSession(ports)` returns `Promise<EditorSession>` and resolves only after all synchronous validation and the asynchronous load. Editor and MCP share the same session instance and the same FIFO queue. `ports` contains `publication`, `policy`, `clock`, trusted `context`, `actor`, `sessionId`, `capabilities`, `manifest`, optional `presets`, session-only `migrations`, `labels`, `preferences`, `tools`, `confirmation`, `initialConfig` and `telemetry`. Supply the `manifest`, `presets` and `clock` you gave to `createDesignPublication`; `migrations` belongs only to the session because the publication service does not receive it.

### Host data

The session copies and freezes `manifest`, `presets`, `migrations`, `capabilities`, the preference layers, locks, catalogs, `labels`, `tools` and `initialConfig` when it is created. Changing those objects later never changes its state, options, plans, tokens or writes, and never notifies: create a new session to use new data. The publication service still reads the objects you gave it, so a new manifest or preset registry needs a new publication as well. If you wrap the service, forward every field of a request, including the [`expected`](publication.md#drafts-and-conflicts) result of `applyPreset`. `publication`, `policy`, `clock`, `persistUser`, `telemetry` and the confirmation store are ports and are called live. Arguments of `execute`, `updatePreferences` and `requestLeave` are read when you call them, not when they leave the queue.

### Host callbacks

`policy.authorize` is called several times per command: once per declared action, in order, before any read, and again for all of them at the same time right before an answer, a token consumption or a write. It must have no side effects, so do not count, charge or audit an operation there.

The session waits for `policy`, `publication`, `persistUser` and the confirmation store while an operation holds its queue. These callbacks must never wait for an operation of the same session (`execute`, `updatePreferences`, `requestLeave` or graceful `dispose`): it would only start after the one that is waiting for it, and neither would finish. `subscribe` listeners and `telemetry` are not awaited, so they may start operations, which join the queue; an exception they throw and any Promise they reject (async callback or thenable) are absorbed and never break the queue or surface as an unhandled rejection.

`actor` is an opaque identifier supplied by the host from the authenticated session, never a person's name or e-mail address; it is part of the session key and is exposed in published revision results, never accepted as a command argument.

`origin` tells where the persisted base came from: `draft` (an open draft was loaded), `head` (no open draft, a published head loaded; a closed draft stays in `state().draft` as `{ draftVersion, open: false }`) or `empty` (no draft or head; an optional `initialConfig` is validated with `resolveDesign`). Structural comparisons ignore object keys whose value is `undefined`, so a configuration or preset with explicit `undefined` keys behaves the same after a JSON round-trip repository: saving leaves `dirty` false and preset `merge`/`replace` succeed. `state()` is synchronous after loading and returns `loaded`, `origin`, `head`, `draft`, `config`, `baseline`, `resolution`, `published`, `dirty`, `localRevision`, `canUndo` and `canRedo`. `published` is a snapshot `{ revision, config, resolution }` read through `published.read` during load and updated only by `design.publish` or `design.reload`; it never follows local edits or saving. `baseline` is the last persisted configuration known to the session (the open draft in `draft`, the head in `head`, `null` in `empty`); `dirty` is always structural `config` versus `baseline`. Local edits, undo, redo and reset increment `localRevision`; reading, saving and publishing without a configuration change do not.

| Operation accepted | From `empty` | From `draft` | From `head` |
| --- | --- | --- | --- |
| read, local edit, reset, undo, redo, preferences | `empty` | `draft` | `head` |
| `design.save` | `draft`; fails `editor.config-invalid` without config | `draft` | `draft` (opens or reopens the draft) |
| `design.applyPreset` | fails `draft.not-found` | `draft` | `draft` |
| `design.restore` | fails `revision.not-found` | `draft` (with `replace`) | `draft` |
| `design.migrate` | fails `draft.not-found` | `draft` | `draft` |
| `design.publish` | fails `editor.config-invalid` without config or `editor.unsaved-changes` with `initialConfig` | `head` (draft closed) | fails `draft.not-found`, or `editor.unsaved-changes` if dirty |
| `design.reload` | repository state, as on load | same repository state | same repository state |

A failed command, denial, conflict or cancelled leave never changes `origin`.

### Initialization failures

`createEditorSession` rejects with a typed `EditorInitError` `{ code, reason }`; `reason` never contains an exception message. The order of checks is ports/context/tools/confirmation (`editor.config-invalid` with `field`), host preferences (`editor.preferences-invalid` with `layer: "host"`), load policy preauthorization, draft and head reads, stored versions and `initialConfig`.

| Cause | `code` | `reason` |
| --- | --- | --- |
| invalid port, context, tools, confirmation (including HMAC secret/store) or `publication.invalid` from a read | `editor.config-invalid` | `{ field }` |
| invalid host preference layer | `editor.preferences-invalid` | `{ layer: "host", option? }` |
| policy denial on preauthorization, revocation during load or `publication.unauthorized` from a read | `publication.unauthorized` | `{ action }` |
| policy exception | `editor.load-failed` | `{ stage: "policy" }` |
| repository exception | `editor.load-failed` | `{ stage: "draft" \| "published", cause: "repository" }` |
| service returns `publication.context-mismatch` | `editor.load-failed` | `{ stage, cause: "publication.context-mismatch" }` |
| stored schema or pattern version newer than supported | `schema.unsupported-version` | `{ side: "draft" \| "published" }` |
| used `initialConfig` is invalid (including `resolveDesign` errors) | `editor.config-invalid` | `{ field: "initialConfig", errors }` |

Older stored schema or pattern versions and configurations incompatible with current manifest or capabilities load normally with `resolution: DesignError[]`; `design.migrate` and `design.reload` can repair them and `design.save`/`design.publish` remain blocked with `editor.config-invalid` until a valid configuration exists. The initial preauthorization denial causes zero repository reads; a later revocation during an in-flight read discards what was read and creates no session. Session validity and idle TTL belong to the host before `createEditorSession` (and to `SessionLookup` in MCP); the session clock is used for confirmation tokens and telemetry, not to expire the session itself.

## Commands

`DESIGN_COMMANDS` is the single command catalog executed identically by the editor and MCP. Each definition fixes a strict Zod input schema without extra fields, the optional `CommandEnvelope` (`confirmation`, `discard`), a static ordered list of `PublicationAction`s, `risk`, `sensitive` (true when at least one variant is sensitive) and variants.

| Command | Variants | Actions (static order) | Risk | Sensitive |
| --- | --- | --- | --- | --- |
| `design.options` | standard | `draft.read`, `published.read` | read | no |
| `design.state` | standard | `draft.read`, `published.read` | read | no |
| `design.compare` | standard | `compare` | read | no |
| `design.revisions` | standard | `revision.list` | read | no |
| `design.revision` | standard | `revision.read` | read | no |
| `design.setIdentity` | standard | `draft.read`, `published.read` | edit | no |
| `design.setPattern` | standard | `draft.read`, `published.read` | edit | no |
| `design.setControl` | standard | `draft.read`, `published.read` | edit | no |
| `design.setSection` | standard | `draft.read`, `published.read` | edit | no |
| `design.reset` | standard | `draft.read`, `published.read` | edit | no |
| `design.undo` | standard | `draft.read`, `published.read` | edit | no |
| `design.redo` | standard | `draft.read`, `published.read` | edit | no |
| `design.reload` | standard | `draft.read`, `published.read` | edit | no |
| `design.save` | standard | `draft.read`, `published.read`, `draft.write` | edit | no |
| `design.applyPreset` | merge, replace | `preset.apply`, `draft.read`, `published.read` | edit | replace |
| `design.publish` | publish | `publish`, `revision.read`, `draft.read`, `published.read` | edit | publish |
| `design.restore` | keep, replace | `restore`, `revision.read`, `draft.read`, `published.read` | edit | replace |
| `design.migrate` | lossless, withLosses | `draft.read`, `published.read`, `draft.write` | edit | withLosses |

Every command follows one path:

1. Refusals that need neither the policy nor storage: input, envelope, disabled variants, unsaved changes and, for `design.save` and `design.publish`, an invalid or missing `editor.config-invalid` configuration. `design.save` and `design.publish` return `editor.config-invalid` before consulting the policy (for `design.publish` that check also precedes `editor.action-disabled`).
2. The policy is asked for each declared action in order and the first denial stops the command, before any read.
3. The command reads and computes, without any effect.
4. The policy is asked again for all declared actions at once, immediately before anything is returned (challenges and refusals that follow a read included), before a token is consumed and before a write.
5. The write, if any, is delivered.
6. The change is applied, the Promise is settled, and only then telemetry and `subscribe` listeners run.

A denial at any point returns `publication.unauthorized` with the first denied action, without state, summary, token, effect or notification. A write that storage accepted is applied and reported even if the permission was revoked while it ran; refusing it would hide something that was stored. `design.state`, `design.options` and every local command returning `EditorState` ask for `draft.read` and `published.read` but read no repository data. `design.setIdentity`, `design.setPattern`, `design.setControl` and `design.setSection` validate the candidate atomically with the core and return core error codes, structured `reason` and `errors`; invalid candidates never enter history. `design.setPattern` never changes a stored pattern version: if `patterns` already holds a different version (for example an older one needing migration), it fails with `pattern.version-mismatch` without changing state; only `design.migrate` changes versions. `design.reset` is local and undoable, `design.undo`/`design.redo` restore exact snapshots, and history depth comes from preferences (`historyDepth`); lowering it trims undo and redo at once, keeping the nearest steps, and raising it later does not bring them back. Saving is explicit with the loaded `draftVersion` and never asks for discard confirmation; after a successful publication the session adopts the closed draft version (`expectedDraftVersion + 1`) so the next save reopens the draft without `draft.conflict`.

`execute(command: string, input: unknown, envelope?: CommandEnvelope)` takes the envelope only as its third argument. `confirmation` or `discard` inside `input` is an extra field (`schema.invalid`). `discard: true` is accepted only in `design.reload`, `design.applyPreset`, `design.restore` and `design.migrate`; elsewhere, including `design.publish` and `design.save`, it is `editor.invalid-command`. `confirmation` on a non-sensitive effective variant (`merge`, `keep`, `lossless`, `standard`, even inside a command whose definition has sensitive variants) is also `editor.invalid-command`. An unknown command string returns typed `{ ok: false, command, error: { code: "editor.invalid-command", reason: { reason: "unknown-command" } } }`. `discard: true` on `reload`/`applyPreset`/`restore`/`migrate` is intent: local changes are replaced only after authorization, any required token consumption and accepted persistence; every failure, denial, conflict, cancelled or stale confirmation preserves the working configuration, history, `dirty` and `localRevision`. `design.publish` requires a clean session and never accepts discard. `design.applyPreset` computes the result in the session, from the presets it captured, and stores exactly that value in both modes; a result that does not resolve returns `publication.invalid` with its errors and no write. `design.publish` with nothing to publish returns `publication.unchanged`, and a `replace` restore of a revision with another stored version returns the version error, before any challenge.

## Preferences

`resolveEditorPreferences({ host, organization?, user?, lockedOptions?, catalogs?, systemReducedMotion?, inheritedTheme?, labels? })` is pure and uses strict Zod validation without DOM or `matchMedia`. Precedence is host, organization, user; an invalid or out-of-scope organization layer, and an invalid user layer (unknown key, wrong type or range, out-of-scope key), is discarded whole with a non-blocking `editor.preferences-invalid` diagnostic, while an invalid host layer rejects resolution and `createEditorSession` with `editor.preferences-invalid` (`layer: "host"`). In the organization and user layers a key in `lockedOptions` is ignored on its own with an `editor.preferences-invalid` diagnostic (`issue: "locked"`) and the other valid keys still apply: a lock added later keeps the other choices, and the next `updatePreferences` persists the remaining user choices again instead of defaults. Locked options cannot be changed by organization or user layers. `previewWidths` is a non-empty, unique, integer list from 280 to 2560 px normalized ascending; the organization list must be a subset of the host list, invalid values fall back to the previous layer's list, and an absent host list defaults to `[360, 768, 1280]`. An intrinsically valid `previewDefaultWidth` outside the effective widths produces only the non-blocking `obsolete-preferences` diagnostic and falls back to 768 if permitted, otherwise the first permitted width.

| Preference key | Scopes | Values and effect |
| --- | --- | --- |
| `locale` | host, user | embedded complete catalogs `en` and `pt-BR`; host additions are validated `Partial<EditorMessages>`, incomplete ones keep the chosen locale, fill missing keys from the host default complete catalog or `en`, and produce non-blocking `locale-fallback`; a locale without catalog falls back to the host default then `en` with a diagnostic |
| `theme` | host, organization, user | `light`, `dark`, `system`, `inherit`; `inherit` resolves through `inheritedTheme` or `system` |
| `motion` | host, organization, user | `full`, `reduced`, `system`; `systemReducedMotion: true` enforces `reduced` in `effective.motion` even over `full` |
| `editorDensity` | host, organization, user | `comfortable`, `compact` |
| `editorPanel` | host, organization, user | `start`, `end` |
| `previewWidths` | host, organization | non-empty unique integer list 280–2560 px; organization subset of host |
| `previewTheme` | user | `editor`, `light`, `dark`, `system`; only `editor` follows `effective.theme`, `system` remains `system` |
| `previewMotion` | user | `editor`, `full`, `reduced`; `editor` follows `effective.motion`; system reduction is a floor |
| `previewDefaultWidth` | user | integer 280–2560; effective value must be in effective `previewWidths` or falls back with `obsolete-preferences` |
| `previewCompare` | user | `working`, `published` |
| `historyDepth` | host, organization, user | integer 1–200, default 50 |
| `undoAfterSave` | host, organization, user | `keep`, `clear`, default `keep` |
| `leaveWithUnsaved` | host, organization, user | `confirm` (only when dirty) or `always-confirm`, default `confirm` |

`resolved` exposes `locale`, `messages`, `availableLocales`, effective `catalogs`, `lockedOptions`, `values`, sanitized `labels`, `effective` (`theme`, `motion`, `previewTheme`, `previewMotion`) and `diagnostics`. Diagnostics and telemetry carry only stable codes, layers, option keys and missing message keys — never preference values or catalog contents. Locked options are never synthesized into the session's user layer or passed to `persistUser`. `EditorSession.updatePreferences(patch: UserPreferencePatch)` is queued in the same FIFO queue, validates at execution time against layers and locked options (`previewWidths` is not user-editable), awaits `persistUser(Partial<UserPreferenceValues>)` with the normalized user layer for every unlocked editable key (omitting the keys in `lockedOptions`) before applying, rejects without applying when the callback fails, and returns a typed expired result with no pending effect when forced disposal closes the session during the wait. `updateSystemReducedMotion(boolean)` and `updateInheritedTheme("light" | "dark" | null)` run in the same queue, preserve the user layer, recalculate `effective` and never call `persistUser`. `HostManifestLabels` (`patterns`, `controls` by pattern, `variants` by section type) accept simple text labels and descriptions; unknown or invalid entries are ignored and consumers fall back deterministically to the effective catalog message for the ID or the plain ID without markup, never producing a preferences error.

## Confirmation and sensitive actions

Sensitive variants — `publish`, preset `replace`, restore `replace` and migrate `withLosses` — are disabled until configured through `tools.enabled` and `tools.sensitive` in `createEditorSession`. Variants determined by the input return `editor.action-disabled` before consulting policy, storage or a token; `design.migrate` can only determine `withLosses` after it authorizes the declared reads and computes the plan, so a disabled `withLosses` returns `editor.action-disabled` without writing, issuing a token or effect (the authorized reads may already have occurred). When enabled, the first call returns `editor.confirmation-required` with an opaque `confirmation` token and a `ConfirmationSummary` `{ command, draftVersion, head, changes | losses }`. The host UI or MCP client must show that `summary` to the acting user and obtain explicit approval before sending the returned `confirmation` token. The token is bound to the session key (`organization`, `surface`, `actor`, `sessionId`), command, normalized input and discard intent, the loaded state (`draftVersion`, `head`, normalized configuration; persisted replace and migration actions also bind the working configuration), the working `localRevision`, the manifest content, and the canonical hash of the presented result — the confirmation summary (`command`, `draftVersion`, `head`, `changes`, `losses` or `changesError`) for every sensitive action, plus the migration plan steps, destination and losses for `design.migrate` — and expires with the session `Clock` (default `ttlMs` 120000 ms). Session-mode tokens are pruned by that clock while consumed tokens are retained until expiry; HMAC signatures are compared in constant time with `crypto.subtle.verify`. Success means that the stored value is the one the summary describes. The publication service applies its own preset registry, so `design.applyPreset` sends the confirmed result as an expectation and also checks the returned draft. If they differ, `replace` returns `editor.confirmation-stale` and `merge` returns `draft.conflict` with `reason.issue: "unexpected-result"`, without changing the session. The service stores nothing in that case; only a wrapper that drops the expectation can, and then `design.reload` reads what it stored. An answer that repeats means that the registry changed: create a new session. Any local edit increments `localRevision` and invalidates outstanding tokens with `editor.confirmation-stale`, preserving all local state. An expired token returns `editor.confirmation-expired`; a consumed token presented again before expiry returns `editor.confirmation-reused`; a token from another session, command or state is `editor.confirmation-stale`. Consumption is atomic and happens before the port; exactly one concurrent call with the same token executes, and a later failure never returns the token. After token consumption every sensitive action re-checks `dirty`: `design.publish` refuses a dirty session with `editor.unsaved-changes`, and persisted replace/migration actions refuse without `discard: true`; a replayed token from a recreated dirty session with the same `sessionId` and `localRevision` is refused without committing, preserving configuration, history, `dirty` and `localRevision`. The mode is `session` by default (opaque tokens stored in the session) or `hmac` with a host `ConfirmationStore.consume(key, { expiresAt, now })` and a CSPRNG secret of at least 32 bytes (256 bits) in one of two explicit formats: `hex:` followed by at least 64 hexadecimal digits, or `base64url:` followed by at least 43 valid base64url characters. There is no prefix-free UTF-8 form. A decoded key must contain at least 16 distinct byte values as a heuristic against trivial keys (for example 64 zeros are rejected); the heuristic does not prove entropy and does not replace CSPRNG generation such as `crypto.randomBytes(32)`. Missing, malformed, short, low-diversity or store-less HMAC configuration rejects `createEditorSession` with `editor.config-invalid` before any command, and the secret never appears in state, preferences, errors, telemetry or logs. The store receives `now` and `expiresAt` from the same session `Clock`, never `Date.now()`, retains consumed proofs until expiry and prunes only with that clock. Sensitive actions on a stale session check the version loaded by the session, not the one just reread: if another tab moved the draft/head, they return `publication.conflict` or `draft.conflict` with no `confirmation` and no `summary` before issuing a token, leave the other draft untouched and require `design.reload`. In `design.migrate` that conflict comes first, with or without losses or a token; then a `confirmation` sent for a plan without losses is `editor.invalid-command`, even if the token was issued by an earlier session whose registry had losses, and the token is not consumed. A publish summary compares the published head with the draft to publish; a first publication uses a null base. If the difference cannot be computed (for example an old-version head versus a migrated draft where `diffDesign` returns a version error), the summary omits `changes` and includes `changesError: { code: "migration.required" | "schema.unsupported-version" | "publication.invalid", errors? }`, while publishing still proceeds with confirmation. `LeaveResult.state.changes` also handles a null baseline for an initial configuration without persisted state.

## Queue, dispose and leaving

`execute`, `updatePreferences`, `updateSystemReducedMotion`, `updateInheritedTheme`, `requestLeave` and graceful `dispose` share one FIFO queue per session, shared by editor and MCP; each operation starts from the state left by the previous one. `dispose({ forced: true, reason: "logout" | "revocation" | "shutdown" })` is synchronous and closes the queue immediately: pending and in-flight operations resolve immediately with typed expired results (`editor.session-expired`, `PreferencesResult` error or `LeaveResult` `status: "expired"`) and `reason.writeDelivered`, which is `true` only when an external write or `persistUser` had already been delivered before closing. Pending operations never start writes or `persistUser`, and an operation in flight calls no other port or confirmation store; an external write already delivered is not undone, but its later result or rejection is absorbed without changing state, history or preferences, emitting no success telemetry or callback, and without keeping the operation Promise pending. Graceful `dispose()` never loses unsaved changes: it returns `confirmation-required` with a token bound to state and intent when `leaveWithUnsaved` requires it, then `dispose({ confirmation })` marks the session closed and returns `allowed`; repeated or simultaneous graceful `dispose()` calls all return `allowed` once the session closed gracefully, without a new challenge, while a forced disposal makes the queued ones expire. `requestLeave({ intent, decision? })` supports `navigate`, `reload`, `switch-session`, `close` and `dispose` with results `allowed`, `confirmation-required` (`state` includes `intent`, `dirty`, `draftVersion` possibly `null`, and `changes`), `cancelled`, `stale` or expired; `decision: "cancel"` preserves state and history, a changed state returns `stale` without discarding, and `always-confirm` asks even on a clean empty session. Browsers only show the generic `beforeunload` prompt and cannot wait for async confirmation; the complete guard applies to host-controlled navigation/reload/session switching and focus, while a tab close can only request the native prompt when the UI calls `requestLeave` and registers `beforeunload` with `preventDefault`/`returnValue`. If the session `Clock` or the host `ConfirmationStore` fails while creating or consuming a leave/dispose confirmation token, `requestLeave` or graceful `dispose` rejects its Promise with a sanitized `TypeError`: `Clock failure` for a clock exception and `Confirmation store failure` for a store exception (never attributing a clock failure to the store); state, history, preferences and the queue are preserved and the queue continues with the next operation.

`state()`, `preferences()` and `toolCatalog()` always return deeply frozen snapshots, including while the session is open; the reference stays identical while nothing changes, each change creates new snapshots without mutating previously delivered ones, and writing to a snapshot throws `TypeError` without changing the session. `subscribe(listener)` receives frozen `{ state, preferences }` snapshots after every state or preference change (including MCP actions, publish and preference updates), with no initial call, idempotent unsubscribe, and no notifications after closure (subscribing to a closed session returns a no-op unsubscribe). The result of an operation is settled before its listeners run: a listener that closes the session does not turn an applied change into an expired one, and the remaining listeners are not called. A signal or patch that changes nothing keeps the same `preferences()` reference and its diagnostics reference, returns the same resolved `value` and `diagnostics` references, and does not notify.

## Browser hosting and per-tab sessions

`createEditorSession` always lives on the host server, together with `publication`, `policy`, `persistUser`, `ConfirmationStore` and any HMAC secret. The created session exposes its frozen manifest as an optional additive `manifest` read; the browser editor uses it to derive active-pattern control limits where present and falls back to schema-only bounds when an older host proxy omits it. It is the same instance used by MCP for that actor and session; the HMAC secret never goes to the browser, bundle, properties, response or log. The browser editor (v0.9.0) depends only on the `EditorSession` interface through a host proxy: `state()`, `preferences()` and `toolCatalog()` return the last frozen snapshot received; the proxy is delivered after the first snapshot; every server delivery carries a monotonic per-session/tab sequence number outside the snapshot so older out-of-order responses are discarded; `execute`, `updatePreferences`, `updateSystemReducedMotion`, `updateInheritedTheme`, `requestLeave` and graceful `dispose` reach the server, which applies the single queue, authorization and confirmation, and the resulting snapshot arrives before the proxy Promise resolves; `dispose` forced exists only on the server; `subscribe` forwards server snapshots including changes caused by MCP; the proxy never authorizes, edits or validates in place of the server. If the host stores the user layer in `localStorage`, the proxy writes it only after `updatePreferences` succeeds.

The host obtains the actor, context and `sessionId` from the authenticated session, never from the request body, and validates `Origin`, CSRF and an opaque tab identifier against the whole session key (`organization`, `surface`, `actor`, `sessionId`). Each browser tab receives its own server-issued `sessionId` when the host creates its session (the expected `sessionId` per tab), stored in the server's authenticated session lookup; the reference proxy carries that tab session reference separately from the secret tab identifier, which is an opaque CSPRNG value issued by the server and transported only in a header or transport credential outside command bodies, URLs and `postMessage`. Swapping only one of them (the session reference without the matching tab identifier, or another tab's identifier with the same actor and context) returns `editor.session-expired` with zero reads and effects. The tab identifier applies only to the editor proxy; MCP is resolved by the host transport/session without it. Of the confirmation token only the opaque value is returned to the browser. The transport itself belongs to the host; the reference browser proxy and its tab isolation test are documented in the [visual design editor guide](editor-ui.md#reference-browser-proxy).

## Error codes

`EDITOR_ERROR_CODES` adds the editor-specific codes below. Other commands reuse existing core, migration, preset and publication codes, whose unions do not change; `EditorErrorCode` and `CommandError<C>` constrain each command to codes allowed for it, with a structured reason typed by code and never free text. `formatDesignError(error, messages, locale?)` formats structured errors with `Intl` numbers and never echoes input text. Messages leave the catalog keys of `editorMessages.en`; `pt-BR` is complete and host catalogs are partial additions completed by the base catalog.

| Code | Meaning |
| --- | --- |
| `editor.invalid-command` | unknown command in `execute(string)`, misplaced `discard`/`confirmation`, or envelope not valid for the effective variant |
| `editor.action-disabled` | variant disabled by `tools.enabled`/`tools.sensitive` or unavailable before any port/token |
| `editor.confirmation-required` | sensitive action needs explicit confirmation; carries token and summary |
| `editor.confirmation-stale` | token from another session/command/input/state or invalidated by local edit |
| `editor.confirmation-expired` | token expired by the session `Clock` |
| `editor.confirmation-reused` | token already consumed and presented again before expiry; request a new challenge |
| `editor.session-expired` | session closed gracefully or forcibly; `reason.writeDelivered` reports an already delivered write |
| `editor.load-failed` | policy or repository exception during session load, or publication context mismatch at a read |
| `editor.preferences-invalid` | invalid preference layer, patch, or locked option |
| `editor.config-invalid` | invalid initial/stored configuration, invalid ports, tools or confirmation (including HMAC), or publish/save blocked by an invalid resolution |
| `editor.nothing-to-undo` | empty undo stack |
| `editor.nothing-to-redo` | empty redo stack |
| `editor.unsaved-changes` | dirty session refuses reload/discard command without `discard: true`, or publish while dirty |
| `editor.infrastructure-failed` | exception from policy, publication/repository or confirmation store during `execute`, or a malformed publication answer |

`editor.infrastructure-failed` names the failing host subsystem without leaking an exception message: `reason: { source: "policy" | "publication" | "confirmation", phase: "authorize" | "read" | "write" }`. The result is typed and never rejects the `execute` Promise; local state is preserved, the FIFO queue continues, telemetry records the stable code `editor.infrastructure-failed` (never free text), and after an unknown publish outcome `design.reload` rereads and reconciles the state. It parallels `editor.load-failed` (which is fixed to session load) while extending the same pattern to command-time infrastructure failures; the existing code `editor.load-failed` is not overloaded so callers can distinguish initialization from execution.

## Telemetry and snapshots

`telemetry(event)` receives `{ command, outcome, durationMs, reason?, discardedDirty? }` with duration measured by the session clock and `reason` restricted to the closed `TelemetryReason` union of stable command error codes plus forced-dispose reasons `logout`, `revocation` and `shutdown`; never a free-text message, configuration, actor, context, sessionId or token. Commands emit `outcome: "ok"` or `"error"` with the stable error code, graceful leaves emit `allowed`, `confirmation-required`, `cancelled`, `stale` or `expired` (interrupted by a forced disposal) with `discardedDirty` when a confirmed dirty leave happened, and forced disposal emits `command: "session.dispose"`, `outcome: "forced-dispose"`, `reason`, `discardedDirty` and `durationMs`. `EditorSession.toolCatalog()` returns the frozen per-variant catalog with `entries`, fields `configured`, `available`, `dependsOnPlan`, `sensitive` and conservative annotations, and `catalog.has(name)` to check whether a canonical tool name is listed; `withLosses` always reports `available: false` and `dependsOnPlan: true` because the real plan is only known during the call. The [design MCP guide](design-mcp.md) describes discovery filtering and the embedded skill.
