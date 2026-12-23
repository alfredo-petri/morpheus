import { describe, expect, it } from "vitest"
import type { DesignConfig, DesignContext, DesignManifest, DesignResolution, DesignResult } from "../src/core/index.ts"
import { referenceManifest, resolveDesign } from "../src/core/index.ts"
import type { CssVariableSets } from "../src/css/index.ts"
import { surfaceAttributes, toCssText, toCssVariables } from "../src/css/index.ts"
import { deepFreeze, input, profiles, withActive } from "./fixtures.ts"

function ok(result: DesignResult): DesignResolution {
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

function cloneSets(resolution: DesignResolution): CssVariableSets {
  return structuredClone(toCssVariables(resolution))
}

function resolution(activePattern: string, context: DesignContext = { organization: "acme", surface: "public" }) {
  const config: DesignConfig = deepFreeze({
    ...profiles,
    context,
    activePattern,
    preferences: {
      editorial: { controls: { readingWidth: 72, motion: "none" } },
      product: { controls: { density: "compact", previewEffects: "off" }, sections: { work: { variant: "bento" } } },
    },
  })
  return ok(resolveDesign(input(config, { context })))
}

const ACME_PUBLIC = '[data-morpheus-org="acme"][data-morpheus-surface="public"]'
const ACME_ADMIN = '[data-morpheus-org="acme"][data-morpheus-surface="admin"]'
const GLOBEX_PUBLIC = '[data-morpheus-org="globex"][data-morpheus-surface="public"]'
const GLOBEX_ADMIN = '[data-morpheus-org="globex"][data-morpheus-surface="admin"]'

const editorial = resolution("editorial")

function declarations(vars: Readonly<Record<string, string>>, indent: string): string {
  return Object.entries(vars)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([name, value]) => `${indent}  ${name}: ${value};`)
    .join("\n")
}
function rule(selector: string, vars: Readonly<Record<string, string>>, indent: string): string {
  return `${indent}${selector} {\n${declarations(vars, indent)}\n${indent}}`
}

