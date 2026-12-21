---
"@alfredo-petri/morphic": minor
---

Apply the decisions on comparison and restores, and guard page arguments in the repositories.

- `compare` in the publication service checks both snapshots against your manifest and returns `schema.unsupported-version` when either side has a pattern or schema version newer than this release, even if both sides agree. Each error carries `reason.side` (`from` or `to`). `diffDesign` is unchanged.
- The in-memory and PostgreSQL repositories return an empty page when `revisions` gets a `before` that is not a positive safe integer, or when `revisions` or `pendingEvents` gets a `limit` that is not a safe integer. PostgreSQL threw for a fractional `before`, and memory truncated a fractional `limit`. The exported conformance suite checks it. The service already rejected these values, so only direct repository calls change.
- `restoredFrom` is documented and tested: it names the most recent restore, and edits, presets and migrations of the restored draft keep it until the revision and its event.
- `diffDesign` accepts an optional third argument `{ manifest }`. With an active Hybrid, changes to the profiles of the sources used by its sections are marked `effective`; a control the Hybrid defines itself prevails over a source control with the same ID, and the shared identity keeps its priority. Without the manifest, or with a concrete active pattern, nothing changes. `resolveDesign` and `suspended` are unchanged. The publication service's `compare` always passes the manifest.
