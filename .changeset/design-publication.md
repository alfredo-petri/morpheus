---
"@alfredo-petri/morphic": minor
---

Add design publication (`@alfredo-petri/morphic/publication`): host ports for revisions, policy, clock and events, an in-memory repository, and a service that publishes immutable revisions against the expected head with explicit conflicts. Add `diffDesign` to the core.

Breaking: a source pattern named in a `hybrid` profile now needs its exact version in `patterns`, even when the profile is inactive.