describe("toCssText values (T15 round trip)", () => {
  it("accepts exactly what toCssVariables emits, including quoted font variants and negative controls", () => {
    const manifest: DesignManifest = deepFreeze({
      patterns: referenceManifest.patterns.map(pattern => pattern.id !== "editorial" ? pattern : {
        ...pattern,
        controls: {
          ...pattern.controls,
          offset: { kind: "range" as const, min: -8, max: 8, step: 1, unit: "px" as const, default: -2 },
        },
      }),
    })
    const capabilities = deepFreeze({
      sections: [
        { id: "intro", type: "hero" },
        { id: "notes", type: "articles" },
        { id: "work", type: "projects" },
      ],
      renderers: {
        hero: ["typographic", "showcase", "text"],
        articles: ["list", "cards"],
        projects: ["list", "grid", "bento"],
      },
      fonts: {
        "serif-sans": {
          heading: ["Sans-Serif", "Serif", "SYSTEM-UI", "Fraunces", "serif"],
          body: ["Inter", "sans-serif"],
        },
      },
    })
    const config: DesignConfig = deepFreeze({
      ...profiles,
      preferences: { editorial: { controls: { readingWidth: 72 } } },
    })
    const resolved = ok(resolveDesign(input(config, { manifest, capabilities })))
    const sets = toCssVariables(resolved)
    expect(sets.light.full["--morpheus-font-heading"]).toBe('"Sans-Serif", "Serif", "SYSTEM-UI", "Fraunces", serif')
    expect(sets.light.full["--morpheus-control-offset"]).toBe("-2px")
    const css = toCssText(sets, { surface: ACME_PUBLIC, dark: ":where(.dark) &" })
    expect(css).toContain('--morpheus-font-heading: "Sans-Serif", "Serif", "SYSTEM-UI", "Fraunces", serif;')
    expect(css).toContain("--morpheus-control-offset: -2px;")
    expect(css).toContain(":where(.dark) [data-morpheus-org=\"acme\"][data-morpheus-surface=\"public\"] {")
  })

  it("accepts exponential notation emitted by toCssVariables for tiny numbers", () => {
    const config: DesignConfig = deepFreeze({
      ...profiles,
      identity: { ...profiles.identity, radius: 1e-7, motion: 1e-7 },
    })
    const resolved = ok(resolveDesign(input(config)))
    const sets = toCssVariables(resolved)
    expect(sets.light.full["--morpheus-radius"]).toBe("1e-7px")
    expect(sets.light.full["--morpheus-duration"]).toBe("1e-7ms")
    const painted = structuredClone(resolved) as DesignResolution
    const width = painted.controls.readingWidth
    if (!width || width.kind !== "range") throw new Error("range fixture missing")
    ;(painted.controls as Record<string, unknown>).readingWidth = { ...width, value: 1e-7 }
    const controlSets = toCssVariables(painted)
    expect(controlSets.light.full["--morpheus-control-reading-width"]).toBe("1e-7ch")
    const css = toCssText(sets, { surface: ACME_PUBLIC, dark: ":where(.dark) &" })
    expect(css).toContain("--morpheus-radius: 1e-7px;")
    expect(() => toCssText(controlSets, { surface: ACME_PUBLIC, dark: ":where(.dark) &" })).not.toThrow()
  })

  it("revalidates the variable sets and refuses invalid values before emitting", () => {
    const scope = { surface: ACME_PUBLIC, dark: ":where(.dark) &" }
    expect(typeof toCssText(cloneSets(editorial), scope)).toBe("string")

    type MutableSets = {
      light: { full: Record<string, string>; reduced: Record<string, string> }
      dark: { full: Record<string, string>; reduced: Record<string, string> }
    }
    const invalid = (mutate: (sets: MutableSets) => void) => {
      const sets = cloneSets(editorial) as unknown as MutableSets
      mutate(sets)
      expect(() => toCssText(sets as unknown as CssVariableSets, scope)).toThrow(TypeError)
    }

    invalid(sets => { sets.light.full["--color-brand"] = "#123456" })
    invalid(sets => { sets.light.full["--morpheus-unknown"] = "x" })
    invalid(sets => { sets.light.full["--morpheus-control-bad"] = "2em" })
    invalid(sets => { sets.light.full["--morpheus-color-brand"] = "#ABCDEF" })
    invalid(sets => { sets.light.full["--morpheus-color-brand"] = "#abc" })
    invalid(sets => { sets.light.full["--morpheus-color-brand"] = "#ffffff; } body { color: red" })
    invalid(sets => { sets.light.full["--morpheus-color-brand"] = "red" })
    invalid(sets => { sets.light.full["--morpheus-font-heading"] = '"serif"' })
    invalid(sets => { sets.light.full["--morpheus-font-body"] = '"system-ui"' })
    invalid(sets => { sets.light.full["--morpheus-font-body"] = "Sans-Serif, serif" })
    invalid(sets => { sets.light.full["--morpheus-font-body"] = '"Inter",serif' })
    invalid(sets => { sets.light.full["--morpheus-font-body"] = '"Inter", "A"; }' })
    invalid(sets => { sets.light.full["--morpheus-font-body"] = '"A\\"B"' })
    invalid(sets => { sets.light.full["--morpheus-font-body"] = "" })
    invalid(sets => { sets.light.full["--morpheus-font-body"] = '"Fraunces",' })
    invalid(sets => { sets.light.full["--morpheus-font-body"] = '"-bad", serif' })
    invalid(sets => { sets.light.full["--morpheus-font-body"] = `"${"a".repeat(65)}"` })
    invalid(sets => { sets.light.full["--morpheus-radius"] = "-1px" })
    invalid(sets => { sets.light.full["--morpheus-radius"] = "1em" })
    invalid(sets => { sets.light.full["--morpheus-radius"] = "Infinitypx" })
    invalid(sets => { sets.light.full["--morpheus-radius"] = "1px;" })
    invalid(sets => { sets.light.full["--morpheus-duration"] = "-2ms" })
    invalid(sets => { sets.light.full["--morpheus-duration"] = "2s" })
    invalid(sets => { sets.light.full["--morpheus-duration"] = "0.5" })
    invalid(sets => { sets.dark.reduced["--morpheus-control-reading-width"] = "2em" })
    invalid(sets => { sets.dark.reduced["--morpheus-control-reading-width"] = "2px;" })
    invalid(sets => { sets.dark.reduced["--morpheus-control-reading-width"] = "+2px" })
    invalid(sets => { sets.dark.reduced["--morpheus-control-reading-width"] = "1e2ch" })
    invalid(sets => { sets.dark.full["--morpheus-space-m"] = "16px;background:red" })
    invalid(sets => { (sets.light as unknown as Record<string, unknown>).full = [] })
    invalid(sets => { (sets.dark as unknown as Record<string, unknown>).full = undefined })
    invalid(sets => { delete (sets.dark as unknown as Record<string, unknown>).reduced })
    for (const [theme, motion, name] of [
      ["light", "full", "--morpheus-radius"],
      ["light", "full", "--morpheus-color-brand"],
      ["light", "full", "--morpheus-font-heading"],
      ["light", "full", "--morpheus-space-m"],
      ["light", "full", "--morpheus-duration"],
      ["light", "reduced", "--morpheus-radius"],
      ["dark", "full", "--morpheus-color-focus"],
      ["dark", "reduced", "--morpheus-font-body"],
    ] as const) {
      invalid(sets => { delete sets[theme][motion][name] })
    }
    invalid(sets => { sets.light.reduced["--morpheus-duration"] = "200ms" })
    invalid(sets => { sets.dark.reduced["--morpheus-duration"] = "1e-7ms" })
    invalid(sets => { sets.dark.reduced["--morpheus-duration"] = "1ms" })
    expect(() => toCssText(null as unknown as CssVariableSets, scope)).toThrow(TypeError)
  })
})

