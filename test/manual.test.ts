import { readFileSync } from "node:fs"
import { marked, type Tokens } from "marked"
import { expect, it, vi } from "vitest"
import { ERROR_CODES, MIGRATION_ERROR_CODES, PRESET_ERROR_CODES, resolveDesign } from "../src/core/index.ts"
import { PUBLICATION_ACTIONS, PUBLICATION_ERROR_CODES } from "../src/publication/index.ts"
import { DESIGN_COMMANDS, EDITOR_ERROR_CODES, type EditorPreferenceKey } from "../src/editor/index.ts"
import { DESIGN_TOOL_NAMES } from "../src/mcp/index.ts"
import { toCssVariables } from "../src/css/index.ts"
import { PREVIEW_ACTIONS, PREVIEW_ERROR_CODES } from "../src/preview/index.ts"
import { input, profiles } from "./fixtures.ts"

const read = (path: string) => readFileSync(path, "utf8")
const pkg: { version: string } = JSON.parse(read("package.json"))

/** Tokens of one level-two section of a manual page. */
function section(path: string, heading: string) {
  const tokens = marked.lexer(read(path))
  const start = tokens.findIndex(token => token.type === "heading" && token.depth === 2 && token.text === heading)
  expect(start, `${path} ## ${heading}`).toBeGreaterThanOrEqual(0)
  const end = tokens.findIndex((token, index) => index > start && token.type === "heading" && token.depth <= 2)
  return tokens.slice(start + 1, end === -1 ? undefined : end)
}

const firstColumn = (tokens: ReturnType<typeof section>) => tokens
  .filter((token): token is Tokens.Table => token.type === "table")
  .flatMap(table => table.rows.map(row => row[0]?.text.replaceAll("`", "") ?? ""))

it("documents the runnable example verbatim and runs it", async () => {
  const code = section("docs/core.md", "Example").find((token): token is Tokens.Code => token.type === "code")
  expect(code?.lang).toBe("ts")
  expect(`${code?.text}\n`).toBe(read("examples/reversible.ts"))
  await expect(import("../examples/reversible.ts")).resolves.toBeDefined()
})

it("lists exactly the published error codes", () => {
  expect(firstColumn(section("docs/core.md", "Error codes")).sort()).toEqual([...ERROR_CODES].sort())
})

it("lists exactly the emitted CSS custom properties", () => {
  const result = resolveDesign(input(profiles))
  if (!result.ok) throw new Error("fixture must resolve")
  const names = Object.keys(toCssVariables(result.value).light.full)
    .map(name => name.replace(/^--morpheus-control-.+$/, "--morpheus-control-<id>"))
  expect(firstColumn(section("docs/core.md", "CSS scope")).sort()).toEqual(names.sort())
})

it("describes the packaged version in the release notes and migration guide", () => {
  expect(read("CHANGELOG.md")).toMatch(new RegExp(`^## ${pkg.version.replaceAll(".", "\\.")}\\b`, "m"))
  expect(section("docs/releases.md", pkg.version).length).toBeGreaterThan(0)
  expect(read("docs/INDEX.md")).toContain("(core.md)")
})

it("pins the install and clone commands of the README and core guide to the packaged version", () => {
  const tag = `v${pkg.version}`
  const install = `git+https://github.com/alfredo-petri/morpheus.git#${tag}`
  const commands = (text: string) => [...text.matchAll(/pnpm add '([^']+)'/g)].map(match => match[1])
  expect(read("README.md")).toContain(`**${tag}**`)
  expect(commands(read("README.md"))).toEqual([install])
  expect([...read("README.md").matchAll(/git clone --branch (\S+)/g)].map(match => match[1])).toEqual([tag])
  expect(commands(read("docs/core.md"))).toEqual([install])
})

it("documents that a malformed host input throws, as resolveDesign does (issue #2, item 11)", () => {
  // Only `config` is deserialized data; the input object itself comes from the host.
  expect(() => resolveDesign(null as never)).toThrow(TypeError)
  const inputs = section("docs/core.md", "Inputs").map(token => token.raw).join("")
  expect(inputs).toContain("throws a `TypeError`")
})

