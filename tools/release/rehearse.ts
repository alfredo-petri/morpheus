// Consumer rehearsal (spec 002 C9, spec 005 C21): publish HEAD under a rehearsal tag in a
// temporary bare repository, install it by Git tag in clean projects outside the workspace,
// check types, run every documented example, inspect imports and the bundle budget, then
// reinstall from the lockfile. 0.9.0 rehearses a consumer without React (React is not installed),
// consumers with React 18 and 19, and 0.9.0 MCP/skill consumers with the exact SDK 2.6.0 and 2.5.0.
// Usage: node tools/release/rehearse.ts [--keep]
// Promotion: node tools/release/rehearse.ts --source=git+https://github.com/alfredo-petri/morpheus.git
// installs the real tag v<version> from that URL instead of a temporary copy of HEAD.
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { assertBundleBudget, formatReport, measurePackage } from "../bundle/measure.ts"
import { dependencyCountFailures, ENTRY_POINTS, EXAMPLES, hasReleaseHeading, parseRehearsalArgs, REACT_EXAMPLES, readExample } from "./lib.ts"

const root = join(import.meta.dirname, "../..")
const { keep, source } = parseRehearsalArgs(process.argv.slice(2))
const pkg: { name: string; version: string; devDependencies: Record<string, string> } =
  JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const tag = `v${pkg.version}`
const REACT_VERSIONS = { "18": "18.3.1", "19": "19.3.1" } as const
const SDK_VERSIONS = (process.env.MORPHEUS_REHEARSAL_SDK_VERSIONS?.split(",").map(value => value.trim()).filter(Boolean) ?? ["2.6.0", "2.5.0"])

function run(cwd: string, command: string, args: string[]) {
  return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "true" } })
}
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Rehearsal failed: ${message}`)
}

if (!source) check(run(root, "git", ["status", "--porcelain"]) === "", "the working tree must be clean so HEAD is what gets installed")
const database = process.env.MORPHEUS_TEST_DATABASE_URL
check(database, "MORPHEUS_TEST_DATABASE_URL must point at a disposable PostgreSQL 18 database for the PostgreSQL example")
const work = mkdtempSync(join(tmpdir(), "morpheus-rehearsal-"))
let commit = ""
const report: string[] = []
const store = `--store-dir=${join(work, "store")}`

interface Consumer {
  readonly dir: string
  readonly installed: string
  readonly react: string | null
  readonly checks?: readonly string[]
}

try {
  const remote = join(work, "morpheus.git")
  if (source) {
    run(work, "git", ["clone", "--bare", "--quiet", "--depth", "1", "--branch", tag, source.replace(/^git\+/, ""), remote])
    commit = run(remote, "git", ["rev-parse", `${tag}^{commit}`]).trim()
    report.push(`commit ${commit}`, `tag ${tag} from ${source}`)
  } else {
    commit = run(root, "git", ["rev-parse", "HEAD"]).trim()
    run(work, "git", ["init", "--bare", "--quiet", remote])
    run(root, "git", ["push", "--quiet", remote, `HEAD:refs/heads/main`, `HEAD:refs/tags/${tag}`])
    report.push(`commit ${commit}`, `tag ${tag} (temporary repository only)`)
  }
  const tree = run(remote, "git", ["ls-tree", "-r", "--name-only", tag]).split("\n")
  for (const file of ENTRY_POINTS) check(tree.includes(file), `${file} is missing from ${tag}`)
  const tagged = JSON.parse(run(remote, "git", ["show", `${tag}:package.json`]))
  check(tagged.version === pkg.version, `package.json in ${tag} has ${tagged.version}`)
  check(hasReleaseHeading(run(remote, "git", ["show", `${tag}:CHANGELOG.md`]), pkg.version, { dated: source !== undefined }),
    `CHANGELOG.md in ${tag} has no ${source ? "dated " : ""}${pkg.version} note`)

  const prepare = (name: string): string => {
    const dir = join(work, name)
    run(work, "mkdir", [dir])
    writeFileSync(join(dir, "package.json"), `${JSON.stringify({ name, private: true, type: "module" }, null, 2)}\n`)
    writeFileSync(join(dir, "tsconfig.json"), `${JSON.stringify({
      compilerOptions: { strict: true, target: "ES2024", module: "NodeNext", moduleResolution: "NodeNext", noEmit: true, skipLibCheck: false, types: ["node"] },
      include: ["*.ts"],
    }, null, 2)}\n`)
    return dir
  }
  const writeExamples = (dir: string, includeReact: boolean) => {
    const examples = tree.filter(file => /^examples\/[^/]+\.ts$/.test(file))
    check(JSON.stringify(examples.sort()) === JSON.stringify(Object.keys({ ...EXAMPLES, ...REACT_EXAMPLES }).sort()), `examples in ${tag} differ from the rehearsal markers`)
    for (const file of examples) {
      if (!includeReact && Object.hasOwn(REACT_EXAMPLES, file)) continue
      writeFileSync(join(dir, file.slice("examples/".length)), readExample(remote, tag, file))
    }
  }
  const writeMcpCheck = (dir: string) => {
    writeFileSync(join(dir, "mcp-check.ts"), `import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { referenceManifest, type DesignConfig, type HostCapabilities } from "@alfredo-petri/morpheus/core"
