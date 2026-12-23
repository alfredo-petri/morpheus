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
      await session.updateInheritedTheme(null),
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
