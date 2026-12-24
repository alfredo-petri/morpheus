import { describe, expect, it } from "vitest"
import { makeEditor, preferences, seedDraft } from "./editor-helpers.ts"

describe("neutral preference signals", () => {
  it("keeps the resolved reference and diagnostics and does not notify", async () => {
    const { session } = await makeEditor({
      repository: await seedDraft(),
      preferences: preferences({
        host: { theme: "light", motion: "full" },
        organization: { historyDepth: 30 },
        user: { locale: "pt-BR", theme: "light", previewTheme: "system", historyDepth: 7 },
        lockedOptions: ["theme"],
        systemReducedMotion: false,
        inheritedTheme: "dark",
      }),
    })
    const beforeState = session.state()
    const before = session.preferences()
    expect(before.diagnostics).toEqual([
      { code: "editor.preferences-invalid", layer: "user", option: "theme", reason: { layer: "user", issue: "locked" } },
    ])
    let heard = 0
    session.subscribe(() => { heard++ })
    for (const result of [
      await session.updateSystemReducedMotion(false),
      await session.updateInheritedTheme("dark"),
      await session.updatePreferences({ locale: "pt-BR", historyDepth: 7 }),
    ]) {
      expect(result.ok).toBe(true)
      if (!result.ok) continue
      expect(result.value).toBe(before)
      expect(result.diagnostics).toBe(before.diagnostics)
      expect(result.diagnostics).toEqual(before.diagnostics)
    }
    expect(session.preferences()).toBe(before)
    expect(session.preferences().diagnostics).toBe(before.diagnostics)
    expect(session.state()).toBe(beforeState)
    expect(heard).toBe(0)
  })
})

describe("first system motion signal", () => {
  const locked = () => makeEditor({
    preferences: preferences({ host: { theme: "light", motion: "full" }, user: { theme: "dark", historyDepth: 7 }, lockedOptions: ["theme"] }),
  })

  it("keeps the snapshot, the diagnostics and the silence when no signal becomes no reduction", async () => {
    const { session } = await locked()
    const before = session.preferences()
    expect(before.diagnostics).toHaveLength(1)
    let heard = 0
    session.subscribe(() => { heard++ })
    const result = await session.updateSystemReducedMotion(false)
    expect(result.ok && result.value).toBe(before)
    expect(result.ok && result.diagnostics).toBe(before.diagnostics)
    expect(session.preferences()).toBe(before)
    expect(heard).toBe(0)
  })

  it("still applies and undoes a real reduction", async () => {
    const { session } = await locked()
    let heard = 0
    session.subscribe(() => { heard++ })
    await session.updateSystemReducedMotion(true)
    expect(session.preferences().effective).toMatchObject({ motion: "reduced", previewMotion: "reduced" })
    await session.updateSystemReducedMotion(false)
    expect(session.preferences().effective).toMatchObject({ motion: "full", previewMotion: "full" })
    expect(heard).toBe(2)
  })
})

describe("non-neutral preference updates", () => {
  it("restores obsolete width and locale fallback diagnostics with notification and removes them when corrected", async () => {
    for (const width of [500, 1280]) {
      const { session } = await makeEditor({
        repository: await seedDraft(),
        preferences: preferences({ host: { previewWidths: [360, 1024], locale: "en" } }),
        initialConfig: undefined,
      })
      let heard = 0
      session.subscribe(() => { heard++ })
      const invalid = await session.updatePreferences({ previewDefaultWidth: width })
      expect(invalid.ok).toBe(true)
      if (!invalid.ok) throw new Error(JSON.stringify(invalid))
      expect(invalid.diagnostics).toContainEqual({
        code: "obsolete-preferences", layer: "user", option: "previewDefaultWidth", reason: { issue: "outside-preview-widths" },
      })
      expect(invalid.diagnostics).toBe(session.preferences().diagnostics)
      expect(heard).toBe(1)
      const fixed = await session.updatePreferences({ previewDefaultWidth: 360 })
      expect(fixed.ok).toBe(true)
      if (!fixed.ok) throw new Error(JSON.stringify(fixed))
      expect(fixed.diagnostics).toEqual([])
      expect(session.preferences().diagnostics).toEqual([])
      expect(heard).toBe(2)
    }
    {
      const { session } = await makeEditor({
        repository: await seedDraft(),
        preferences: preferences({ host: { locale: "en" } }),
      })
      let heard = 0
      session.subscribe(() => { heard++ })
      const missing = await session.updatePreferences({ locale: "de" })
      expect(missing.ok).toBe(true)
      if (!missing.ok) throw new Error(JSON.stringify(missing))
      expect(missing.diagnostics).toContainEqual({
        code: "locale-fallback", layer: "user", option: "locale", reason: { issue: "missing-catalog" },
      })
      expect(missing.value.locale).toBe("en")
      expect(missing.diagnostics).toBe(session.preferences().diagnostics)
      expect(heard).toBe(1)
      const fixed = await session.updatePreferences({ locale: "en" })
      expect(fixed.ok).toBe(true)
      if (!fixed.ok) throw new Error(JSON.stringify(fixed))
      expect(fixed.diagnostics).toEqual([])
      expect(session.preferences().diagnostics).toEqual([])
      expect(heard).toBe(2)
    }
  })
})