import { createDesignPublication, createInMemoryDesignRepository } from "@alfredo-petri/morpheus/publication"
import { createEditorSession } from "@alfredo-petri/morpheus/editor"
import { designSkill, designToolDefinitions, DESIGN_TOOL_NAMES, DesignToolRegistrationError, registerDesignTools, type DesignMcpServer, type ToolResult } from "@alfredo-petri/morpheus/mcp"

const context = { organization: "rehearsal", surface: "public" } as const
const capabilities: HostCapabilities = {
  sections: [{ id: "intro", type: "hero" }, { id: "notes", type: "articles" }, { id: "work", type: "projects" }],
  renderers: { hero: ["typographic", "showcase"], articles: ["list", "cards"], projects: ["list", "grid", "bento"] },
  fonts: { editorial: { heading: ["Fraunces", "serif"], body: ["Inter", "sans-serif"] } },
}
const config: DesignConfig = {
  schemaVersion: 1, context,
  identity: { brand: { l: 0.55, c: 0.15, h: 220 }, contrast: "standard", fonts: "editorial", space: 4, radius: 6, motion: 200 },
  activePattern: "editorial", patterns: { editorial: "1.0.0", product: "1.0.0" },
  preferences: { editorial: { controls: { readingWidth: 72 } } },
}
const policy = { authorize: async () => ({ allowed: true }) }
const clock = { now: () => new Date("2026-12-23T12:00:00.000Z") }
const publication = createDesignPublication({ repository: createInMemoryDesignRepository(), policy, clock, events: { deliver: async () => {} }, manifest: referenceManifest })
const session = await createEditorSession({ publication, policy, clock, context, actor: "editor", sessionId: "tab-1", capabilities, manifest: referenceManifest, initialConfig: config })
const handlers = new Map<string, (args: unknown, extra: { authInfo?: unknown; sessionId?: string }) => Promise<ToolResult>>()
const server: DesignMcpServer = { registerTool(name, _config, handler) { handlers.set(name, handler); return undefined } }
let registered: string | undefined
const summary = await registerDesignTools(server, {
  session: async () => ({ status: "valid", session }),
  skills: { registerSkill: async skill => { registered = skill.name; assert.equal(skill.content, designSkill.content) } },
})
assert.equal(summary.tools.length, DESIGN_TOOL_NAMES.length)
assert.equal(designToolDefinitions().length, 18)
assert.equal(summary.skill?.registered, true)
assert.equal(registered, "morpheus-design")
const skillAsset = readFileSync(new URL("./node_modules/@alfredo-petri/morpheus/dist/skills/morpheus-design/SKILL.md", import.meta.url), "utf8")
assert.equal(skillAsset, designSkill.content)
const state = await handlers.get("design_state")!({}, {})
assert.ok(!state.isError && state.structuredContent)
let rejected: unknown
try {
  await registerDesignTools({ registerTool() { return undefined } }, { session: async () => ({ status: "denied" }), hideDisabled: true })
} catch (error) { rejected = error }
assert.ok(rejected instanceof DesignToolRegistrationError)
assert.equal((rejected as DesignToolRegistrationError).code, "editor.config-invalid")
`)
  }
  const writeSdkCheck = (dir: string) => {
    writeFileSync(join(dir, "mcp-sdk-check.ts"), `import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync as write } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { McpServer, InMemoryTransport, fromJsonSchema } from "@modelcontextprotocol/server"
