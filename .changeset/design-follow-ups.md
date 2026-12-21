---
"@alfredo-petri/morphic": minor
---

Apply the decisions on comparison and restores, and guard page arguments in the repositories.

- `compare` in the publication service checks both snapshots against your manifest and returns `schema.unsupported-version` when either side has a pattern or schema version newer than this release, even if both sides agree. Each error carries `reason.side` (`from` or `to`). `diffDesign` is unchanged.
