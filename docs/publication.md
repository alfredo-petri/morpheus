# Design publication

Available since v0.3.0. `@alfredo-petri/morpheus/publication` keeps one draft per organization and surface, publishes immutable revisions against the expected head, restores old revisions into the draft and emits `DesignRevisionPublished`. Morpheus still has no database and no authentication: your host implements the ports for storage, authorization, time and event delivery.

## Imports

| Entry point | Exports |
| --- | --- |
| `@alfredo-petri/morpheus/publication` | `createDesignPublication`, `createInMemoryDesignRepository`, `PUBLICATION_ERROR_CODES`, `PUBLICATION_ACTIONS` and the types `DesignRepository`, `PublicationPolicy`, `Clock`, `DesignEventSink`, `DesignRevision`, `DesignDraft`, `DesignRevisionPublished`, `PublicationError` and related types |
| `@alfredo-petri/morpheus/publication/conformance` | `runDesignRepositoryConformance` and `ConformanceReport` |

Both only import the core and `zod`. The in-memory repository is for tests and examples; it is not durable. For PostgreSQL see the [reference repository](postgres.md).

## Example

Publish, lose a race, restore and read what the site sees.

```ts
import assert from "node:assert/strict"
import { referenceManifest, type DesignConfig, type HostCapabilities } from "@alfredo-petri/morpheus/core"
import {
  createDesignPublication,
  createInMemoryDesignRepository,
  type DesignRevisionPublished,
  type PublicationPolicy,
} from "@alfredo-petri/morpheus/publication"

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

// Your session decides who may do what; the site reads published revisions only.
const policy: PublicationPolicy = {
  authorize: async ({ action, actor }) => ({ allowed: actor === "editor" || action === "published.read" }),
}
const delivered: DesignRevisionPublished[] = []
const publication = createDesignPublication({
  repository: createInMemoryDesignRepository(), // replace with your durable adapter
  policy,
  clock: { now: () => new Date() },
  events: { deliver: async event => { delivered.push(event) } },
  manifest: referenceManifest,
})
const editor = { context, actor: "editor" }

const draft = await publication.saveDraft({ ...editor, config, expectedDraftVersion: null })
assert.ok(draft.ok)
const first = await publication.publish({ ...editor, capabilities, expectedHead: null, expectedDraftVersion: draft.value.draftVersion })
assert.ok(first.ok && first.value.delivery === "delivered")

// Publishing closes the draft at the next version. A session that read the old state gets a conflict.
const product = await publication.saveDraft({ ...editor, config: { ...config, activePattern: "product" }, expectedDraftVersion: 2 })
assert.ok(product.ok)
const stale = await publication.publish({ ...editor, capabilities, expectedHead: null, expectedDraftVersion: 2 })
assert.equal(stale.ok ? "published" : stale.error.code, "publication.conflict")
const second = await publication.publish({ ...editor, capabilities, expectedHead: 1, expectedDraftVersion: 3 })
assert.ok(second.ok && second.value.revision.number === 2)

// Restoring revision 1 creates a draft; publishing it appends revision 3.
const restored = await publication.restore({ ...editor, revision: 1, expectedDraftVersion: 4 })
assert.ok(restored.ok && restored.value.restoredFrom === 1)
const third = await publication.publish({ ...editor, capabilities, expectedHead: 2, expectedDraftVersion: 5 })
assert.ok(third.ok && third.value.revision.restoredFrom === 1)

const site = await publication.published({ context, actor: "visitor" })
assert.ok(site.ok && site.value?.config.activePattern === "editorial")
const denied = await publication.draft({ context, actor: "visitor" })
assert.equal(denied.ok ? "read" : denied.error.code, "publication.unauthorized")
console.log(delivered.map(event => `${event.type} ${event.organization}/${event.surface} #${event.revision}`).join("\n"))
```

## Ports

Pass the ports to `createDesignPublication({ repository, policy, clock, events, manifest, presets? })`. Every call also receives the trusted `context` and an opaque `actor` from your session; the service never reads them from stored data.

- **`DesignRepository`** stores revisions, the draft and pending events per organization and surface. Two methods **must be atomic compare-and-set operations**, or concurrent sessions overwrite each other:
  - `saveDraft(context, draft, { draftVersion })` writes only if the stored draft version is the expected one (`null`: no draft yet) and increments it.
  - `commitPublication(context, commit)` checks the expected head and draft version, requires the revision number to be the head plus one, appends the revision, closes the draft (version plus one, `base` set to the new revision, same content) and stores the event as pending, all in one step.
  - `revisions(context, { before, limit })` and `pendingEvents({ limit })` return an empty page when `before` is not a positive safe integer or `limit` is not a non-negative safe integer (since v0.5.0). The service validates both before calling, so this matters only to direct calls.
  - Return copies, never live objects. Run `runDesignRepositoryConformance(() => createYourRepository())` in your tests: it returns `{ passed, failed }` and needs no test framework.
- **`PublicationPolicy`** answers `authorize({ action, context, actor })` with `{ allowed }`. It is asked on every call, before any data is read, so revoking a permission takes effect on the next call.
- **`Clock`** returns the publication instant; revisions store it as ISO 8601 UTC.
- **`DesignEventSink`** delivers events to your bus. See [Events](#events).

## Policy actions

| Action | Operation |
| --- | --- |
| `published.read` | `published`: the head revision, what your site renders. Never returns the draft |
| `revision.read` | `revision`: one revision by number. Also needed to see published changes in a conflict |
| `revision.list` | `revisions`: summaries, newest first, with `limit` (an integer from 1 to 1000) and an optional `before` (a positive integer); other values return `publication.invalid` before any read |
| `draft.read` | `draft`. Also needed to see draft changes in a conflict |
| `draft.write` | `saveDraft` with `origin` `edit` or `migration` |
| `preset.apply` | `applyPreset` on the open draft or, if there is none, on the head |
| `publish` | `publish` |
| `restore` | `restore` |
| `compare` | `compare` between `"draft"`, `"head"` and revision numbers |

## Drafts and conflicts

Each organization and surface has one draft with a `draftVersion` that grows with every write and never resets. Publishing closes the draft: its content equals the new revision and the next save reopens it. Saving checks the schema and the context only, so intermediate states are allowed; publishing validates everything with `resolveDesign` and your current capabilities.

A stale write never overwrites. Reread and write again with the current version:

- `draft.conflict` has `reason.draftVersion` and, if the actor may read drafts, `reason.changes` from the current draft to the proposed configuration. For `applyPreset` the proposal is the preset applied to the current draft (or head); for `restore`, the restored revision. With `reason.issue: "unexpected-result"` the version did not move: the preset no longer produces what the caller expected, so rereading does not help.
- `publication.conflict` has `reason.head` and `reason.draftVersion` and, if the actor may read revisions, `reason.published` with the changes published since the expected head (empty when the head did not move, absent when no head was expected).

Without read permission a conflict carries only the numbers.

Revision numbers and draft versions are positive safe integers. Any other number (such as `1.5`, `NaN`, `1e19` or `0`) never matches and is answered by the contract, never by an exception: `revision`, `restore` and `compare` return `revision.not-found`, `publish` returns `publication.conflict` and `saveDraft` or `applyPreset` return `draft.conflict`. Repository adapters must read such a number as absent and treat it as a conflict when writing; the conformance suite checks it.

`publish` checks in this order: `publication.unauthorized`; `publication.conflict` when the head or draft version differs (no draft counts as `null`); `draft.not-found` for a closed draft; `publication.unchanged` when the draft equals the head; `migration.required` or `schema.unsupported-version`; `publication.invalid` with the validation errors; finally the repository's atomic check, which may still return `publication.conflict`.

`restore` checks `publication.unauthorized`, `revision.not-found`, `draft.conflict` (the expected draft version differs), then `draft.exists` (an open draft needs `replace: true` to be discarded), then versions. A stale session must reread before it can confirm discarding a draft. The restored draft has the revision's content, `base` at the current head and `restoredFrom`; publishing it appends a new revision. Revisions never change.

`restoredFrom` names the most recent restore: restoring another revision into the open draft replaces it, while edits, presets and migrations of that draft keep it, so the revision and its event carry the value the draft has when published. After a publication the next save starts a draft with `restoredFrom: null`.

`applyPreset` checks `publication.unauthorized`, `draft.conflict`, `draft.not-found` (no open draft and no head), versions, then `publication.invalid` with preset or validation errors, then `draft.conflict` with `reason.issue: "unexpected-result"` when the optional `expected` differs from the result it computed. `saveDraft` checks `publication.unauthorized`, versions, `publication.invalid` and `draft.conflict`.

Since v0.8.0 `applyPreset` accepts an optional `expected`: the configuration your code expects the preset to produce, for example the one the actor confirmed. The service still computes the result from its own registry, so an unknown preset is still `publication.invalid` with `preset.unknown`, and only compares both, ignoring key order. If they differ it returns `draft.conflict` with `reason.issue: "unexpected-result"` and stores nothing. The expected value itself is never stored. Without `expected` nothing changes. The [editor session](editor.md#confirmation-and-sensitive-actions) uses it so that a changed registry cannot store something other than what was confirmed.

`compare` checks `publication.unauthorized`, `draft.not-found` or `revision.not-found` for each side, then `schema.unsupported-version` when either side has a `schemaVersion` or pattern version newer than your manifest, even if both sides agree (since v0.5.0); each error has `reason.side`, `from` or `to`. Then come the checks of `diffDesign` between the two sides, with your manifest, so an active Hybrid marks changes to the profiles of its used sources as `effective` (since v0.5.0): `migration.required` when their versions differ, and `publication.invalid` for schema or context errors. Two sides with the same older version are still compared.

## Events

After a confirmed publication the service delivers `{ type: "DesignRevisionPublished", organization, surface, revision, previous, restoredFrom, publishedAt }`. It never carries the configuration or the actor. The event is stored as pending in the same atomic step as the revision; `publish` delivers it and marks it delivered, returning `delivery: "delivered"`, or `"pending"` when the sink rejects. The revision is never rolled back.

`relayEvents` is for host infrastructure only. Call `relayEvents({ limit })`, with `limit` an integer from 1 to 1000 (other values throw a `RangeError`), from a worker, a schedule or start-up to deliver pending events of every organization and surface, oldest first. It takes no actor, asks no policy and crosses contexts, so never expose it to user sessions. Delivery is at least once: if the process stops after delivering and before marking, the event is delivered again. Deduplicate by organization, surface and revision.

Order: within one organization and surface, pending events follow revision numbers, because publications of a context are serialized and the relay stops at the first failure. There is no global order across contexts. Your repository decides how pending events of different contexts are ordered; the PostgreSQL repository orders them by a sequence allocated inside the publishing transaction, so a relay may deliver an event of one context while an earlier allocated event of another context is still uncommitted, and see that one later.

Each call reads one page of at most `limit` pending events. It returns `delivered`, the events of that page delivered and marked, and `pending`, the events of that page left undelivered; `pending` is not the size of the whole backlog. When `pending` is 0 and `delivered` equals `limit`, more events may wait: call again.

The relay stops at the first event the sink rejects, to keep the order, so one event your sink always rejects blocks every later one, across organizations and surfaces. Make the sink reject only on transient failures and resolve after moving a malformed event to your own dead-letter store. Call the relay with backoff and alert when `pending` stays above 0 across runs.

## Isolation

Every read and write is keyed by the trusted organization and surface. A configuration whose `context` differs is rejected, and data your repository returns for another context fails with `publication.context-mismatch`. Keep admin and public drafts and revisions apart; there is no copy between surfaces.

`publication.context-mismatch` from `publish` can arrive after the repository committed: the revision is stored and its event stays pending, but the service does not return or deliver data labelled with another context. It means your adapter is defective. Stop publishing in that context, fix the adapter with `runDesignRepositoryConformance`, check the stored revision, then run the relay. Errors never echo configuration, organization or actor.

## Versions

Stored data with an older `schemaVersion` or pattern version than this release supports returns `migration.required`; a newer one returns `schema.unsupported-version`. `compare` is the exception for older data: it compares two sides of the same older version and requires a migration only when their versions differ. A missing pattern version is a validation error (`pattern.version-mismatch` inside `publication.invalid`). Revisions are never migrated in place.

When you upgrade to a release or manifest with new pattern versions, the published head stays blocked until you migrate it:

1. Read the head and run `planMigration` with your migration registry ([core guide](core.md#presets-and-migrations)).
2. Review `losses`, confirm them with `applyMigration` and save the result with `saveDraft({ origin: "migration" })`.
3. Publish, then switch your site to the new manifest. Keep the previous package tag until the new revision is live.

## Error codes

| Code | Meaning |
| --- | --- |
| `publication.unauthorized` | The policy denied the action; `reason.action` names it |
| `publication.conflict` | The head or draft version changed; see [Drafts and conflicts](#drafts-and-conflicts) |
| `publication.invalid` | Context, schema, preset or validation errors in `errors` |
| `publication.unchanged` | The draft equals the head |
| `publication.context-mismatch` | The repository returned data of another organization or surface |
| `draft.conflict` | The draft version changed, or the preset result is not the `expected` one (`reason.issue`) |
| `draft.not-found` | No open draft to publish, or nothing to apply a preset to |
| `draft.exists` | An open draft would be discarded without `replace: true` |
| `revision.not-found` | No revision with that number in this context |
| `migration.required` | Stored data uses an older version; `errors` lists them |
| `schema.unsupported-version` | Stored data uses a version newer than this release |

Infrastructure failures of your ports propagate as exceptions, with no partial result and no event.

## Limits

The in-memory repository is atomic only within one process; for a durable store use the [PostgreSQL reference repository](postgres.md) or your own adapter checked with the conformance suite. The headless editor session and design MCP tools shipped in v0.8.0 ([editor guide](editor.md), [design MCP](design-mcp.md)); the visual React editor and isolated preview ship in v0.9.0 ([visual editor guide](editor-ui.md), [preview guide](preview.md)).
