import { describe, expect, it } from "vitest"
import type { DesignConfig } from "../src/core/index.ts"
import { referenceManifest } from "../src/core/index.ts"
import { createDesignPublication, createInMemoryDesignRepository } from "../src/publication/index.ts"
import { compareLoadedPreviewConfigs } from "../src/preview/server.ts"
import { context, profiles, withActive } from "./fixtures.ts"
import { allow, clock } from "./publication-helpers.ts"

/** The service comparison of the same two snapshots, published to draft. */
async function service(working: DesignConfig | null, published: DesignConfig | null) {
  const repository = createInMemoryDesignRepository()
  const compare = createDesignPublication({
    repository: {
      ...repository,
      draft: async () => working && { context, config: working, base: null, draftVersion: 1, state: "open", origin: "edit", restoredFrom: null },
      head: async () => published && { context, config: published, number: 1, previous: null, publishedAt: "2026-12-21T12:00:00.000Z", actor: "ana", restoredFrom: null },
    },
    policy: allow, clock, events: { deliver: async () => {} }, manifest: referenceManifest,
  })
  return compare.compare({ context, actor: "ana", from: "head", to: "draft" })
}

const withVersion = (version: string, config: DesignConfig = profiles): DesignConfig => ({ ...config, patterns: { ...config.patterns, editorial: version } })
const hybrid = withActive({ ...profiles, patterns: { ...profiles.patterns, hybrid: "1.0.0" } }, "hybrid")

describe("compareLoadedPreviewConfigs against the service (C16)", () => {
  it.each<[string, DesignConfig, DesignConfig]>([
    ["equal", profiles, profiles],
    ["changed", withActive(profiles, "product"), profiles],
    ["an active Hybrid with a used source", { ...hybrid, preferences: { ...hybrid.preferences, editorial: { controls: { readingWidth: 60 } } } }, hybrid],
    ["an old version on both sides", { ...withVersion("0.9.0"), activePattern: "product" }, withVersion("0.9.0")],
    ["old versions that differ", withVersion("0.9.0"), profiles],
    ["a newer draft", withVersion("2.0.0"), profiles],
    ["a newer head", profiles, withVersion("2.0.0")],
    ["a newer version on both sides", withVersion("2.0.0"), withVersion("2.0.0")],
    ["a newer schema", { ...profiles, schemaVersion: 2 } as never, profiles],
    ["an invalid draft", { ...profiles, identity: {} } as never, profiles],
    ["an invalid head", profiles, { ...profiles, identity: {} } as never],
  ])("matches for %s", async (_name, working, published) => {
    const expected = await service(working, published)
    const actual = compareLoadedPreviewConfigs({ working, published, context, manifest: referenceManifest })
    if (expected.ok) expect(actual).toEqual({ ok: true, changes: expected.value })
    else expect(actual).toEqual({ ok: false, error: { code: expected.error.code, errors: expected.error.errors } })
  })

  it("compares published to draft, never the other way", () => {
    const result = compareLoadedPreviewConfigs({ working: withActive(profiles, "product"), published: profiles, context, manifest: referenceManifest })
    expect(result).toMatchObject({ ok: true, changes: [{ path: ["activePattern"], before: "editorial", after: "product" }] })
  })

  it("marks only the shadowed control of a used Hybrid source as not effective (D-024)", () => {
    const working = { ...hybrid, preferences: { ...hybrid.preferences, editorial: { controls: { readingWidth: 60, motion: "none" } } } }
    const result = compareLoadedPreviewConfigs({ working, published: hybrid, context, manifest: referenceManifest })
    if (!result.ok) throw new Error(JSON.stringify(result.error))
    const effective = Object.fromEntries(result.changes.map(change => [change.path.join("."), change.effective]))
    expect(effective["preferences.editorial.controls.readingWidth"]).toBe(false)
    expect(effective["preferences.editorial.controls.motion"]).toBe(true)
  })

  it("names one missing side as the service does", async () => {
    for (const [working, published, code] of [[null, profiles, "draft.not-found"], [profiles, null, "revision.not-found"]] as const) {
      expect(compareLoadedPreviewConfigs({ working, published, context, manifest: referenceManifest })).toEqual({ ok: false, error: { code } })
      expect(await service(working, published)).toMatchObject({ ok: false, error: { code } })
    }
  })

  it("reports the missing draft first when both sides are missing, an exception to the service (round 19 item 3)", async () => {
    expect(compareLoadedPreviewConfigs({ working: null, published: null, context, manifest: referenceManifest })).toEqual({ ok: false, error: { code: "draft.not-found" } })
    // The service loads `from` (the head) before `to` (the draft).
    expect(await service(null, null)).toMatchObject({ ok: false, error: { code: "revision.not-found" } })
  })

  it("refuses snapshots of another context", () => {
    const foreign = { ...profiles, context: { organization: "globex", surface: "public" } } as const
    expect(compareLoadedPreviewConfigs({ working: foreign, published: foreign, context, manifest: referenceManifest })).toEqual({
      ok: false, error: { code: "publication.invalid", errors: [{ code: "context.mismatch", path: ["context"], reason: { fields: ["organization"] } }] },
    })
  })
})
