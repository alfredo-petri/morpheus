import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { DesignConfig, DesignManifest, DesignResolution, DesignResult } from "../src/core/index.ts"
import { compatAvailability, hasCompatTag, prepareCompatDist } from "./compat-old.ts"
import { capabilities, deepFreeze, input, profiles } from "./fixtures.ts"

type CoreModule = typeof import("../src/core/index.ts")
type CssModule = typeof import("../src/css/index.ts")
type AstroModule = typeof import("../src/astro/index.ts")
type PublicationModule = typeof import("../src/publication/index.ts")
type EditorModule = typeof import("../src/editor/index.ts")

interface Modules {
  readonly core: CoreModule
  readonly css: CssModule
  readonly astro: AstroModule
  readonly publication: PublicationModule
  readonly editor: EditorModule
}

const root = join(import.meta.dirname, "..")
const providedOldDist = process.env.MORPHEUS_COMPAT_OLD_DIST
const compatAvailable = compatAvailability({
  provided: providedOldDist,
  tagAvailable: Boolean(providedOldDist) || hasCompatTag(),
  ci: process.env.CI,
})
const describeCompat = compatAvailable ? describe : describe.skip
let prepared: ReturnType<typeof prepareCompatDist> | undefined
let oldRoot = ""
let oldModules: Modules
let newModules: Modules

async function loadModules(packageRoot: string): Promise<Modules> {
  const load = async <T>(path: string): Promise<T> => {
    const url = pathToFileURL(join(packageRoot, path)).href
    return await import(/* @vite-ignore */ url) as T
  }
  return {
    core: await load<CoreModule>("dist/core/index.js"),
    css: await load<CssModule>("dist/css/index.js"),
    astro: await load<AstroModule>("dist/astro/index.js"),
    publication: await load<PublicationModule>("dist/publication/index.js"),
    editor: await load<EditorModule>("dist/editor/index.js"),
  }
}

beforeAll(async () => {
  if (providedOldDist) oldRoot = providedOldDist
  else {
    prepared = prepareCompatDist()
    oldRoot = prepared.root
  }
  oldModules = await loadModules(oldRoot)
  newModules = await loadModules(root)
})

afterAll(() => {
  prepared?.cleanup()
})

function ok<T extends { readonly ok: boolean }>(result: T): Extract<T, { readonly ok: true }> {
  if (!result.ok) throw new Error(JSON.stringify(result))
  return result as Extract<T, { readonly ok: true }>
}

function resolution(modules: Modules, config: DesignConfig = profiles, manifest: DesignManifest = modules.core.referenceManifest): DesignResolution {
  const result = modules.core.resolveDesign(input(config, { manifest })) as DesignResult
  return ok(result).value
}