import { memorySkillFiles, SkillsExtension } from "@modelcontextprotocol/server/ext/skills"
import { Client } from "@modelcontextprotocol/client"
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills"
import { referenceManifest, type DesignConfig, type HostCapabilities } from "@alfredo-petri/morpheus/core"
import { createDesignPublication, createInMemoryDesignRepository } from "@alfredo-petri/morpheus/publication"
import { createEditorSession, editorMessages } from "@alfredo-petri/morpheus/editor"
import { designSkill, DESIGN_TOOL_NAMES, registerDesignTools, type DesignMcpServer } from "@alfredo-petri/morpheus/mcp"

const sdkVersion = JSON.parse(readFileSync(new URL("./node_modules/@modelcontextprotocol/server/package.json", import.meta.url), "utf8")).version as string
const context = { organization: "rehearsal", surface: "public" } as const
const capabilities: HostCapabilities = {
  sections: [{ id: "intro", type: "hero" }, { id: "notes", type: "articles" }, { id: "work", type: "projects" }],
  renderers: { hero: ["typographic", "showcase"], articles: ["list", "cards"], projects: ["list", "grid", "bento"] },
  fonts: { editorial: { heading: ["Fraunces", "serif"], body: ["Inter", "sans-serif"] } },
}
const config: DesignConfig = {
  schemaVersion: 1, context,
  identity: { brand: { l: 0.55, c: 0.15, h: 220 }, contrast: "standard", fonts: "editorial", space: 4, radius: 6, motion: 200 },
  activePattern: "editorial", patterns: { editorial: "1.0.0", product: "1.0.0" },
  preferences: { editorial: { controls: { readingWidth: 72 } } },
}
let policyCalls = 0
const policy = { authorize: async () => { policyCalls++; return { allowed: true } } }
const clock = { now: () => new Date("2026-12-23T12:00:00.000Z") }
const publication = createDesignPublication({ repository: createInMemoryDesignRepository(), policy, clock, events: { deliver: async () => {} }, manifest: referenceManifest })
const session = await createEditorSession({
  publication, policy, clock, context, actor: "editor", sessionId: "tab-1", capabilities, manifest: referenceManifest, initialConfig: config,
  tools: { enabled: DESIGN_TOOL_NAMES.filter(name => name !== "design_state"), sensitive: { publish: true, presetReplace: true, restoreReplace: true, migrationLosses: true } },
})
const saved = await session.execute("design.save", {})
assert.equal(saved.ok, true)
const files: Record<string, string> = {}
const catalog = await SkillsExtension.load(memorySkillFiles(files), { strict: true })
const Ctor = McpServer as unknown as new (info: { name: string; version: string }, options?: { extensions?: unknown[] }) => McpServer
const mcp = sdkVersion.startsWith("2.6.")
  ? new Ctor({ name: "rehearsal-sdk", version: "1.0.0" }, { extensions: [catalog] })
  : (() => {
    const instance = new Ctor({ name: "rehearsal-sdk", version: "1.0.0" })
    ;(catalog as unknown as { attach(server: McpServer): void }).attach(instance)
    return instance
  })()
