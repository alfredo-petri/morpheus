import { describe, expect, it } from "vitest"
import { EDITOR_ERROR_CODES, editorMessages, formatDesignError, resolveEditorPreferences, type EditorMessages } from "../src/editor/index.ts"
import { ERROR_CODES, MIGRATION_ERROR_CODES, PRESET_ERROR_CODES, type DesignError } from "../src/core/index.ts"
import { PUBLICATION_ERROR_CODES } from "../src/publication/index.ts"
import { makeEditor } from "./editor-helpers.ts"
import { catalog081 } from "./catalog-081.ts"

describe("C13: editor preferences layers and defaults", () => {
  it("resolves the recommended defaults without DOM or matchMedia", () => {
    const result = resolveEditorPreferences({ host: {} })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.locale).toBe("en")
    expect(result.value.values).toMatchObject({
      locale: "en", theme: "system", motion: "system", editorDensity: "comfortable", editorPanel: "end",
      previewWidths: [360, 768, 1280], previewTheme: "editor", previewMotion: "editor",
      previewDefaultWidth: 768, previewCompare: "working", historyDepth: 50,
      undoAfterSave: "keep", leaveWithUnsaved: "confirm",
    })
    expect(result.value.effective).toEqual({ theme: "system", motion: "full", previewTheme: "system", previewMotion: "full" })
    expect(result.value.availableLocales).toEqual(["en", "pt-BR"])
    expect(result.value.messages).toBe(editorMessages.en)
    expect(result.value.catalogs.en).toBe(result.value.messages)
    expect(result.value.diagnostics).toEqual([])
  })

  it("applies host, organization and user layers in order and exposes locked options", () => {
    const result = resolveEditorPreferences({
      host: { theme: "dark", motion: "full", editorPanel: "start", locale: "en", historyDepth: 10 },
      organization: { motion: "reduced", editorPanel: "end", historyDepth: 20 },
      user: { theme: "light", locale: "pt-BR", historyDepth: 30 },
      lockedOptions: ["editorDensity"],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.values).toMatchObject({ theme: "light", motion: "reduced", editorPanel: "end", locale: "pt-BR", historyDepth: 30 })
    expect(result.value.locale).toBe("pt-BR")
    expect(result.value.messages).toBe(editorMessages["pt-BR"])
    expect(result.value.catalogs["pt-BR"]).toBe(result.value.messages)
    expect(result.value.lockedOptions).toEqual(["editorDensity"])
  })

  it("restricts previewWidths at the host and organization layers and handles missing values", () => {
    const defaults = resolveEditorPreferences({ host: {} })
    expect(defaults.ok && defaults.value.values.previewWidths).toEqual([360, 768, 1280])

    for (const previewWidths of [[], [360, 360], [360.5], [200], [3000], "wide"]) {
      const result = resolveEditorPreferences({ host: { previewWidths } })
      expect(result.ok, JSON.stringify(previewWidths)).toBe(false)
      if (!result.ok) expect(result.error).toMatchObject({ code: "editor.preferences-invalid", option: "previewWidths", reason: { layer: "host" } })
    }

    const narrowed = resolveEditorPreferences({ host: { previewWidths: [1280, 360] } })
    expect(narrowed.ok && narrowed.value.values.previewWidths).toEqual([360, 1280])

    for (const previewWidths of [[], [360, 360], [360, 900], [360.5], [200]]) {
      const result = resolveEditorPreferences({ host: { previewWidths: [360, 1280] }, organization: { previewWidths, theme: "dark" } })
      expect(result.ok).toBe(true)
      if (!result.ok) continue
      expect(result.value.values.previewWidths).toEqual([360, 1280])
      // The whole organization layer falls back, including its other keys.
      expect(result.value.values.theme).toBe("system")
      expect(result.value.diagnostics).toContainEqual(expect.objectContaining({
        code: "editor.preferences-invalid", layer: "organization", option: "previewWidths",
      }))
    }

    const subset = resolveEditorPreferences({ host: { previewWidths: [360, 768, 1280] }, organization: { previewWidths: [360, 1280] } })
    expect(subset.ok && subset.value.values.previewWidths).toEqual([360, 1280])

    const userWidths = resolveEditorPreferences({ host: {}, user: { previewWidths: [360], theme: "dark" } })
    expect(userWidths.ok).toBe(true)
    if (!userWidths.ok) return
    expect(userWidths.value.values.previewWidths).toEqual([360, 768, 1280])
    expect(userWidths.value.values.theme).toBe("system")
    expect(userWidths.value.diagnostics).toContainEqual(expect.objectContaining({
      code: "editor.preferences-invalid", layer: "user", option: "previewWidths",
    }))
  })

  it("falls back the whole layer on an out-of-scope key and ignores only locked keys in organization and user layers", () => {
    const orgLocale = resolveEditorPreferences({ host: { locale: "en" }, organization: { locale: "pt-BR", theme: "dark" } })
    expect(orgLocale.ok).toBe(true)
    if (!orgLocale.ok) return
    expect(orgLocale.value.values.theme).toBe("system")
    expect(orgLocale.value.diagnostics).toContainEqual(expect.objectContaining({
      code: "editor.preferences-invalid", layer: "organization", option: "locale", reason: expect.objectContaining({ issue: "out-of-scope" }),
    }))

    const locked = resolveEditorPreferences({
      host: { theme: "dark" },
      user: { theme: "light", editorPanel: "start" },
      lockedOptions: ["theme"],
    })
    expect(locked.ok).toBe(true)
    if (!locked.ok) return
    expect(locked.value.values).toMatchObject({ theme: "dark", editorPanel: "start" })
    expect(locked.value.diagnostics).toContainEqual(expect.objectContaining({
      code: "editor.preferences-invalid", layer: "user", option: "theme", reason: expect.objectContaining({ issue: "locked" }),
    }))

    const organization = resolveEditorPreferences({ host: { theme: "dark" }, organization: { theme: "light", editorPanel: "start" }, lockedOptions: ["theme"] })
    expect(organization.ok).toBe(true)
    if (organization.ok) {
      expect(organization.value.values).toMatchObject({ theme: "dark", editorPanel: "start" })
      expect(organization.value.diagnostics).toEqual([
        { code: "editor.preferences-invalid", layer: "organization", option: "theme", reason: { layer: "organization", issue: "locked" } },
      ])
    }
    // Another problem in the same user layer still discards it whole.
    const invalid = resolveEditorPreferences({ host: { theme: "dark" }, user: { theme: "light", editorPanel: "start", historyDepth: 0 }, lockedOptions: ["theme"] })
    expect(invalid.ok && invalid.value.values).toMatchObject({ theme: "dark", editorPanel: "end" })

    for (const value of [{ theme: "neon-secret" }, { historyDepth: 0 }, { historyDepth: 1.5 }, { editorDensity: "wide" }, { unknownKey: "secret-value" }]) {
      const result = resolveEditorPreferences({ host: {}, user: value })
      expect(result.ok).toBe(true)
      if (!result.ok) continue
      expect(result.value.diagnostics).toContainEqual(expect.objectContaining({ code: "editor.preferences-invalid", layer: "user" }))
      expect(JSON.stringify(result.value.diagnostics)).not.toContain("secret")
    }
  })

  it("handles locales without catalogs, incomplete additional catalogs and complete additions", () => {
    const hostMissing = resolveEditorPreferences({ host: { locale: "fr" } })
    expect(hostMissing.ok).toBe(true)
    if (!hostMissing.ok) return
    expect(hostMissing.value.locale).toBe("en")
    expect(hostMissing.value.values.locale).toBe("en")
    expect(hostMissing.value.diagnostics).toContainEqual(expect.objectContaining({
      code: "locale-fallback", layer: "host", option: "locale", reason: { issue: "missing-catalog" },
    }))

    const userMissing = resolveEditorPreferences({ host: { locale: "pt-BR" }, user: { locale: "de", theme: "dark" } })
    expect(userMissing.ok && userMissing.value.locale).toBe("pt-BR")
    expect(userMissing.ok && userMissing.value.values.theme).toBe("dark")
    expect(userMissing.ok && userMissing.value.diagnostics).toContainEqual(expect.objectContaining({
      code: "locale-fallback", layer: "user", option: "locale",
    }))

    const partialEs = { "error.editor.session-expired": "La sesión expiró." }
    const partial = resolveEditorPreferences({
      host: { locale: "en" },
      user: { locale: "es" },
      catalogs: { es: partialEs },
    })
    expect(partial.ok).toBe(true)
    if (!partial.ok) return
    expect(partial.value.locale).toBe("es")
    expect(partial.value.messages["error.editor.session-expired"]).toBe("La sesión expiró.")
    expect(partial.value.messages["error.editor.action-disabled"]).toBe(editorMessages.en["error.editor.action-disabled"])
    expect(partial.value.availableLocales).toContain("es")
    expect(partial.value.catalogs.es).toEqual(partial.value.messages)
    const fallback = partial.value.diagnostics.find(item => item.code === "locale-fallback")
    expect(fallback).toMatchObject({ layer: "host", option: "locale" })
    expect((fallback?.reason?.keys as string[]).length).toBe(Object.keys(editorMessages.en).length - 1)

    const complete = { ...editorMessages.en }
    for (const key of Object.keys(complete) as (keyof typeof complete)[]) complete[key] = `ES ${complete[key]}`
    const full = resolveEditorPreferences({ host: { locale: "es" }, catalogs: { es: complete } })
    expect(full.ok).toBe(true)
    if (!full.ok) return
    expect(full.value.locale).toBe("es")
    expect(full.value.values.locale).toBe("es")
    expect(full.value.messages["focus-editor"]).toBe("ES Focus the editor controls")
    expect(full.value.diagnostics).toEqual([])
  })

  it("accepts the frozen 105-key 0.8.1 catalog as EditorMessages and uses it as fallback base for partial fr/ca (round 4 item 2)", () => {
    const oldCatalog: EditorMessages = catalog081
    expect(Object.keys(oldCatalog)).toHaveLength(105)
    const result = resolveEditorPreferences({
      host: { locale: "es" },
      catalogs: {
        es: catalog081,
        fr: { "editor.save": "Enregistrer" },
        ca: { "editor.save": "Desar" },
      },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.locale).toBe("es")
    expect(result.value.messages["editor.save"]).toBe("ES: editor.save")
    expect(result.value.catalogs.fr?.["editor.save"]).toBe("Enregistrer")
    expect(result.value.catalogs.ca?.["editor.save"]).toBe("Desar")
    expect(result.value.catalogs.fr?.["editor.undo"]).toBe("ES: editor.undo")
    expect(result.value.catalogs.ca?.["editor.undo"]).toBe("ES: editor.undo")
    expect(result.value.diagnostics.some(item => item.code === "locale-fallback" && item.reason?.issue === "missing-catalog")).toBe(false)
  })

  it("resolves obsolete previewDefaultWidth with a diagnostic and a permitted fallback", () => {
    const obsolete = resolveEditorPreferences({ host: { previewWidths: [360, 1280] }, user: { previewDefaultWidth: 768 } })
    expect(obsolete.ok).toBe(true)
    if (!obsolete.ok) return
    expect(obsolete.value.values.previewDefaultWidth).toBe(360)
    expect(obsolete.value.diagnostics).toContainEqual(expect.objectContaining({
      code: "obsolete-preferences", layer: "user", option: "previewDefaultWidth",
    }))
    const noDiagnostic = resolveEditorPreferences({ host: { previewWidths: [360, 1280] } })
    expect(noDiagnostic.ok && noDiagnostic.value.values.previewDefaultWidth).toBe(360)
    expect(noDiagnostic.ok && noDiagnostic.value.diagnostics).toEqual([])
    const allowed = resolveEditorPreferences({ host: { previewWidths: [360, 1280] }, user: { previewDefaultWidth: 1280 } })
    expect(allowed.ok && allowed.value.values.previewDefaultWidth).toBe(1280)
    const invalid = resolveEditorPreferences({ host: {}, user: { previewDefaultWidth: 100 } })
    expect(invalid.ok).toBe(true)
    if (!invalid.ok) return
    expect(invalid.value.values.previewDefaultWidth).toBe(768)
    expect(invalid.value.diagnostics).toContainEqual(expect.objectContaining({ code: "editor.preferences-invalid", layer: "user", option: "previewDefaultWidth" }))
    const fractional = resolveEditorPreferences({ host: {}, user: { previewDefaultWidth: 768.5 } })
    expect(fractional.ok && fractional.value.diagnostics.some(item => item.code === "editor.preferences-invalid")).toBe(true)
  })

  it("resolves effective theme, motion and preview values with runtime signals", () => {
    const inherited = resolveEditorPreferences({ host: { theme: "inherit" }, inheritedTheme: "dark" })
    expect(inherited.ok && inherited.value.effective.theme).toBe("dark")
    expect(inherited.ok && inherited.value.effective.previewTheme).toBe("dark")
    const absent = resolveEditorPreferences({ host: { theme: "inherit" } })
    expect(absent.ok && absent.value.effective.theme).toBe("system")

    const reduced = resolveEditorPreferences({ host: { motion: "full" }, user: { previewMotion: "full" }, systemReducedMotion: true })
    expect(reduced.ok && reduced.value.effective.motion).toBe("reduced")
    expect(reduced.ok && reduced.value.effective.previewMotion).toBe("reduced")
    const notReduced = resolveEditorPreferences({ host: { motion: "full" }, user: { previewTheme: "light" }, systemReducedMotion: false })
    expect(notReduced.ok && notReduced.value.effective.motion).toBe("full")
    expect(notReduced.ok && notReduced.value.effective.previewTheme).toBe("light")

    const systemPreview = resolveEditorPreferences({ host: { theme: "dark" }, user: { previewTheme: "system", previewMotion: "editor" } })
    expect(systemPreview.ok && systemPreview.value.effective.previewTheme).toBe("system")
    expect(systemPreview.ok && systemPreview.value.effective.previewMotion).toBe("full")
    const editorPreview = resolveEditorPreferences({ host: { theme: "dark", motion: "reduced" }, user: { previewTheme: "editor", previewMotion: "editor" } })
    expect(editorPreview.ok && editorPreview.value.effective.previewTheme).toBe("dark")
    expect(editorPreview.ok && editorPreview.value.effective.previewMotion).toBe("reduced")
  })

  it("sanitizes host labels without preferences errors and keeps redaction", () => {
    const result = resolveEditorPreferences({
      host: {},
      labels: {
        patterns: { editorial: { label: "Brand editorial", description: "Host description" }, bad: { label: "" } },
        controls: { product: { density: { label: "Host density" }, bad: { label: "\u0000control" } } },
        variants: { hero: { typographic: { label: "Host hero" } } },
      },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.labels).toEqual({
      patterns: { editorial: { label: "Brand editorial", description: "Host description" } },
      controls: { product: { density: { label: "Host density" } } },
      variants: { hero: { typographic: { label: "Host hero" } } },
    })
    expect(result.value.diagnostics).toEqual([])
  })

  it("rejects an invalid host layer in resolution and while creating a session", async () => {
    const result = resolveEditorPreferences({ host: { previewWidths: [] } })
    expect(result.ok).toBe(false)
    await expect(makeEditor({ preferences: { host: { previewWidths: [] } } })).rejects.toMatchObject({
      code: "editor.preferences-invalid", reason: { layer: "host" },
    })
    const org = await makeEditor({ preferences: { host: {}, organization: { previewWidths: [] }, user: { theme: "unsupported" } } })
    expect(org.session.preferences().diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "editor.preferences-invalid", layer: "organization", option: "previewWidths" }),
      expect.objectContaining({ code: "editor.preferences-invalid", layer: "user", option: "theme" }),
    ]))
  })
})