describeCompat("compatibility with the published 0.8.0 dist", () => {
  it("keeps CSS variables identical for valid resolutions, including extra color/note fields being ignored", () => {
    const customManifest: DesignManifest = deepFreeze({
      patterns: [{
        kind: "concrete",
        id: "custom",
        version: "1.0.0",
        controls: {
          offset: { kind: "range", min: -8, max: 8, step: 1, unit: "px", default: -2 },
          tone: { kind: "choice", values: ["calm", "bold"], default: "calm" },
        },
        constraints: [],
        sections: { hero: { variants: ["only"], default: "only" } },
      }],
    })
    const customConfig = deepFreeze<DesignConfig>({
      ...profiles,
      activePattern: "custom",
      patterns: { custom: "1.0.0" },
      preferences: { custom: { controls: { offset: -2, tone: "bold" } } },
      identity: { ...profiles.identity, radius: 1e-7, motion: 1e-7 },
    })
    const customCapabilities = deepFreeze({
      sections: [{ id: "intro", type: "hero" }],
      renderers: { hero: ["only"] },
      fonts: { "serif-sans": { heading: ["Sans-Serif", "Serif", "SYSTEM-UI"], body: ["Inter", "sans-serif"] } },
    })
    const hybridConfig = deepFreeze<DesignConfig>({
      ...profiles,
      activePattern: "hybrid",
      patterns: { editorial: "1.0.0", product: "1.0.0", hybrid: "1.0.0" },
      preferences: {
        hybrid: { controls: { readingWidth: 70 } },
        editorial: { controls: { readingWidth: 72, motion: "none" } },
        product: { controls: { density: "compact", previewEffects: "off" } },
      },
    })
    const customResult = newModules.core.resolveDesign({
      context: profiles.context,
      capabilities: customCapabilities,
      manifest: customManifest,
      config: customConfig,
    }) as DesignResult
    const baseResolutions = [
      resolution(newModules),
      resolution(newModules, deepFreeze({ ...profiles, activePattern: "product", patterns: { editorial: "1.0.0", product: "1.0.0" }, preferences: {} })),
      resolution(newModules, hybridConfig),
      ok(customResult).value,
    ]
    const extra = structuredClone(baseResolutions[0]!) as unknown as { tokens: { color: { light: Record<string, unknown>; dark: Record<string, unknown> } } }
    // Extra roles and notes in tokens.color are ignored by 0.8.0 and must still be ignored.
    for (const theme of [extra.tokens.color.light, extra.tokens.color.dark]) {
      theme.highlight = { $type: "color", $value: { colorSpace: "oklch", components: [0.7, 0.1, 40], alpha: 1, hex: "#b45309" } }
      theme.note = "host metadata"
    }
    const extraResolution = extra as unknown as DesignResolution
    for (const resolved of [...baseResolutions, extraResolution]) {
      const oldSets = oldModules.css.toCssVariables(resolved)
      const newSets = newModules.css.toCssVariables(resolved)
      expect(newSets).toEqual(oldSets)
    }
    for (const resolved of baseResolutions) {
      expect(newModules.css.surfaceAttributes(resolved)).toEqual(oldModules.css.surfaceAttributes(resolved))
    }

  })

  it("keeps surface attributes identical for valid choice and range controls", () => {
    const product = resolution(newModules, deepFreeze({ ...profiles, activePattern: "product", patterns: { editorial: "1.0.0", product: "1.0.0" }, preferences: { product: { sections: { work: { variant: "bento" } } } } }))
    const manifestWithPatternChoice: DesignManifest = deepFreeze({
      patterns: oldModules.core.referenceManifest.patterns.map(pattern => pattern.id !== "editorial" ? pattern : {
        ...pattern,
        controls: { ...pattern.controls, pattern: { kind: "choice" as const, values: ["a", "b"], default: "a" } },
      }),
    })
    const patternChoiceResolution = resolution(newModules, profiles, manifestWithPatternChoice)
    for (const resolved of [resolution(newModules), product, patternChoiceResolution]) {
      const oldAttrs = oldModules.css.surfaceAttributes(resolved)
      const newAttrs = newModules.css.surfaceAttributes(resolved)
      expect(newAttrs).toEqual(oldAttrs)
      expect(Object.isFrozen(newAttrs)).toBe(true)
    }
  })

  it("keeps toCssText identical for valid scopes, selectors, dark media and reduced motion", () => {
    const resolved = resolution(newModules)
    const oldSets = oldModules.css.toCssVariables(resolved)
    const newSets = newModules.css.toCssVariables(resolved)
    const scopes = [
      { surface: '[data-morpheus-org="acme"][data-morpheus-surface="public"]', dark: ":where(.dark) &" },
      { surface: '[data-morpheus-org="acme"][data-morpheus-surface="public"]', dark: "&[data-color-scheme=\"dark\"]", reducedMotion: { selector: '[data-morpheus-motion="reduced"]' } },
      { surface: ".site", dark: ".dark&" },
      { surface: ".site", dark: "[data-theme=\"dark\"]&" },
      { surface: ".site", dark: ":where(.dark)&" },
      { surface: ".site", dark: ":not(.light)&" },
      { surface: ".site", dark: "main&" },
      { surface: "#surface", dark: ":where(.dark) &" },
      { surface: "[role=\"region\"]", dark: ":where(.dark) &" },
      { surface: "main.surface", dark: ":where(.dark) &" },
      { surface: "main > .site", dark: "&[data-color-scheme=\"dark\"]" },
      { surface: "main > section[data-morpheus-surface=\"public\"]", dark: { selector: '[data-morpheus-theme="system"] &', media: { prefersColorScheme: "dark" as const } } },
      { surface: ".site", dark: { media: { prefersColorScheme: "dark" as const } } },
      { surface: ".site", dark: ".dark &", reducedMotion: { media: true as const, selector: ".reduced" } },
    ]
    for (const scope of scopes) {
      expect(newModules.css.toCssText(newSets, scope as never), JSON.stringify(scope)).toBe(oldModules.css.toCssText(oldSets, scope as never))
    }
  })

  it("keeps Astro surface helpers identical", () => {
    const resolved = resolution(newModules)
    const options = [
      { theme: "light" as const, motion: "full" as const },
      { theme: "dark" as const, motion: "reduced" as const },
      { theme: "system" as const, motion: "system" as const },
      { theme: "inherit" as const, motion: "reduced" as const },
    ]
    for (const option of options) {
      expect(newModules.astro.surfaceProps(resolved, option)).toEqual(oldModules.astro.surfaceProps(resolved, option))
    }
    const scope = { surface: ".site", dark: ":where(.dark) &", reducedMotion: { selector: ".reduced" } }
    expect(newModules.astro.surfaceStyleSheet(resolved, scope)).toBe(oldModules.astro.surfaceStyleSheet(resolved, scope))
  })

  it("keeps preference diagnostics and notifications identical for obsolete width and locale fallback updates", async () => {
    async function run(modules: Modules) {
      const clock = { now: () => new Date("2026-12-23T12:00:00.000Z") }
      const policy = { authorize: async () => ({ allowed: true }) }
      const publication = modules.publication.createDesignPublication({
        repository: modules.publication.createInMemoryDesignRepository(),
        policy,
        clock,
        events: { deliver: async () => {} },
        manifest: modules.core.referenceManifest,
      })
      const session = await modules.editor.createEditorSession({
        publication,
        policy,
        clock,
        context: profiles.context,
        actor: "ana",
        sessionId: "tab-1",
        capabilities,
        manifest: modules.core.referenceManifest,
        preferences: { host: { previewWidths: [360, 1024], locale: "en" } },
        initialConfig: profiles,
      })
      let heard = 0
      session.subscribe(() => { heard++ })
      const snapshots: unknown[] = []
      const record = async (patch: Record<string, unknown>) => {
        heard = 0
        const result = await session.updatePreferences(patch as never)
        snapshots.push({
          ok: result.ok,
          resultDiagnostics: result.ok ? result.diagnostics : undefined,
          sessionDiagnostics: session.preferences().diagnostics,
          values: session.preferences().values,
          effective: session.preferences().effective,
          heard,
        })
      }
      await record({ previewDefaultWidth: 500 })
      await record({ previewDefaultWidth: 1280 })
      await record({ locale: "de" })
      await record({ locale: "en" })
      return snapshots
    }
    expect(await run(newModules)).toEqual(await run(oldModules))
  })

  it("keeps the public runtime exports and referenceManifest value identical", () => {
    for (const key of ["core", "css", "astro", "publication", "editor"] as const) {
      // 0.9.0 adds exports; every 0.8.0 export stays.
      for (const name of Object.keys(oldModules[key])) expect(Object.keys(newModules[key]), `${key}.${name}`).toContain(name)
    }
    expect(newModules.core.referenceManifest).toEqual(oldModules.core.referenceManifest)
    // The 0.9.0 literal option is the same value with a narrower type, never a changed export.
    expect((newModules.core as unknown as { referenceManifestLiteral: unknown }).referenceManifestLiteral).toEqual(oldModules.core.referenceManifest)
  })

  it("keeps public declaration targets identical to 0.8.0", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { exports: Record<string, string | { types?: string }> }
    const declarations = Object.values(pkg.exports)
      .map(target => typeof target === "string" ? target : target.types)
      .filter((path): path is string => typeof path === "string" && path.endsWith(".d.ts"))
    expect(declarations.length).toBeGreaterThan(0)
    // 0.9.0 adds entries (the preview) and the literal reference manifest; existing declarations are otherwise unchanged.
    const additive = new Map([
      ["./dist/core/index.d.ts", (old: string) => old.replace('export { referenceManifest } from "./reference.ts";', 'export { referenceManifest, referenceManifestLiteral } from "./reference.ts";')],
    ])
    for (const file of declarations) {
      let previous: string
      try {
        previous = readFileSync(join(oldRoot, file), "utf8")
      } catch {
        expect(readFileSync(join(root, file), "utf8").length, file).toBeGreaterThan(0)
        continue
      }
      if (file === "./dist/core/reference.d.ts") {
        expect(previous).toContain("export declare const referenceManifest: DesignManifest;")
        const current = readFileSync(join(root, file), "utf8")
        expect(current).toContain("export declare const referenceManifest: DesignManifest;")
        expect(current).toContain("export declare const referenceManifestLiteral:")
        continue
      }
      const convert = additive.get(file)
      expect(readFileSync(join(root, file), "utf8"), file).toBe(convert ? convert(previous) : previous)
    }
  })

  it("ignores undefined keys in diffDesign (0.8.0 reported them)", () => {
    const before = { ...structuredClone(profiles), preferences: { ...profiles.preferences, editorial: { controls: { readingWidth: 72 }, sections: undefined } } }
    const oldResult = oldModules.core.diffDesign(before, profiles) as { ok: boolean; value?: readonly unknown[] }
    const newResult = newModules.core.diffDesign(before, profiles) as { ok: boolean; value?: readonly unknown[] }
    expect(newResult).toEqual({ ok: true, value: [] })
    expect(oldResult.ok).toBe(true)
    expect(oldResult.value?.length).toBeGreaterThan(0)
  })
})
