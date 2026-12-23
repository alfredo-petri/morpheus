// Consumer rehearsal (spec 002 C9, spec 005 C21): publish HEAD under a rehearsal tag in a
// temporary bare repository, install it by Git tag in clean projects outside the workspace,
// check types, run every documented example, inspect imports and the bundle budget, then
// reinstall from the lockfile. 0.7.0 rehearses a consumer without React (React is not installed)
// and consumers with React 18 and 19.
// Usage: node tools/release/rehearse.ts [--keep]
// Promotion: node tools/release/rehearse.ts --source=git+https://github.com/alfredo-petri/morpheus.git
// installs the real tag v<version> from that URL instead of a temporary copy of HEAD.
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { assertBundleBudget, formatReport, measurePackage } from "../bundle/measure.ts"
import { dependencyCountFailures, ENTRY_POINTS, EXAMPLES, hasReleaseHeading, parseRehearsalArgs, readExample } from "./lib.ts"

const root = join(import.meta.dirname, "../..")
const { keep, source } = parseRehearsalArgs(process.argv.slice(2))
const pkg: { name: string; version: string; devDependencies: Record<string, string> } =
  JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const tag = `v${pkg.version}`
const REACT_VERSIONS = { "18": "18.3.1", "19": "19.3.1" } as const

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
  const writeExamples = (dir: string) => {
    const examples = tree.filter(file => /^examples\/[^/]+\.ts$/.test(file))
    check(JSON.stringify(examples.sort()) === JSON.stringify(Object.keys(EXAMPLES).sort()), `examples in ${tag} differ from the rehearsal markers`)
    for (const file of examples) writeFileSync(join(dir, file.slice("examples/".length)), readExample(remote, tag, file))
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
      const entry = parts.length >= 2 ? parts[0]! : "internal"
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
      astro: /^\.\.\/css\//,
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
        }
      }
      if (entry === "tailwind") {
        for (const file of files) check(!file.specifiers.some(specifier => specifier === "zod"), `${file.path} imports zod`)
      }
    }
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
      check(!existsSync(join(dir, "node_modules/react-dom")), "0.7.0 ./react must not require react-dom")
    }
    run(dir, "pnpm", ["exec", "tsc", "-p", "."])
    if (runExamples) {
      for (const [file, marker] of Object.entries(EXAMPLES)) {
        const output = execFileSync(process.execPath, [file.slice("examples/".length)],
          { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DATABASE_URL: database } })
        check(output.includes(marker), `${label}: ${file} did not print ${marker}`)
      }
    }
    report.push(`${label}: types checked${runExamples ? `, ${Object.keys(EXAMPLES).length} examples ran with their markers` : ""}`)
  }

  // Consumer without React: React is never installed; ./react is only an optional peer.
  const baseDir = prepare("consumer")
  writeExamples(baseDir)
  addDev(baseDir, ["typescript", "@types/node", "pg", "@types/pg"])
  run(baseDir, "pnpm", ["add", store, source ? `${source}#${tag}` : `git+file://${remote}#${tag}`])
  const base: Consumer = { dir: baseDir, installed: join(baseDir, "node_modules", pkg.name), react: null }
  check(!existsSync(join(baseDir, "node_modules/react")), "the base consumer installed React")
  const files = readdirSync(base.installed, { recursive: true, encoding: "utf8" }).filter(file => !file.startsWith("node_modules"))
  check(!files.some(file => file.startsWith("src") || file.startsWith("test") || file.startsWith("tools")), "sources or tests were installed")
  report.push(`installed ${pkg.name}@${pkg.version}: ${files.filter(file => file.startsWith("dist/") && /\.(js|d\.ts)$/.test(file)).length} compiled files; assets: ${files.filter(file => file.endsWith("theme.css")).join(", ")}`)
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

  // React 18 and 19 consumers: ./react is installed with the host's react and type-checked.
  const reactConsumers: Consumer[] = []
  for (const [major, version] of Object.entries(REACT_VERSIONS)) {
    const dir = prepare(`consumer-react-${major}`)
    writeExamples(dir)
    addDev(dir, ["typescript", "@types/node", "pg", "@types/pg", "@types/react", "@types/react-dom"])
    run(dir, "pnpm", ["add", store, source ? `${source}#${tag}` : `git+file://${remote}#${tag}`, `react@${version}`])
    writeFileSync(join(dir, "react-check.ts"), `import { createElement } from "react"
import type { DesignResolution } from "@alfredo-petri/morpheus/core"
import { MorpheusSurface, useMorpheus, useSectionVariant } from "@alfredo-petri/morpheus/react"

export function check(resolution: DesignResolution) {
  const surface = createElement(MorpheusSurface, { resolution, theme: "dark", motion: "reduced", as: "section" }, "content")
  return { surface, useMorpheus, useSectionVariant }
}
`)
    const consumer: Consumer = { dir, installed: join(dir, "node_modules", pkg.name), react: version }
    reactConsumers.push(consumer)
    verifyConsumer(consumer, `React ${major}`, true)
  }

  // Reinstall every consumer from its frozen lockfile and rerun the checks.
  for (const [label, consumer] of [["without React", base], ...reactConsumers.map((item, index) => [`React ${Object.keys(REACT_VERSIONS)[index]}`, item] as const)] as const) {
    rmSync(join(consumer.dir, "node_modules"), { recursive: true, force: true })
    run(consumer.dir, "pnpm", ["install", store, "--frozen-lockfile"])
    verifyConsumer(consumer, `frozen lockfile reinstall ${label}`, true)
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