it("documents the publication example verbatim and runs it (C12)", async () => {
  const code = section("docs/publication.md", "Example").find((token): token is Tokens.Code => token.type === "code")
  expect(code?.lang).toBe("ts")
  expect(`${code?.text}\n`).toBe(read("examples/publication.ts"))
  await expect(import("../examples/publication.ts")).resolves.toBeDefined()
  expect(read("docs/INDEX.md")).toContain("(publication.md)")
})

it("lists exactly the publication, preset and migration codes and the policy actions (C12)", () => {
  expect(firstColumn(section("docs/publication.md", "Error codes")).sort()).toEqual([...PUBLICATION_ERROR_CODES].sort())
  expect(firstColumn(section("docs/publication.md", "Policy actions")).sort()).toEqual([...PUBLICATION_ACTIONS].sort())
  expect(firstColumn(section("docs/core.md", "Preset and migration error codes")).sort())
    .toEqual([...PRESET_ERROR_CODES, ...MIGRATION_ERROR_CODES].sort())
})

it("warns that relayEvents is for host infrastructure only (C12)", () => {
  const events = section("docs/publication.md", "Events").map(token => token.raw).join("")
  expect(events).toContain("`relayEvents` is for host infrastructure only")
})

it("documents the PostgreSQL example verbatim; the database project runs it (C16)", () => {
  const code = section("docs/postgres.md", "Example").find((token): token is Tokens.Code => token.type === "code")
  expect(code?.lang).toBe("ts")
  expect(`${code?.text}\n`).toBe(read("examples/postgres.ts"))
  expect(read("docs/INDEX.md")).toContain("(postgres.md)")
  expect(read("test/postgres/example.test.ts")).toContain("examples/postgres.ts")
})

it("documents the rendering example verbatim and runs it; lists the rendering guide in the index", async () => {
  const code = section("docs/rendering.md", "Example").find((token): token is Tokens.Code => token.type === "code")
  expect(code?.lang).toBe("ts")
  expect(`${code?.text}\n`).toBe(read("examples/rendering.ts"))
  await expect(import("../examples/rendering.ts")).resolves.toBeDefined()
  expect(read("docs/INDEX.md")).toContain("(rendering.md)")
  expect(read("docs/core.md")).toContain("fromSrgbHex")
})

it("documents empty-schema recovery including triggers, constraints, types and the identity sequence", () => {
  const releases = readFileSync("docs/releases.md", "utf8")
  const guide = releases.slice(releases.indexOf("## 0.6.0\n"), releases.indexOf("\n## 0.5.0"))
  expect(guide).toContain("pg_trigger")
  expect(guide).toContain("pg_constraint")
  expect(guide).toContain("pg_type")
  expect(guide).toContain("design_outbox_sequence_seq")
  expect(guide).not.toContain("DROP SCHEMA morpheus CASCADE")
})

it("documents the headless editor guide, tables and example verbatim and runs it (C20)", async () => {
  const code = section("docs/editor.md", "Example").find((token): token is Tokens.Code => token.type === "code")
  expect(code?.lang).toBe("ts")
  expect(`${code?.text}\n`).toBe(read("examples/editor.ts"))
  await expect(import("../examples/editor.ts")).resolves.toBeDefined()
  expect(read("docs/INDEX.md")).toContain("(editor.md)")
  expect(firstColumn(section("docs/editor.md", "Error codes")).sort()).toEqual([...EDITOR_ERROR_CODES].sort())
  expect(firstColumn(section("docs/editor.md", "Commands")).sort()).toEqual(DESIGN_COMMANDS.map(definition => definition.name).sort())
  const preferenceKeys: EditorPreferenceKey[] = [
    "locale", "theme", "motion", "editorDensity", "editorPanel", "previewWidths", "previewTheme",
    "previewMotion", "previewDefaultWidth", "previewCompare", "historyDepth", "undoAfterSave", "leaveWithUnsaved",
  ]
  expect(firstColumn(section("docs/editor.md", "Preferences")).filter(value => preferenceKeys.includes(value as EditorPreferenceKey)).sort()).toEqual(preferenceKeys.sort())
})

