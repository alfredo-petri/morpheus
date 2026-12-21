// Consumer rehearsal (spec 002, C9): publish HEAD under a rehearsal tag in a temporary bare
// repository, install it by Git tag in a clean project outside the workspace, check types,
// run the documented example, inspect what was installed, then reinstall from the lockfile.
// Usage: node tools/release/rehearse.ts [--keep]
// Promotion: node tools/release/rehearse.ts --source=git+https://github.com/alfredo-petri/morphic.git
// installs the real tag v<version> from that URL instead of a temporary copy of HEAD.
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { dependencyCountFailures, ENTRY_POINTS, EXAMPLES, hasReleaseHeading, parseRehearsalArgs, readExample } from "./lib.ts"

const root = join(import.meta.dirname, "../..")
const { keep, source } = parseRehearsalArgs(process.argv.slice(2))
const pkg: { name: string; version: string; devDependencies: Record<string, string> } =
  JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const tag = `v${pkg.version}`

function run(cwd: string, command: string, args: string[]) {
  return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "true" } })
}
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Rehearsal failed: ${message}`)
}

if (!source) check(run(root, "git", ["status", "--porcelain"]) === "", "the working tree must be clean so HEAD is what gets installed")
// The PostgreSQL example needs a disposable database; locally: node tools/postgres/run.ts -- pnpm release:rehearse
const database = process.env.MORPHIC_TEST_DATABASE_URL
check(database, "MORPHIC_TEST_DATABASE_URL must point at a disposable PostgreSQL 18 database for the PostgreSQL example")
const work = mkdtempSync(join(tmpdir(), "morphic-rehearsal-"))
let commit = ""
const report: string[] = []

try {
  // Tag content: version, release note and compiled entry points belong to the tagged tree.
  const remote = join(work, "morphic.git")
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
  for (const file of ENTRY_POINTS) {
    check(tree.includes(file), `${file} is missing from ${tag}`)
  }
  const tagged = JSON.parse(run(remote, "git", ["show", `${tag}:package.json`]))
  check(tagged.version === pkg.version, `package.json in ${tag} has ${tagged.version}`)
  // A promoted tag carries the dated section of its own version; a rehearsal of HEAD may not be dated yet.
  check(hasReleaseHeading(run(remote, "git", ["show", `${tag}:CHANGELOG.md`]), pkg.version, { dated: source !== undefined }),
    `CHANGELOG.md in ${tag} has no ${source ? "dated " : ""}${pkg.version} note`)

  // Clean consumer outside the workspace: no links, none of the producer's dev dependencies.
  const consumer = join(work, "consumer")
  const store = `--store-dir=${join(work, "store")}`
  run(work, "mkdir", [consumer])
  writeFileSync(join(consumer, "package.json"), `${JSON.stringify({ name: "rehearsal-consumer", private: true, type: "module" }, null, 2)}\n`)
  writeFileSync(join(consumer, "tsconfig.json"), `${JSON.stringify({
    compilerOptions: { strict: true, target: "ES2024", module: "NodeNext", noEmit: true, skipLibCheck: false, types: ["node"] },
    include: ["*.ts"],
  }, null, 2)}\n`)
  // Every example comes from the tagged tree, so the rehearsal proves the tag, not the local checkout.
  const examples = tree.filter(file => /^examples\/[^/]+\.ts$/.test(file))
  check(JSON.stringify(examples.sort()) === JSON.stringify(Object.keys(EXAMPLES).sort()), `examples in ${tag} differ from the rehearsal markers`)
  for (const file of examples) writeFileSync(join(consumer, file.slice("examples/".length)), readExample(remote, tag, file))
  run(consumer, "pnpm", ["add", store, source ? `${source}#${tag}` : `git+file://${remote}#${tag}`])
  // The host's own driver for the PostgreSQL example; a dev dependency here so it is not counted as Morphic's cost.
  const exact = (name: string) => `${name}@${pkg.devDependencies[name]?.replace(/^\^/, "")}`
  run(consumer, "pnpm", ["add", store, "--save-dev", exact("typescript"), exact("@types/node"), exact("pg"), exact("@types/pg")])

  const installed = join(consumer, "node_modules", pkg.name)
  const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"))
  check(manifest.version === pkg.version, `installed version ${manifest.version}`)
  check(readFileSync(join(consumer, "pnpm-lock.yaml"), "utf8").includes(commit), "the lockfile does not pin the tagged commit")
  const files = readdirSync(installed, { recursive: true, encoding: "utf8" }).filter(file => !file.startsWith("node_modules"))
  check(!files.some(file => file.startsWith("src") || file.startsWith("test") || file.startsWith("tools")), "sources or tests were installed")
  report.push(`installed ${pkg.name}@${manifest.version}: ${files.filter(file => file.startsWith("dist/") && /\.(js|d\.ts)$/.test(file)).length} compiled files`)

  // Import graph of the installed artifacts: relative modules and zod only.
  const specifiers = files.filter(file => file.startsWith("dist/") && file.endsWith(".js")).flatMap(file =>
    [...readFileSync(join(installed, file), "utf8").matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map(match => match[1] ?? ""))
  const external = [...new Set(specifiers.filter(specifier => !specifier.startsWith(".")))]
  check(external.every(specifier => specifier === "zod"), `entry points import ${external.join(", ")}`)
  report.push(`import graph of the entry points: relative modules and ${external.join(", ")}`)

  // Installed dependency cost (D06), separate from the import graph.
  const tree2 = JSON.parse(run(consumer, "pnpm", ["list", "--prod", "--json", "--depth", "Infinity"]))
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
  report.push(`installed production dependencies: ${Object.keys(manifest.dependencies).join(", ")} directly, ${names.size} packages in total`)
  const counted = dependencyCountFailures(run(remote, "git", ["show", `${tag}:docs/core.md`]), names.size)
  check(counted.length === 0, counted.join("; "))

  const verify = (label: string) => {
    run(consumer, "pnpm", ["exec", "tsc", "-p", "."])
    for (const [file, marker] of Object.entries(EXAMPLES)) {
      const output = execFileSync(process.execPath, [file.slice("examples/".length)],
        { cwd: consumer, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DATABASE_URL: database } })
      check(output.includes(marker), `${label}: ${file} did not print ${marker}`)
    }
    report.push(`${label}: types checked, ${Object.keys(EXAMPLES).length} examples ran with their markers`)
  }
  verify("git tag install")
  rmSync(join(consumer, "node_modules"), { recursive: true, force: true })
  run(consumer, "pnpm", ["install", store, "--frozen-lockfile"])
  verify("frozen lockfile reinstall")
  console.log(report.map(line => `- ${line}`).join("\n"))
} catch (error) {
  const detail = error as { stderr?: string; stdout?: string; message: string }
  console.error(detail.message, detail.stdout ?? "", detail.stderr ?? "")
  process.exitCode = 1
} finally {
  if (keep) console.log(`kept ${work}`)
  else rmSync(work, { recursive: true, force: true })
}