describe("toCssText selectors (C1)", () => {
  it("emits host-scoped light, class dark and the mandatory reduced motion floor without globals", () => {
    const sets = toCssVariables(editorial)
    const css = toCssText(sets, { surface: ACME_PUBLIC, dark: ":where(.dark) &" })
    expect(css).not.toContain(":root")
    expect(css).not.toMatch(/(?:^|[ >])(?:html|body|head|style|script)\s*(?:\{|>|\.|#|\[|,)/m)
    expect(css).toContain(`${ACME_PUBLIC} {`)
    expect(css).toContain(`:where(.dark) ${ACME_PUBLIC} {`)
    expect(css).toContain("@media (prefers-reduced-motion: reduce) {")
    expect(css.split("@media (prefers-reduced-motion: reduce)").length - 1).toBe(1)
    for (const [name, value] of Object.entries(sets.light.full)) expect(css).toContain(`${name}: ${value};`)
    for (const [name, value] of Object.entries(sets.dark.full)) expect(css).toContain(`${name}: ${value};`)
    for (const [name, value] of Object.entries(sets.light.reduced)) expect(css).toContain(`${name}: ${value};`)
    for (const [name, value] of Object.entries(sets.dark.reduced)) expect(css).toContain(`${name}: ${value};`)
    expect(css.indexOf("@media (prefers-reduced-motion: reduce)")).toBeGreaterThan(css.indexOf(`${ACME_PUBLIC} {`))
    expect(toCssText(sets, { surface: ACME_PUBLIC, dark: ":where(.dark) &" })).toBe(css)
  })

  it("emits the exact reduced-motion blocks in light and dark, including the explicit selector composition", () => {
    const sets = toCssVariables(editorial)
    const css = toCssText(sets, {
      surface: ACME_PUBLIC,
      dark: ":where(.dark) &",
      reducedMotion: { selector: '[data-morpheus-motion="reduced"]' },
    })
    const composed = `:is(${ACME_PUBLIC}[data-morpheus-motion="reduced"], [data-morpheus-motion="reduced"] ${ACME_PUBLIC})`
    expect(css).toContain(rule(composed, sets.light.reduced, ""))
    expect(css).toContain(rule(`:where(.dark) ${composed}`, sets.dark.reduced, ""))
    const floor = [
      rule(ACME_PUBLIC, sets.light.reduced, "  "),
      rule(`:where(.dark) ${ACME_PUBLIC}`, sets.dark.reduced, "  "),
    ].join("\n")
    expect(css.endsWith(`@media (prefers-reduced-motion: reduce) {\n${floor}\n}`)).toBe(true)
    expect(css.match(/@media \(prefers-reduced-motion: reduce\)/g)).toHaveLength(1)
  })

  it("supports attribute dark selectors, structured media dark and media-only dark", () => {
    const sets = toCssVariables(editorial)
    const attr = toCssText(sets, { surface: ACME_PUBLIC, dark: '&[data-color-scheme="dark"]' })
    expect(attr).toContain(`[data-morpheus-org="acme"][data-morpheus-surface="public"][data-color-scheme="dark"] {`)
    const both = toCssText(sets, {
      surface: ACME_PUBLIC,
      dark: { selector: '[data-morpheus-theme="system"] &', media: { prefersColorScheme: "dark" } },
    })
    expect(both).toContain("@media (prefers-color-scheme: dark) {")
    expect(both).toContain(`[data-morpheus-theme="system"] ${ACME_PUBLIC} {`)
    const mediaOnly = toCssText(sets, { surface: ACME_PUBLIC, dark: { media: { prefersColorScheme: "dark" } } })
    expect(mediaOnly).toContain("@media (prefers-color-scheme: dark) {")
    expect(mediaOnly).not.toContain("&")
    expect(mediaOnly).toContain(`${ACME_PUBLIC} {`)
  })

  it("accepts dark selectors whose ampersand starts a compound with classes or attributes", () => {
    const sets = toCssVariables(editorial)
    for (const dark of ["&.dark", "&[data-color-scheme=\"dark\"]", ":where(.dark) &"]) {
      expect(() => toCssText(sets, { surface: ACME_PUBLIC, dark })).not.toThrow()
    }
    expect(toCssText(sets, { surface: ACME_PUBLIC, dark: "&.dark" })).toContain(`${ACME_PUBLIC}.dark {`)
  })

  it("accepts a prefix glued to & when the surface root does not start with a type", () => {
    const sets = toCssVariables(editorial)
    const surface = ".site"
    for (const [dark, expected] of [
      [".dark&", ".dark.site"],
      ["[data-theme=\"dark\"]&", "[data-theme=\"dark\"].site"],
      [":where(.dark)&", ":where(.dark).site"],
      [":not(.light)&", ":not(.light).site"],
      ["main&", "main.site"],
    ] as const) {
      const css = toCssText(sets, { surface, dark })
      expect(css).toContain(`${expected} {`)
    }
  })

  it("still refuses a prefix glued to & or a type after & when the surface root starts with a type", () => {
    const sets = toCssVariables(editorial)
    for (const surface of ["main.surface", "main > .site"]) {
      for (const dark of [".dark&", "[data-theme=\"dark\"]&", ":where(.dark)&", ":not(.light)&", "main&", "&section"]) {
        expect(() => toCssText(sets, { surface, dark }), `${surface} / ${dark}`).toThrow(TypeError)
      }
      expect(() => toCssText(sets, { surface, dark: ":where(.dark) &" })).not.toThrow()
      expect(() => toCssText(sets, { surface, dark: "&[data-color-scheme=\"dark\"]" })).not.toThrow()
    }
    for (const dark of ["&section", "[data-x]main", "main[data-x]section"]) {
      expect(() => toCssText(sets, { surface: ".site", dark }), dark).toThrow(TypeError)
    }
  })

  it("composes explicit reduced motion selectors in the surface scope and keeps the media floor", () => {
    const sets = toCssVariables(editorial)
    const scope = {
      surface: ACME_PUBLIC,
      dark: ":where(.dark) &",
      reducedMotion: { media: true as const, selector: '[data-morpheus-motion="reduced"]' },
    }
    const css = toCssText(sets, scope)
    const composed = `:is(${ACME_PUBLIC}[data-morpheus-motion="reduced"], [data-morpheus-motion="reduced"] ${ACME_PUBLIC})`
    expect(css).toContain(`${composed} {`)
    expect(css).not.toMatch(/^\[data-morpheus-motion="reduced"\] \{/m)
    expect(css.split("@media (prefers-reduced-motion: reduce)").length - 1).toBe(1)
    const media = toCssText(sets, {
      surface: ACME_PUBLIC,
      dark: ":where(.dark) &",
      reducedMotion: { media: { prefersReducedMotion: "reduce" }, selector: ".motion-reduced" },
    })
    expect(media).toContain(`:is(${ACME_PUBLIC}.motion-reduced, .motion-reduced ${ACME_PUBLIC}) {`)
    expect(media).toContain("@media (prefers-reduced-motion: reduce) {")
  })

  it("keeps two organizations and two surfaces from leaking into one another", () => {
    const scopes = [
      [ACME_PUBLIC, { organization: "acme", surface: "public" as const }],
      [ACME_ADMIN, { organization: "acme", surface: "admin" as const }],
      [GLOBEX_PUBLIC, { organization: "globex", surface: "public" as const }],
      [GLOBEX_ADMIN, { organization: "globex", surface: "admin" as const }],
    ] as const
    for (const [surface, context] of scopes) {
      const resolved = resolution("editorial", context)
      const css = toCssText(toCssVariables(resolved), {
        surface,
        dark: ":where(.dark) &",
        reducedMotion: { selector: '[data-morpheus-motion="reduced"]' },
      })
      expect(css).toContain(`${surface} {`)
      expect(css).not.toContain(":root")
      for (const [other] of scopes) if (other !== surface) expect(css).not.toContain(other)
      for (const hex of [resolved.tokens.color.light.brand.$value.hex, resolved.tokens.color.dark.brand.$value.hex]) {
        expect(css).toContain(hex)
      }
    }
  })

  it.each([
    "[data-morpheus-org=\"acme\"][data-morpheus-surface=\"public\"]",
    "main > section[data-morpheus-surface=\"public\"]",
    ":where(.site) .surface[data-surface=\"page\"]",
    "section:is(.a, .b) > .c",
    "section:where(.a, .b)",
    "section:where(.a .b)",
    "section:is(.a > .b)",
    "div:not(.x)",
    ".x[data-morpheus-org=\"acme\"]",
    "[role=\"region\"][aria-label=\"Main content\"]",
    ".layer #main",
  ])("accepts selector %s", selector => {
    expect(() => toCssText(toCssVariables(editorial), { surface: selector, dark: ":where(.dark) &" })).not.toThrow()
  })

  it.each([
    "",
    "main, section",
    "html",
    "body",
    "BODY",
    "STYLE",
    "div HTML",
    ":where(HTML)",
    ":is(Body)",
    ":not(STYLE)",
    "DIV",
    "main + section",
    "main ~ section",
    "*",
    "div::before",
    "div:has(.x)",
    "div:hover",
    "/* comment */ div",
    "url(x)",
    "</style>",
    "<script",
    "div { color: red }",
    "div }",
    "div; color: red",
    "@media (min-width: 1px) { div }",
    "div\\",
    "div`",
    "div'",
    "div\"x\"",
    "[class=\"x\"]",
    "[data-x='y']",
    "[data-x=\"a/b\"]",
    "[data-x=\"a\\\"b\"]",
    "[data-x=\"a;b\"]",
    "&",
    "[data-]",
    "section >",
    "> section",
    "section:not(.a, .b)",
    "section:not(.a .b)",
    "[data-x]main",
    "main[data-x]section",
    "div&",
  ])("refuses surface selector %j", selector => {
    expect(() => toCssText(toCssVariables(editorial), { surface: selector, dark: ":where(.dark) &" })).toThrow(TypeError)
  })

  it.each([
    [{}],
    [{ selector: '[data-morpheus-theme="dark"]' }],
    [{ selector: "& &" }],
    [{ media: false }],
    [{ media: "dark" }],
    [{ media: { prefersColorScheme: "light" } }],
    [{ media: { prefersColorScheme: "dark", extra: true } }],
    [{ selector: ":where(.dark) &", unknown: true }],
  ])("refuses dark scope %j", dark => {
    expect(() => toCssText(toCssVariables(editorial), { surface: ACME_PUBLIC, dark: dark as never })).toThrow(TypeError)
  })

  it.each([
    "",
    ":where(.dark)",
    "& &",
    "main, section",
    "html",
    "BODY",
    ":where(HTML)",
    ":is(Body)",
    ":not(STYLE)",
    "main + section",
    "main ~ section",
    "*",
    "div::before",
    "div:has(.x)",
    "/* comment */ div",
    "url(x)",
    "</style>",
    "<script",
    "div { }",
    "div;",
    "@media",
    "div\\",
    "[class=\"x\"]",
    "[data-x='y']",
    "&[title=\"y\"]",
    "&section",
  ])("refuses dark selector %j", dark => {
    expect(() => toCssText(toCssVariables(editorial), { surface: ACME_PUBLIC, dark })).toThrow(TypeError)
  })

  it.each([
    [{ media: false }],
    [{ media: "reduce" }],
    [{ media: { prefersReducedMotion: "no-preference" } }],
    [{ selector: "" }],
    [{ selector: "main" }],
    [{ selector: ".a .b" }],
    [{ selector: ".a > .b" }],
    [{ selector: "&" }],
    [{ selector: "*" }],
    [{ selector: ".a + .b" }],
    [{ selector: ".a ~ .b" }],
    [{ selector: "#id" }],
    [{ selector: ":has(.a)" }],
    [{ selector: ":hover" }],
    [{ selector: "div[data-morpheus-motion=\"reduced\"]" }],
    [{ selector: "[data-morpheus-motion=\"reduced\"] { }" }],
    [{ selector: "@media screen" }],
    [{ selector: "[data-morpheus-motion=\"reduced\"]\\" }],
    [{ selector: "<x" }],
    [{ selector: ":where(.a, .b)" }],
    [{ selector: ":where(.a .b)" }],
    [{ selector: ":where(.a > .b)" }],
    [{ selector: ":is(.a, .b)" }],
    [{ selector: ":is(.a .b)" }],
    [{ selector: ":is(.a + .b)" }],
    [{ selector: ":not(.a, .b)" }],
    [{ selector: ":not(.a .b)" }],
    [{ selector: ":not(.a > .b)" }],
    [{ selector: ":where(.a, .b)", media: true }],
    [{ selector: ".a", extra: true }],
  ])("refuses reduced motion scope %j", reducedMotion => {
    expect(() => toCssText(toCssVariables(editorial), {
      surface: ACME_PUBLIC,
      dark: ":where(.dark) &",
      reducedMotion: reducedMotion as never,
    })).toThrow(TypeError)
  })

  it.each([
    { selector: ".reduced" },
    { selector: "[data-morpheus-motion=\"reduced\"]" },
    { selector: ":where(.reduced)" },
    { media: true, selector: ".reduced" },
    { media: { prefersReducedMotion: "reduce" }, selector: ".reduced" },
    {},
  ])("accepts reduced motion scope %j", reducedMotion => {
    expect(() => toCssText(toCssVariables(editorial), {
      surface: ACME_PUBLIC,
      dark: ":where(.dark) &",
      reducedMotion: reducedMotion as never,
    })).not.toThrow()
  })
})

describe("surfaceAttributes (C2)", () => {
  it("emits pattern and choice controls only, in kebab case, never identity", () => {
    const product = resolution("product")
    const attrs = surfaceAttributes(product)
    expect(Object.isFrozen(attrs)).toBe(true)
    expect(attrs).toEqual({
      "data-morpheus-pattern": "product",
      "data-morpheus-control-density": "compact",
      "data-morpheus-control-preview-effects": "off",
    })
    expect(Object.keys(attrs).every(name => name.startsWith("data-morpheus-"))).toBe(true)
    expect(JSON.stringify(attrs)).not.toContain("acme")
    expect(JSON.stringify(attrs)).not.toContain("public")
    expect(attrs).not.toHaveProperty("data-morpheus-control-reading-width")
    expect(surfaceAttributes(editorial)).toEqual({
      "data-morpheus-pattern": "editorial",
      "data-morpheus-control-motion": "none",
    })
  })

  it("round-trips Editorial to Product and back without drift", () => {
    const states = [surfaceAttributes(editorial), surfaceAttributes(resolution("product")), surfaceAttributes(editorial)]
    expect(states[2]).toEqual(states[0])
    expect(states[1]).not.toEqual(states[0])
    expect(states[1]).not.toHaveProperty("data-morpheus-control-motion")
    expect(states[0]).not.toHaveProperty("data-morpheus-control-density")
  })

  it("keeps a choice control named pattern separate from data-morpheus-pattern", () => {
    const manifest: DesignManifest = deepFreeze({
      patterns: referenceManifest.patterns.map(pattern => pattern.id !== "editorial" ? pattern : {
        ...pattern,
        controls: { ...pattern.controls, pattern: { kind: "choice" as const, values: ["a", "b"], default: "a" } },
      }),
    })
    const resolved = ok(resolveDesign(input(profiles, { manifest })))
    expect(surfaceAttributes(resolved)).toMatchObject({
      "data-morpheus-pattern": "editorial",
      "data-morpheus-control-pattern": "a",
    })
  })

  it("keeps a manifest with colliding choice kebab names valid in the core and refuses it in the adapter", () => {
    const manifest: DesignManifest = deepFreeze({
      patterns: referenceManifest.patterns.map(pattern => pattern.id !== "editorial" ? pattern : {
        ...pattern,
        controls: {
          ...pattern.controls,
          fooBar: { kind: "choice" as const, values: ["a", "b"], default: "a" },
          foo_bar: { kind: "choice" as const, values: ["a", "b"], default: "a" },
        },
      }),
    })
    const resolved = ok(resolveDesign(input(profiles, { manifest })))
    expect(resolved.controls).toHaveProperty("fooBar")
    expect(resolved.controls).toHaveProperty("foo_bar")
    expect(() => surfaceAttributes(resolved)).toThrow(TypeError)
    let failure: unknown
    try { surfaceAttributes(resolved) } catch (error) { failure = error }
    expect(failure).toBeInstanceOf(TypeError)
    expect((failure as Error).message.length).toBeGreaterThan(0)
  })

  it.each(["foo_", "x-", "foo__bar", "fooBar-"])(
    "refuses choice control ID %s that cannot form a distinct kebab attribute",
    id => {
      const manifest: DesignManifest = deepFreeze({
        patterns: referenceManifest.patterns.map(pattern => pattern.id !== "editorial" ? pattern : {
          ...pattern,
          controls: {
            ...pattern.controls,
            [id]: { kind: "choice" as const, values: ["a", "b"], default: "a" },
          },
        }),
      })
      const resolved = ok(resolveDesign(input(profiles, { manifest })))
      expect(() => surfaceAttributes(resolved)).toThrow(TypeError)
    },
  )

  it("keeps rejecting range control IDs that do not form a valid CSS property in the core", () => {
    for (const id of ["foo_", "x-", "foo__bar"]) {
      const manifest: DesignManifest = deepFreeze({
        patterns: referenceManifest.patterns.map(pattern => pattern.id !== "editorial" ? pattern : {
          ...pattern,
          controls: {
            ...pattern.controls,
            [id]: { kind: "range" as const, min: 0, max: 2, step: 1, unit: "px" as const, default: 1 },
          },
        }),
      })
      const result = resolveDesign(input(profiles, { manifest }))
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.errors).toContainEqual(expect.objectContaining({
        code: "manifest.invalid",
        reason: { issue: "css-name" },
      }))
    }
  })
})