it("documents the design MCP guide, tool table, skill and example verbatim and runs it (C20)", async () => {
  const code = section("docs/design-mcp.md", "Example").find((token): token is Tokens.Code => token.type === "code")
  expect(code?.lang).toBe("ts")
  expect(`${code?.text}\n`).toBe(read("examples/design-mcp.ts"))
  await expect(import("../examples/design-mcp.ts")).resolves.toBeDefined()
  expect(read("docs/INDEX.md")).toContain("(design-mcp.md)")
  expect(firstColumn(section("docs/design-mcp.md", "Tool list")).sort()).toEqual([...DESIGN_TOOL_NAMES].sort())
  expect(read("docs/design-mcp.md")).toContain("dist/skills/morpheus-design/SKILL.md")
  expect(read("docs/design-mcp.md")).toContain("SkillCatalog.reload()")
})

it("documents the preview guide, tables and example verbatim and runs it (C20)", async () => {
  const code = section("docs/preview.md", "Example").find((token): token is Tokens.Code => token.type === "code")
  expect(code?.lang).toBe("ts")
  expect(`${code?.text}\n`).toBe(read("examples/preview.ts"))
  await expect(import("../examples/preview.ts")).resolves.toBeDefined()
  expect(read("docs/INDEX.md")).toContain("(preview.md)")
  expect(firstColumn(section("docs/preview.md", "Error codes")).sort()).toEqual([...PREVIEW_ERROR_CODES].sort())
  expect(firstColumn(section("docs/preview.md", "Policy actions")).sort()).toEqual([...PREVIEW_ACTIONS].sort())
})

it("documents the visual editor guide, lists every export, example and the browser proxy (C14, C17, C18, C20)", async () => {
  const code = section("docs/editor-ui.md", "Example").find((token): token is Tokens.Code => token.type === "code")
  expect(code?.lang).toBe("ts")
  expect(`${code?.text}\n`).toBe(read("examples/editor-ui.ts"))
  await expect(import("../examples/editor-ui.ts")).resolves.toBeDefined()
  expect(read("docs/INDEX.md")).toContain("(editor-ui.md)")
  expect(read("docs/editor.md")).toContain("(editor-ui.md)")
  expect(read("docs/preview.md")).toContain("(editor-ui.md)")
  const guide = read("docs/editor-ui.md")
  for (const exported of ["DesignEditor", "PreviewFrame", "validateEditorPreviewBinding", "EditorButton", "EditorDialog", "EditorRadioGroup", "EditorSelect"]) {
    expect(guide).toContain(exported)
  }
  expect(guide).toContain("onValueChange(value)")
  expect(guide).toContain("editor.session-expired")
  expect(guide).toContain("WCAG 2.2")
  expect(guide).toContain("color-scheme: light dark")
  const pkg: { exports: Record<string, unknown> } = JSON.parse(read("package.json"))
  expect(pkg.exports).toHaveProperty("./react/editor")
  expect(read("README.md")).toContain("./react/editor")
})

