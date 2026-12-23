import { expect, it } from "vitest"
import type { DesignError, MigrationError, PresetError } from "../src/core/index.ts"
import type {
  CommandEnvelope,
  CommandError,
  CommandResultFor,
  ConfirmationStore,
  DesignOptions,
  EditorSession,
  EditorState,
  LeaveResult,
  McpCommandInput,
  TelemetryReason,
  UserPreferencePatch,
  UserPreferenceValues,
} from "../src/editor/index.ts"

it("enforces the documented command, envelope, error and preference types", () => {
  const emptyEnvelope: McpCommandInput<"design.state"> = { confirmation: "token", discard: true }
  expect(emptyEnvelope).toEqual({ confirmation: "token", discard: true })
  const input: McpCommandInput<"design.restore"> = { revision: 1, replace: true, confirmation: "token" }
  expect(input.revision).toBe(1)
  // @ts-expect-error previewWidths is not part of the user preference patch
  const patchedWidths: UserPreferencePatch = { previewWidths: [360] }
  const patchedTheme: UserPreferencePatch = { theme: "dark" }
  expect(patchedWidths).toBeDefined()
  expect(patchedTheme).toBeDefined()
  // @ts-expect-error previewWidths is not part of the complete user layer
  const userWithWidths: UserPreferenceValues = { ...({} as UserPreferenceValues), previewWidths: [360] }
  expect(userWithWidths).toBeDefined()
  // @ts-expect-error code outside the command union
  const badCode: CommandError<"design.save"> = { code: "publish" }
  // @ts-expect-error reason is structured by code, never free text
  const badReason: CommandError<"design.publish"> = { code: "publication.conflict", reason: "text" }
  expect(badCode).toBeDefined()
  expect(badReason).toBeDefined()
  // @ts-expect-error telemetry reason is a closed set of stable codes
  const badTelemetry: TelemetryReason = "free text message"
  expect(badTelemetry).toBeDefined()
  const telemetry: TelemetryReason = "editor.infrastructure-failed"
  expect(telemetry).toBe("editor.infrastructure-failed")
  const envelope: CommandEnvelope = { confirmation: "token" }
  expect(envelope).toBeDefined()
  const optionsResult: CommandResultFor<"design.options"> = { ok: true, command: "design.options", value: {} as DesignOptions }
  const stateResult: CommandResultFor<"design.setPattern"> = { ok: true, command: "design.setPattern", value: {} as EditorState }
  expect(optionsResult.ok && stateResult.ok).toBe(true)
  const presetError: CommandError<"design.applyPreset"> = {
    ok: undefined,
  } as unknown as CommandError<"design.applyPreset">
  const errors: CommandError<"design.applyPreset">["errors"] = [] as readonly (DesignError | MigrationError | PresetError)[]
  expect(presetError).toBeDefined()
  expect(errors).toEqual([])
  const store: ConfirmationStore = {
    consume: async (key, { expiresAt, now }) => key.length > 0 && expiresAt.getTime() > now.getTime(),
  }
  expect(store).toBeDefined()
  const disposeChecks = (session: EditorSession) => {
    const graceful: Promise<LeaveResult> = session.dispose()
    const confirmed: Promise<LeaveResult> = session.dispose({ confirmation: "token" })
    const forced: void = session.dispose({ forced: true, reason: "logout" })
    return { graceful, confirmed, forced }
  }
  expect(disposeChecks).toBeDefined()
})
it("covers every emitted telemetry reason code in TelemetryReason without casts", () => {
  const codes: readonly TelemetryReason[] = [
    "schema.invalid", "schema.unsupported-version", "context.invalid", "context.mismatch",
    "manifest.invalid", "capabilities.invalid", "pattern.unknown", "pattern.version-mismatch",
    "control.unknown", "control.invalid", "constraint.violated", "section.unknown",
    "variant.not-allowed", "variant.unsupported", "hybrid.cycle", "identity.incompatible",
    "font.unavailable", "contrast.insufficient",
    "migration.required", "migration.unavailable", "migration.ambiguous", "migration.loss-unconfirmed",
    "preset.unknown", "preset.version-mismatch", "preset.pattern-version-mismatch", "preset.invalid",
    "publication.unauthorized", "publication.conflict", "publication.invalid", "publication.unchanged",
    "publication.context-mismatch", "draft.conflict", "draft.not-found", "draft.exists", "revision.not-found",
    "editor.invalid-command", "editor.action-disabled", "editor.confirmation-required",
    "editor.confirmation-stale", "editor.confirmation-expired", "editor.confirmation-reused",
    "editor.session-expired", "editor.load-failed", "editor.preferences-invalid",
    "editor.config-invalid", "editor.nothing-to-undo", "editor.nothing-to-redo",
    "editor.unsaved-changes", "editor.infrastructure-failed",
    "logout", "revocation", "shutdown",
  ]
  // Every code emitted by a command must be assignable to TelemetryReason.
  const sample: TelemetryReason = codes[0]!
  expect(sample).toBe("schema.invalid")
  // @ts-expect-error arbitrary free text is not a telemetry reason
  const invalid: TelemetryReason = "some free text"
  expect(invalid).toBeDefined()
})