const sdkServer = mcp as unknown as {
  registerTool(name: string, config: { title?: string; description: string; inputSchema: unknown; annotations?: unknown }, handler: (args: unknown, ctx: unknown) => Promise<unknown>): unknown
  server: { use(method: string, middleware: (request: unknown, ctx: unknown, next: (request: unknown, ctx: unknown) => Promise<unknown>) => Promise<unknown>): unknown }
}
const adapter: DesignMcpServer = {
  registerTool(name, config, handler) {
    sdkServer.registerTool(name, {
      ...(config.title === undefined ? {} : { title: config.title }),
      description: config.description,
      inputSchema: fromJsonSchema(config.inputSchema as never),
      ...(config.annotations === undefined ? {} : { annotations: config.annotations }),
    }, async (args, ctx) => {
      const extra = ctx as { sessionId?: string; http?: { authInfo?: unknown } }
      return await handler(args, {
        ...(extra.sessionId === undefined ? {} : { sessionId: extra.sessionId }),
        ...(extra.http?.authInfo === undefined ? {} : { authInfo: extra.http.authInfo }),
      }) as never
    })
  },
  registerToolDiscoveryFilter(filter) {
    sdkServer.server.use("tools/list", async (request, ctx, next) => {
      const result = await next(request, ctx) as { tools?: { name: string }[] }
      if (!result?.tools) return result
      const extra = ctx as { sessionId?: string; http?: { authInfo?: unknown } }
      const visible = await filter({
        ...(extra.sessionId === undefined ? {} : { sessionId: extra.sessionId }),
        ...(extra.http?.authInfo === undefined ? {} : { authInfo: extra.http.authInfo }),
      }, result.tools.map(tool => tool.name))
      const keep = new Set(visible)
      return { ...result, tools: result.tools.filter(tool => keep.has(tool.name)) }
    })
  },
}
let reloadChanges: unknown
let rejectLookup: string | null = null
const summary = await registerDesignTools(adapter, {
  session: async () => {
    if (rejectLookup !== null) throw new Error(rejectLookup)
    return { status: "valid", session }
  },
  hideDisabled: true,
  skills: {
    registerSkill: async skill => {
      files[skill.name + "/SKILL.md"] = skill.content
      reloadChanges = await catalog.reload()
      return reloadChanges
    },
  },
})
assert.equal(summary.skill?.registered, true)
assert.equal(summary.discoveryFilter, "middleware")
assert.equal((reloadChanges as { listChanged?: boolean }).listChanged, true)
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
await mcp.connect(serverTransport)
const client = new Client({ name: "rehearsal-client", version: "1.0.0" })
const skills = new SkillsClient(client)
await client.connect(clientTransport as never)
try {
  const tools = await client.listTools()
  const names = tools.tools.map(tool => tool.name)
  assert.ok(names.includes("design_options"))
  assert.ok(names.includes("design_publish"))
  assert.ok(!names.includes("design_state"))
  const state = await client.callTool({ name: "design_state", arguments: {} })
  assert.equal(state.isError, true)
  const invalid = await client.callTool({ name: "design_options", arguments: { bogus: true } })
  assert.equal(invalid.isError, true)
  assert.ok(String((invalid.content as { text?: string }[])[0]?.text ?? "").includes("Input validation error"))
  const challenge = await client.callTool({ name: "design_publish", arguments: {} })
  assert.equal(challenge.isError, true)
  const structured = challenge.structuredContent as { error: { code: string; confirmation?: string } }
  assert.equal(structured.error.code, "editor.confirmation-required")
  const published = await client.callTool({ name: "design_publish", arguments: { confirmation: structured.error.confirmation } })
  assert.notEqual(published.isError, true)
  const sentinel = "rehearsal-lookup-sentinel-7d41"
  rejectLookup = sentinel
  policyCalls = 0
  const deniedCall = await client.callTool({ name: "design_options", arguments: {} })
  assert.equal(deniedCall.isError, true)
  const deniedText = (deniedCall.content as { text?: string }[])[0]?.text ?? ""
  assert.equal(deniedText, editorMessages.en["error.editor.infrastructure-failed"])
  assert.ok(!JSON.stringify(deniedCall).includes(sentinel))
  const deniedStructured = deniedCall.structuredContent as { ok: boolean; command: string; error: { code: string; reason: { source: string; phase: string } } }
  assert.equal(deniedStructured.ok, false)
  assert.equal(deniedStructured.command, "design.options")
  assert.equal(deniedStructured.error.code, "editor.infrastructure-failed")
  assert.equal(deniedStructured.error.reason.source, "policy")
  assert.equal(deniedStructured.error.reason.phase, "authorize")
  assert.equal(policyCalls, 0)
  const deniedList = await client.listTools()
  assert.ok(!deniedList.tools.some(tool => (DESIGN_TOOL_NAMES as readonly string[]).includes(tool.name)))
  assert.ok(!JSON.stringify(deniedList).includes(sentinel))
  assert.equal(policyCalls, 0)
  rejectLookup = null
  const listed = await skills.list()
  assert.equal(listed.skills.length, 1)
  const read = await skills.read(listed.skills[0])
  assert.equal(read.verified, true)
  assert.equal(read.text, designSkill.content)
} finally {
  await client.close()
  await mcp.close()
}
void mkdtempSync; void tmpdir; void join; void write
`)
  }
  const addDev = (dir: string, names: readonly string[]) => {
    const spec = (name: string) => `${name}@${pkg.devDependencies[name]}`
    run(dir, "pnpm", ["add", store, "--save-dev", ...names.map(spec)])
  }
  const checkInstalledImports = (installed: string) => {
    const distFiles = readdirSync(join(installed, "dist"), { recursive: true, encoding: "utf8" })
      .filter(file => file.endsWith(".js"))
    const filesByEntry = new Map<string, { path: string; specifiers: string[] }[]>()
    for (const file of distFiles) {
      const parts = file.replaceAll("\\", "/").split("/")
      const entry = parts[0] === "react" && parts[1] === "editor" ? "react/editor" : parts.length >= 2 ? parts[0]! : "internal"
      const text = readFileSync(join(installed, "dist", file), "utf8")
      const specifiers = [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map(match => match[1] ?? "")
      const list = filesByEntry.get(entry) ?? []
      list.push({ path: `dist/${file}`, specifiers })
      filesByEntry.set(entry, list)
    }
    const allowed: Readonly<Record<string, RegExp>> = {
      core: /^(\.\.?\/|zod$)/,
      css: /^(\.\.?\/|zod$)/,
      publication: /^(\.\.?\/|zod$)/,
      postgres: /^(\.\.?\/|zod$)/,
      internal: /^\.\.?\//,
      tailwind: /^\.\.?\//,
      react: /^(\.\.?\/|react$|react\/jsx-runtime$)/,
      "react/editor": /^(\.\.?\/|react$|react\/jsx-runtime$|react-dom$)/,
      astro: /^\.\.\/css\//,
      editor: /^(\.\.?\/|zod$)/,
      mcp: /^(\.\.?\/|zod$)/,
      preview: /^(\.\.?\/|zod$)/,
    }
    for (const [entry, files] of filesByEntry) {
      const pattern = allowed[entry]
      check(pattern, `unexpected dist entry ${entry}`)
      for (const file of files) {
        for (const specifier of file.specifiers) {
          check(pattern.test(specifier), `${file.path} imports ${specifier} outside its allowed entry list`)
          if (entry === "react") {
            check(specifier !== "zod" && !specifier.includes("/css/index") && !specifier.includes("react-dom"), `${file.path} imports ${specifier}`)
          }
          if (entry === "react/editor") {
            check(specifier !== "zod" && !specifier.includes("/css/index") && specifier !== "react-dom/client" && specifier !== "react-dom/server", `${file.path} imports ${specifier}`)
            check(!/preview\/server|react-dom\/client|react-dom\/server/.test(specifier), `${file.path} imports ${specifier}`)
          }
        }
      }
      if (entry === "tailwind") {
        for (const file of files) check(!file.specifiers.some(specifier => specifier === "zod"), `${file.path} imports zod`)
      }
    }
    const client = filesByEntry.get("preview")?.find(file => file.path.endsWith("/client.js"))
    check(client, "dist/preview/client.js was not installed")
    check(!client.specifiers.some(specifier => /server|publication/.test(specifier)), "the preview client reaches server code")
    const reactFiles = filesByEntry.get("react") ?? []
    check(reactFiles.length > 0, "dist/react was not installed")
    check(!reactFiles.some(file => file.specifiers.some(specifier => specifier === "zod")), "dist/react reaches zod")
  }
  const verifyConsumer = (consumer: Consumer, label: string, runExamples: boolean) => {
    const { dir, installed, react } = consumer
    const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"))
    check(manifest.version === pkg.version, `installed version ${manifest.version}`)
    check(readFileSync(join(dir, "pnpm-lock.yaml"), "utf8").includes(commit), "the lockfile does not pin the tagged commit")
    check(manifest.peerDependenciesMeta?.react?.optional === true, "react must be an optional peer")
    check(manifest.peerDependencies?.react === "^18.2.0 || ^19.0.0", "react peer range changed")
    check(manifest.peerDependencies?.["react-dom"] === "^18.2.0 || ^19.0.0", "react-dom peer range changed")
    if (react === null) {
      check(!existsSync(join(dir, "node_modules/react")), "React must not be installed in the consumer without React")
      check(!existsSync(join(dir, "node_modules/react-dom")), "React DOM must not be installed in the consumer without React")
    } else {
      const installedReact = JSON.parse(readFileSync(join(dir, "node_modules/react/package.json"), "utf8"))
      check(installedReact.version === react, `expected react ${react}, installed ${installedReact.version}`)
      const installedReactDom = JSON.parse(readFileSync(join(dir, "node_modules/react-dom/package.json"), "utf8"))
      check(installedReactDom.version === react, `expected react-dom ${react}, installed ${installedReactDom.version}`)
    }
    run(dir, "pnpm", ["exec", "tsc", "-p", "."])
    if (runExamples) {
      const examples = react === null ? EXAMPLES : { ...EXAMPLES, ...REACT_EXAMPLES }
      for (const [file, marker] of Object.entries(examples)) {
        const output = execFileSync(process.execPath, [file.slice("examples/".length)],
          { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DATABASE_URL: database } })
        check(output.includes(marker), `${label}: ${file} did not print ${marker}`)
      }
    }
    for (const checkFile of consumer.checks ?? []) {
      execFileSync(process.execPath, [checkFile], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DATABASE_URL: database } })
    }
    report.push(`${label}: types checked${runExamples ? `, ${Object.keys(consumer.react === null ? EXAMPLES : { ...EXAMPLES, ...REACT_EXAMPLES }).length} examples ran with their markers` : ""}${(consumer.checks ?? []).length > 0 ? `, ${(consumer.checks ?? []).length} extra check(s)` : ""}`)
  }

  // Consumer without React: React is never installed; ./react is only an optional peer.
  const baseDir = prepare("consumer")
  writeExamples(baseDir, false)
  writeMcpCheck(baseDir)
  writeFileSync(join(baseDir, "react-missing-check.ts"), `import assert from "node:assert/strict"