it("documents the 0.9.0 literal reference manifest and the preview snapshot failure detail", () => {
  const rendering = readFileSync("docs/rendering.md", "utf8")
  expect(rendering).toContain("referenceManifestLiteral")
  expect(rendering).toMatch(/referenceManifestLiteral[^\n]*defineVariantClasses|defineVariantClasses[^\n]*referenceManifestLiteral/)
  expect(rendering).toMatch(/referenceManifest` keeps its `DesignManifest` type|keeps its `DesignManifest` type/)
  expect(readFileSync("docs/core.md", "utf8")).toContain("referenceManifestLiteral")
  const preview = readFileSync("docs/preview.md", "utf8")
  expect(preview).toMatch(/snapshot-invalid`?[^\n]*\{ read, issue: `?"?unavailable`?"? \}|issue: "unavailable"/)
  const spec = readFileSync("specs/005-editor-adapters.md", "utf8")
  expect(spec).toContain("referenceManifestLiteral")
})

it("runs a preview recipe that keeps the context in the session, never the one of the route (round 1 item 2)", async () => {
  vi.resetModules()
  const log = vi.spyOn(console, "log").mockImplementation(() => {})
  try {
    await import("../examples/preview.ts")
    // The last request asks for the route of another organization with a valid cookie.
    expect(log.mock.calls.flat().join("\n")).toContain("other organization 403 preview.session-invalid with 0 reads")
  } finally {
    log.mockRestore()
  }
  for (const file of ["examples/preview.ts", "docs/preview.md", "fixtures/rendering/preview/host.ts"]) {
    expect(read(file), file).not.toMatch(/context: expectedContext|\.\.\.expectedContext/)
  }
  expect(read("docs/preview.md")).toMatch(/never return `expectedContext`/i)
})

it("documents the preview host obligations, the contract details and the 0.9.0 preview entries (C15, C20)", () => {
  const preview = readFileSync("docs/preview.md", "utf8")
  expect(preview).toMatch(/Administrative session ends|administrative session ends|when the administrative session ends/i)
  expect(preview).toMatch(/validate `Origin` and CSRF on every administrative endpoint/)
  expect(preview).toMatch(/HttpOnly/)
  expect(preview).toMatch(/no cookie per tab|shared by all tabs/i)
  expect(preview).toMatch(/strict-origin-when-cross-origin[^\n]*no-referrer/)
  expect(preview).toMatch(/color-scheme: light dark/)
  expect(preview).toMatch(/`preview\.bootstrap-invalid`[^\n]*client-only|client-only[^\n]*`preview\.bootstrap-invalid`/i)
  expect(preview).toMatch(/30000 ms/)
  expect(preview).toMatch(/draft\.not-found[^\n]*revision\.not-found|revision\.not-found[^\n]*draft\.not-found/)
  expect(preview).toMatch(/example of the service|exception to service parity/i)
  expect(preview).toMatch(/submit[^\n]*action[^\n]*method/)
  expect(preview).toMatch(/history/)
  expect(preview).toMatch(/size of the POST body|size limit/)
  expect(preview).toMatch(/morpheus:ready/)
  expect(preview).toMatch(/rangeControls/)
  expect(preview).toMatch(/static|without any framework|no framework/i)
  const pkg: { exports: Record<string, unknown> } = JSON.parse(read("package.json"))
  for (const entry of ["./preview", "./preview/server", "./preview/client"]) expect(pkg.exports).toHaveProperty(entry)
  expect(read("aicontext/arquitetura.md")).toContain("docs/preview.md")
})

it("documents the selector compound rules and why :where(.dark) & is recommended", () => {
  const rendering = readFileSync("docs/rendering.md", "utf8")
  expect(rendering).toMatch(/type selector is allowed only at the start of a compound/i)
  expect(rendering).toMatch(/prefix-`&` form[^\n]*throws when the surface starts with a type/i)
  expect(rendering).toContain("zeroes its specificity")
  expect(rendering).toContain("Use `:where(.dark) &`, not `:where(.dark &)`")
  const spec = readFileSync("specs/005-editor-adapters.md", "utf8")
  expect(spec).toContain("zera a especificidade")
  expect(spec).toMatch(/compound\s*=\s*type\s*\(\s*"&"/)
})

it("documents Server Components guidance and the React 18 SSR stylesheet recipe, and runs the React example", async () => {
  const rendering = readFileSync("docs/rendering.md", "utf8")
  const react = rendering.slice(rendering.indexOf("## React"), rendering.indexOf("## Astro"))
  expect(react).toContain("Server Components")
  expect(react).toContain('"use client"')
  expect(react).toContain("React 18")
  expect(react).toMatch(/<style[^>]*>\{css\}|surfaceStyleSheet|toCssText/)
  const tokens = marked.lexer(readFileSync("docs/rendering.md", "utf8"))
  const example = tokens.find((token): token is Tokens.Code => token.type === "code" && token.text.includes("react example:"))
  expect(example?.lang).toBe("ts")
  expect(`${example?.text}\n`).toBe(readFileSync("examples/react.ts", "utf8"))
  await expect(import("../examples/react.ts")).resolves.toBeDefined()
  expect(rendering).toContain("26.15.1")
})

it("documents the remaining rendering manual details and the 0.7.0 migration and rollback statement", () => {
  const rendering = readFileSync("docs/rendering.md", "utf8")
  const stylesheet = section("docs/rendering.md", "Host stylesheet `toCssText`").map(token => token.raw).join("")
  expect(stylesheet).toMatch(/reducedMotion[^\n]*comma|comma[^\n]*reducedMotion/i)
  const react = section("docs/rendering.md", "React").map(token => token.raw).join("")
  expect(react).toMatch(/without `matchMedia`|Without `matchMedia`/)
  expect(react).toMatch(/no (inline )?duration/i)
  const tailwind = section("docs/rendering.md", "Tailwind v4")
  const code = tailwind.filter((token): token is Tokens.Code => token.type === "code" && token.text.includes("motion-reduce:"))
  expect(code).toHaveLength(1)
  expect(code[0]!.text).toContain("data-[morpheus-motion=reduced]:duration-[0ms]")
  const tag = `v${pkg.version}`
  expect(rendering).toContain(`git+https://github.com/alfredo-petri/morpheus.git#${tag}`)
  const releases = readFileSync("docs/releases.md", "utf8")
  const v070 = releases.slice(releases.indexOf("## 0.7.0\n"), releases.indexOf("## 0.6.0\n"))
  expect(v070).toMatch(/No stored configuration[^.]*migration/i)
  expect(v070).toMatch(/roll(?:ing)? back/i)
})

it("separates the empty-schema recount from the DROP statements", () => {
  const releases = readFileSync("docs/releases.md", "utf8")
  const guide = releases.slice(releases.indexOf("## 0.6.0\n"), releases.indexOf("\n## 0.5.0"))
  const blocks = [...guide.matchAll(/```sql\n([\s\S]*?)```/g)].map(match => match[1]!)
  const recount = blocks.find(block => block.includes("new_revisions") && block.includes("new_outbox"))
  const drops = blocks.find(block => block.includes("DROP TABLE"))
  expect(recount).toBeDefined()
  expect(drops).toBeDefined()
  expect(recount).not.toContain("DROP TABLE")
  expect(recount).not.toContain("DROP FUNCTION")
  expect(drops).not.toContain("SELECT")
  expect(guide).toMatch(/separate (step|block|statement)/)
})

it("documents that save and publish return configuration errors before consulting the policy", () => {
  const commands = section("docs/editor.md", "Commands").map(token => token.raw).join("")
  expect(commands).toMatch(/`design\.save` and `design\.publish`[^\n]*`editor\.config-invalid`[^\n]*before consulting the policy/i)
})

it("states the exact SDK 2.5.0 rehearsal scope instead of claiming full catalogue parity", () => {
  const mcp = readFileSync("docs/design-mcp.md", "utf8")
  expect(mcp).toMatch(/full 18-command catalogue[^\n]*2\.6\.0/i)
  expect(mcp).toMatch(/2\.5\.0[^\n]*(registration|discovery|skills)/i)
  const spec = readFileSync("specs/005-editor-adapters.md", "utf8")
  expect(spec).toMatch(/2\.5\.0[^\n]*não a matriz completa|não a matriz completa[^\n]*2\.5\.0/i)
})

it("documents migrate disabled-variant ordering, confirmation reuse and approval, and ToolCatalog.has()", () => {
  const publication = readFileSync("docs/publication.md", "utf8")
  const limits = publication.slice(publication.indexOf("## Limits"))
  expect(limits).not.toContain("design operations over MCP are planned")
  expect(limits).toContain("v0.8.0")
  const editor = readFileSync("docs/editor.md", "utf8")
  const confirmation = editor.slice(editor.indexOf("## Confirmation and sensitive actions"), editor.indexOf("## Queue, dispose and leaving"))
  expect(confirmation).toMatch(/design\.migrate[^\n]*withLosses[^\n]*reads[^\n]*without writing, issuing a token or effect/i)
  expect(confirmation).toMatch(/show[^\n]*summary[^\n]*approval/i)
  expect(editor).toMatch(/\| `editor\.confirmation-reused` \|[^\n]*request a new challenge/i)
  const telemetry = editor.slice(editor.indexOf("## Telemetry and snapshots"))
  expect(telemetry).toMatch(/has\(name\)|toolCatalog\(\)\.has/i)
})

it("documents selector prefix& compatibility, dark specificity, SSR attributes and cleanup limits", () => {
  const rendering = readFileSync("docs/rendering.md", "utf8")
  expect(rendering).toMatch(/prefix-`?&`?[^\n]*keeps the 0\.8\.0 CSS/i)
  expect(rendering).toContain("Use `:where(.dark) &`, not `:where(.dark &)`")
  expect(rendering).toContain("dangerouslySetInnerHTML")
  expect(rendering).toContain("data-morpheus-org")
  expect(rendering).toContain("data-morpheus-surface")
  expect(rendering).toMatch(/theme="inherit"[^\n]*still follows an ancestor `\.dark`/)
  const reactSection = section("docs/rendering.md", "React").map(token => token.raw).join("")
  for (const term of ["mount", "StrictMode", "`as`", "passive effect"]) {
    expect(reactSection.toLowerCase(), term).toContain(term.toLowerCase())
  }
  const core = readFileSync("docs/core.md", "utf8")
  expect(core).toMatch(/only the five known roles.*background.*text.*brand.*onBrand.*focus/s)
  const spec = readFileSync("specs/005-editor-adapters.md", "utf8")
  expect(spec).not.toContain("opção travada na organização")
  expect(spec).toContain("literal entra na 0.9.0")
})

it("lists the organization-layer lock change and every intentional 0.8.0 difference without a blanket preservation promise", () => {
  const section = marked.lexer(read("docs/releases.md"))
  const start = section.findIndex(token => token.type === "heading" && token.depth === 2 && token.text === "0.8.1")
  const end = section.findIndex((token, index) => index > start && token.type === "heading" && token.depth <= 2)
  const release = section.slice(start + 1, end).map(token => token.raw).join("")
  expect(release).not.toMatch(/Existing public entry signatures and 0\.8\.0 behavior for valid inputs are preserved/i)
  const marker = release.indexOf("Intentional differences from 0.8.0")
  expect(marker).toBeGreaterThanOrEqual(0)
  const differences = release.slice(marker)
  expect(differences).toMatch(/organization layer[^\n]*ignore[^\n]*only the locked key/i)
  expect(differences).toMatch(/invalid selector|selector refus/i)
  expect(differences).toMatch(/partial variable maps/i)
  expect(differences).toMatch(/diffDesign[^\n]*undefined|undefined[^\n]*diffDesign/i)
  expect(differences).toMatch(/sameData/)
  expect(differences).toMatch(/React runtime/i)
  expect(differences).toMatch(/transient light/i)
  expect(differences).toMatch(/layout cleanup[^\n]*never clears|passive effect[^\n]*unmount/i)
  expect(differences).toMatch(/own propert/i)
  expect(differences).toMatch(/distinct hook errors/i)
})

it("documents the final hydrated layout behavior, no transient map, and the 1600 B React budget amendment", () => {
  const rendering = readFileSync("docs/rendering.md", "utf8")
  const react = section("docs/rendering.md", "React").map(token => token.raw).join("")
  expect(react).not.toMatch(/server hydration and the first render write no full duration/i)
  expect(react).not.toMatch(/applies variables and attributes after mount/i)
  expect(react).not.toMatch(/applies the inline map after mount/i)
  expect(react).toMatch(/resolved synchronously before the layout write|layout commit[^\n]*client mount and hydration[^\n]*before writing/i)
  expect(react).toMatch(/never writes a transient light map/i)
  expect(react).toMatch(/layout commit during hydration/i)
  expect(rendering).toContain("`./react` ≤ 1.7 kB")
  const spec = readFileSync("specs/005-editor-adapters.md", "utf8")
  const q23 = spec.slice(spec.indexOf("| Q23 |"), spec.indexOf("\n", spec.indexOf("| Q23 |")))
  expect(q23).toMatch(/Emenda 0\.8\.1/)
  expect(q23).toMatch(/1,6 kB|1600 B/)
  expect(q23).toMatch(/total[^\n]*6 kB inalterado|total[^\n]*6 kB.*mantido/i)
})

it("documents the Activity limit of the cleanup and the 1700 B React budget amendment", () => {
  const cleanup = readFileSync("docs/rendering.md", "utf8").split("\n").find(line => line.startsWith("- **Cleanup guarantee and limits:**"))
  expect(cleanup).toMatch(/`Activity`[^.;]*hidden[^.;]*(cleared|removed)/)
  const spec = readFileSync("specs/005-editor-adapters.md", "utf8")
  expect(spec.split("\n").find(line => line.startsWith("| Q23 "))).toMatch(/1700 B/)
})


it("documents the round 3 timeout contract and the formal preview scale and preset limitations", () => {
  const guide = readFileSync("docs/editor-ui.md", "utf8")
  expect(guide).toMatch(/visual scale/i)
  expect(guide).toMatch(/PreviewFrame[^\n]*does not scale or zoom|does not scale or zoom/i)
  expect(guide).toMatch(/does not read the captured preset registry/i)
  expect(guide).toMatch(/intentionally exposes no presets list/i)
  expect(guide).toMatch(/formal limitation|limitation in 0\.9\.0/i)
  const spec = readFileSync("specs/005-editor-adapters.md", "utf8")
  expect(spec).toMatch(/Emenda formal da rodada 3/i)
  expect(spec).toMatch(/escala visual[^\n]*(não entregue|limitação|adiada)/i)
  expect(spec).toMatch(/presets registrados[^\n]*(não|limitação)/i)
  const preview = readFileSync("docs/preview.md", "utf8")
  expect(preview).toMatch(/timed-out submission is abandoned/i)
  expect(preview).toMatch(/late answer[^\n]*ignored/i)
  expect(preview).toMatch(/restores the path of the previous document/i)
})


it("documents the delivered 0.9.0 editor and preview docs and the integrated spec base without stale leftovers (round 4 B audit)", () => {
  const rendering = readFileSync("docs/rendering.md", "utf8")
  expect(rendering).not.toContain("remain planned for v0.9.0")
  expect(rendering).toContain("available since v0.9.0")
  const publication = readFileSync("docs/publication.md", "utf8")
  expect(publication).not.toContain("isolated preview are planned for v0.9.0")
  expect(publication).toContain("ship in v0.9.0")
  const spec = readFileSync("specs/005-editor-adapters.md", "utf8")
  expect(spec).not.toContain("Base integrada: `main` em `49ac57a`")
  expect(spec).toContain("Base integrada: `main` em `86fbbb6`")
  expect(spec).not.toContain("A base é a `main` em `49ac57a`")
  expect(spec).not.toMatch(/prévia neste PR; UI do editor no seguinte/)
  expect((spec.match(/verifySession\(request: PreviewServerRequest & \{ readonly expectedContext: DesignContext \}\)/g) ?? []).length).toBe(1)
})


it("documents the visual editor, preview binding export and validators as delivered 0.9.0 state (round 4 item 13)", () => {
  const core = readFileSync("docs/core.md", "utf8")
  expect(core).not.toContain("Not available yet: the visual React editor")
  expect(core).not.toContain("The visual editor is planned for v0.9.0")
  expect(core).toContain("editor-ui.md")
  const design = readFileSync("docs/design.md", "utf8")
  expect(design).not.toContain("remain planned for v0.9.0")
  expect(design).not.toContain("visual editor, preview and React editor components are planned for v0.9.0")
  expect(design).toContain("editor-ui.md")
  const preview = readFileSync("docs/preview.md", "utf8")
  expect(preview).not.toContain("will be exported as `validateEditorPreviewBinding(binding)`")
  expect(preview).toMatch(/exported as `validateEditorPreviewBinding\(binding\)` from `\.\/react\/editor`/i)
})


it("documents no unavailable reference renderers, error-page preview focus and no fixed editor bundle number (round 5 items 7 and 8, round 6 item 5)", () => {
  const design = readFileSync("docs/design.md", "utf8")
  expect(design).not.toMatch(/reference renderers are available/)
  const preview = readFileSync("docs/preview.md", "utf8")
  expect(preview).toMatch(/bound error page[^\n]*focus|focus[^\n]*bound error page/i)
  const editorUi = readFileSync("docs/editor-ui.md", "utf8")
  expect(editorUi).not.toMatch(/\b\d{1,3}(?:,\d{3})+ B gzip/)
  expect(editorUi).not.toContain("29,988")
  expect(editorUi).not.toContain("29,726")
  expect(editorUi).not.toContain("29,739")
  expect(editorUi).toContain("administrative bundle is measured and has a proposed ceiling")
})

it("documents the React portal dialog slot focus-trap limitation (round 6 item 6)", () => {
  const editorUi = readFileSync("docs/editor-ui.md", "utf8")
  expect(editorUi).toMatch(/portal/i)
  expect(editorUi).toMatch(/focus trap|focus-trap|focus containment/i)
})
