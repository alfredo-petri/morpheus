---
name: morpheus-design
description: Inspect options, edit, undo, compare, save, reload, restore, migrate and publish Morpheus designs through the canonical design commands and MCP tools.
---

# Morpheus design

Use this skill when a user wants to change a Morpheus design from the editor or through MCP. Both surfaces execute the same canonical commands and session rules.

## Workflow

1. Call `design_state` and `design_options` to inspect the current draft, published revision and applicable options. Disabled options include a code and structured reason; suspended values remain visible with their stored choices.
2. Apply local changes with `design_set_identity`, `design_set_pattern`, `design_set_control` or `design_set_section`. Use `design_undo`, `design_redo` or `design_reset` when the user wants to reverse local changes. Local edits never write to storage until `design_save` succeeds.
3. Compare revisions with `design_compare`, list history with `design_revisions` and inspect one revision with `design_revision`.
4. Call `design_save` explicitly; the session sends the draft version it loaded. Conflicts report the current draft version and changed fields; call `design_state` before `design_reload` to inspect the current draft, published snapshot, dirty flag and localRevision, then reload only after resolving the conflict and discarding local changes only with `discard: true` when the user confirms.
5. Apply a registered preset with `design_apply_preset`, restore a revision with `design_restore`, or run `design_migrate` when stored pattern versions are old. Every confirmation action (replace preset, replace restore, lossy migration and publish) returns a confirmation challenge with a summary bound to the session state; show that summary to the user and get explicit approval before resending the call with the returned `confirmation` token. Tokens are single use and expire. If `design_apply_preset` reports `draft.conflict` with `reason.issue: "unexpected-result"` (or a confirmation became stale after the host registry changed), `unexpected-result` needs a new session: do not retry or reload in the old session.
6. Call `design_publish` only from a clean session; publishing follows the same confirmation summary and approval rule before resending with the token. If the session is stale, the conflict is reported before a token is issued; reload and review the other draft.
7. When leaving or disposing with unsaved changes, use the host leave/dispose API. Confirm with the token when required, or cancel without discarding local work.

## Safety

- Never send organization, surface, actor, session identifiers or CSS as command arguments; the host supplies trusted context.
- The host's `actor` in revision results must be an opaque identifier, never a person's name or e-mail address; it reaches the model and is never a command argument.
- Do not invent confirmation tokens or discard changes without explicit user intent.
- An action disabled by host tools returns `editor.action-disabled` without consulting storage; report the typed error and its localized text.
- Session expiration returns `editor.session-expired`; reopening the session is the host responsibility.