const runtime: string = "@alfredo-petri/morpheus/react"
let failure: unknown
try {
  await import(runtime)
} catch (error) {
  failure = error
}
assert.ok(failure instanceof Error)
assert.match(failure.message, /react/i)
assert.match(failure.message, /Cannot find package 'react'|Cannot find module 'react'/)
console.log("react runtime without React: clear module failure")
`)
  addDev(baseDir, ["typescript", "@types/node", "pg", "@types/pg"])
  run(baseDir, "pnpm", ["add", store, source ? `${source}#${tag}` : `git+file://${remote}#${tag}`])
  const base: Consumer = { dir: baseDir, installed: join(baseDir, "node_modules", pkg.name), react: null, checks: ["mcp-check.ts", "react-missing-check.ts"] }
  check(!existsSync(join(baseDir, "node_modules/react")), "the base consumer installed React")
  const files = readdirSync(base.installed, { recursive: true, encoding: "utf8" }).filter(file => !file.startsWith("node_modules"))
  check(!files.some(file => file.startsWith("src") || file.startsWith("test") || file.startsWith("tools")), "sources or tests were installed")
  check(files.includes("dist/skills/morpheus-design/SKILL.md"), "the installed package lacks dist/skills/morpheus-design/SKILL.md")
  check(files.includes("dist/tailwind/theme.css"), "the installed package lacks dist/tailwind/theme.css")
  check(readFileSync(join(base.installed, "dist/skills/morpheus-design/SKILL.md"), "utf8") === run(remote, "git", ["show", `${tag}:src/mcp/skills/morpheus-design/SKILL.md`]), "the distributed SKILL.md differs from its source")
  report.push(`installed ${pkg.name}@${pkg.version}: ${files.filter(file => file.startsWith("dist/") && /\.(js|d\.ts)$/.test(file)).length} compiled files; assets: ${files.filter(file => file.endsWith("theme.css") || file.endsWith("SKILL.md")).join(", ")}`)
  checkInstalledImports(base.installed)
  const budget = await measurePackage(base.installed)
  assertBundleBudget(budget)
  report.push(formatReport(budget))
  verifyConsumer(base, "without React", true)
  const tree2 = JSON.parse(run(baseDir, "pnpm", ["list", "--prod", "--json", "--depth", "Infinity"]))
  const names = new Set<string>()
  const walk = (deps: Record<string, { dependencies?: Record<string, unknown> }> = {}) => {
    for (const [name, dep] of Object.entries(deps)) {
      if (names.has(name)) continue
      names.add(name)
      walk(dep.dependencies as Record<string, { dependencies?: Record<string, unknown> }>)
    }
  }
  walk(tree2[0]?.dependencies)
  names.delete(pkg.name)
  const manifest = JSON.parse(readFileSync(join(base.installed, "package.json"), "utf8"))
  report.push(`installed production dependencies: ${Object.keys(manifest.dependencies).join(", ")} directly, ${names.size} packages in total`)
  const counted = dependencyCountFailures(run(remote, "git", ["show", `${tag}:docs/core.md`]), names.size)
  check(counted.length === 0, counted.join("; "))

  // 0.9.0 MCP and skill consumers: exact SDK 2.6.0 and 2.5.0 with ./mcp, designSkill and SkillsExtension.
  const sdkConsumers: { readonly dir: string; readonly installed: string; readonly version: string }[] = []
  for (const sdk of SDK_VERSIONS) {
    const dir = prepare(`consumer-sdk-${sdk.replaceAll(".", "-")}`)
    writeSdkCheck(dir)
    addDev(dir, ["typescript", "@types/node"])
    run(dir, "pnpm", ["add", store, "--save-dev", `@modelcontextprotocol/server@${sdk}`, `@modelcontextprotocol/client@${sdk}`])
    run(dir, "pnpm", ["add", store, source ? `${source}#${tag}` : `git+file://${remote}#${tag}`])
    const installed = join(dir, "node_modules", pkg.name)
    const installedSdk = JSON.parse(readFileSync(join(dir, "node_modules/@modelcontextprotocol/server/package.json"), "utf8")) as { version: string }
    check(installedSdk.version === sdk, `consumer SDK expected ${sdk}, installed ${installedSdk.version}`)
    check(JSON.parse(readFileSync(join(installed, "package.json"), "utf8")).version === pkg.version, `installed version for SDK ${sdk}`)
    run(dir, "pnpm", ["exec", "tsc", "-p", "."])
    execFileSync(process.execPath, ["mcp-sdk-check.ts"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "true" } })
    sdkConsumers.push({ dir, installed, version: sdk })
    report.push(`0.9.0 consumer with SDK ${sdk}: types checked, ./mcp, designSkill, SkillsExtension/SkillCatalog.reload and tool parity passed`)
  }

  // React 18 and 19 consumers: ./react is installed with the host's react and type-checked.
  const reactConsumers: Consumer[] = []
  for (const [major, version] of Object.entries(REACT_VERSIONS)) {
    const dir = prepare(`consumer-react-${major}`)
    writeExamples(dir, true)
    addDev(dir, ["typescript", "@types/node", "pg", "@types/pg", "@types/react", "@types/react-dom"])
    run(dir, "pnpm", ["add", store, source ? `${source}#${tag}` : `git+file://${remote}#${tag}`, `react@${version}`, `react-dom@${version}`])
    writeFileSync(join(dir, "react-check.ts"), `import { createElement } from "react"
import type { DesignResolution } from "@alfredo-petri/morpheus/core"
import { MorpheusSurface, useMorpheus, useSectionVariant } from "@alfredo-petri/morpheus/react"

export function check(resolution: DesignResolution) {
  const surface = createElement(MorpheusSurface, { resolution, theme: "dark", motion: "reduced", as: "section" }, "content")
  return { surface, useMorpheus, useSectionVariant }
}
`)
    writeFileSync(join(dir, "react-runtime-check.ts"), `import assert from "node:assert/strict"
const runtime = await import("@alfredo-petri/morpheus/react")
assert.equal(typeof runtime.MorpheusSurface, "function")
assert.equal(typeof runtime.useMorpheus, "function")
assert.equal(typeof runtime.useSectionVariant, "function")
console.log("react runtime imported at run time")
`)
    writeFileSync(join(dir, "editor-check.ts"), `import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { EditorPreviewBinding, EditorSlotProps, PreviewFrameOptions } from "@alfredo-petri/morpheus/react/editor"
import { DesignEditor, EditorButton, EditorDialog, EditorRadioGroup, EditorSelect, PreviewFrame, validateEditorPreviewBinding } from "@alfredo-petri/morpheus/react/editor"

const binding: EditorPreviewBinding = {
  editorOrigin: "https://editor.example.com:5173",
  previewOrigin: "https://preview.example.com:4443",
  previewPaths: ["/preview"],
  routeTargets: { "GET /preview": { kind: "draft" }, "POST /preview": { kind: "draft" } },
  csrf: { field: "csrf", token: "t".repeat(32) },
  initial: { path: "/preview", target: { kind: "draft" } },
}
const options: PreviewFrameOptions = { binding, title: "Preview", widths: [360, 768, 1280], initialWidth: 768 }
const slot: EditorSlotProps = { label: "Label", value: "a", options: [{ value: "a", label: "A" }], onValueChange: () => undefined, onAction: () => undefined }
const markup = renderToStaticMarkup(createElement(PreviewFrame, { options }))
export const check = { DesignEditor, EditorButton, EditorDialog, EditorRadioGroup, EditorSelect, validateEditorPreviewBinding, slot, markup }
`)
    writeFileSync(join(dir, "editor-runtime-check.ts"), `import assert from "node:assert/strict"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
const editor = await import("@alfredo-petri/morpheus/react/editor")
assert.equal(typeof editor.DesignEditor, "function")
assert.equal(typeof editor.PreviewFrame, "function")
assert.equal(typeof editor.validateEditorPreviewBinding, "function")
assert.equal(typeof editor.RangeControl, "function")
const binding = {
  editorOrigin: "https://editor.example.com:5173", previewOrigin: "https://preview.example.com:4443",
  previewPaths: ["/preview"], routeTargets: { "GET /preview": { kind: "draft" as const }, "POST /preview": { kind: "draft" as const } },
  csrf: { field: "csrf", token: "t".repeat(32) }, initial: { path: "/preview", target: { kind: "draft" as const } },
}
assert.equal(editor.validateEditorPreviewBinding(binding).ok, true)
const html = renderToStaticMarkup(createElement(editor.PreviewFrame, { options: { binding, title: "Preview", widths: [360], initialWidth: 360 } }))
assert.match(html, /sandbox="allow-scripts allow-forms allow-same-origin"/)
console.log("react editor runtime imported at run time")
`)
    const consumer: Consumer = { dir, installed: join(dir, "node_modules", pkg.name), react: version, checks: ["react-runtime-check.ts", "editor-runtime-check.ts"] }
    reactConsumers.push(consumer)
    verifyConsumer(consumer, `React ${major}`, true)
  }

  // Reinstall every consumer from its frozen lockfile and rerun the checks.
  for (const [label, consumer] of [["without React", base], ...reactConsumers.map((item, index) => [`React ${Object.keys(REACT_VERSIONS)[index]}`, item] as const)] as const) {
    rmSync(join(consumer.dir, "node_modules"), { recursive: true, force: true })
    run(consumer.dir, "pnpm", ["install", store, "--frozen-lockfile"])
    verifyConsumer(consumer, `frozen lockfile reinstall ${label}`, true)
  }
  for (const consumer of sdkConsumers) {
    rmSync(join(consumer.dir, "node_modules"), { recursive: true, force: true })
    run(consumer.dir, "pnpm", ["install", store, "--frozen-lockfile"])
    run(consumer.dir, "pnpm", ["exec", "tsc", "-p", "."])
    execFileSync(process.execPath, ["mcp-sdk-check.ts"], { cwd: consumer.dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "true" } })
    report.push(`frozen lockfile reinstall SDK ${consumer.version}: types and MCP/skill checks passed`)
  }
  console.log(report.map(line => `- ${line}`).join("\n"))
} catch (error) {
  const detail = error as { stderr?: string; stdout?: string; message: string }
  console.error(detail.message, detail.stdout ?? "", detail.stderr ?? "")
  process.exitCode = 1
} finally {
  if (keep) console.log(`kept ${work}`)
  else rmSync(work, { recursive: true, force: true })
}