describe("C12/C20: message catalogs and formatting", () => {
  it("has a message for every error code in both languages and a label for every reference parameter", async () => {
    const codes = new Set<string>([
      ...ERROR_CODES, ...MIGRATION_ERROR_CODES, ...PRESET_ERROR_CODES, ...PUBLICATION_ERROR_CODES, ...EDITOR_ERROR_CODES,
    ])
    for (const messages of Object.values(editorMessages)) {
      for (const code of codes) expect(messages[`error.${code}` as keyof typeof messages], code).toBeTruthy()
      for (const key of ["focus-editor", "pref.locale", "pref.layer.host", "diagnostic.locale-fallback", "editor.title"]) {
        expect(messages[key as keyof typeof messages], key).toBeTruthy()
      }
    }
    const { referenceManifest } = await import("../src/core/index.ts")
    for (const pattern of referenceManifest.patterns) {
      for (const messages of Object.values(editorMessages)) {
        expect(messages[`label.pattern.${pattern.id}` as keyof typeof messages], pattern.id).toBeTruthy()
        for (const control of Object.keys(pattern.controls)) {
          expect(messages[`label.control.${pattern.id}.${control}` as keyof typeof messages], `${pattern.id}.${control}`).toBeTruthy()
        }
        for (const [type, section] of Object.entries(pattern.sections)) {
          expect(messages[`label.section.${type}` as keyof typeof messages], type).toBeTruthy()
          const variants = "variants" in section ? section.variants : [section.default.variant]
          for (const variant of variants) {
            if (Object.hasOwn(section, "default") && "variants" in section) {
              expect(messages[`label.variant.${type}.${variant}` as keyof typeof messages], `${type}.${variant}`).toBeTruthy()
            } else {
              // Hybrid can choose variants of the concrete sources; reference manifest covers all of them below.
            }
          }
        }
      }
    }
    for (const messages of Object.values(editorMessages)) {
      for (const [type, variants] of Object.entries({ hero: ["typographic", "showcase", "text"], articles: ["list", "cards"], projects: ["list", "grid", "bento"] })) {
        for (const variant of variants) expect(messages[`label.variant.${type}.${variant}` as keyof typeof messages]).toBeTruthy()
      }
    }
  })

  it("formats errors with Intl numbers without echoing free text", () => {
    const error: DesignError = {
      code: "contrast.insufficient",
      path: ["identity", "brand"],
      reason: { theme: "light", foreground: "text", background: "background", use: "text", minimum: 4.5, ratio: 3.1234, secret: "raw-token-value" },
    }
    expect(formatDesignError(error, editorMessages.en)).toContain("3.12")
    expect(formatDesignError(error, editorMessages["pt-BR"])).toContain("3,12")
    expect(formatDesignError(error, editorMessages.en)).not.toContain("raw-token-value")
  })
})
