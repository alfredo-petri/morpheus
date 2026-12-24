// React 18/19 matrix: run the public component suite against the built package entry points in
// clean consumers, each with its own real react/react-dom installation (never aliases).
import { execFileSync } from "node:child_process"
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { COMPAT_TAG_MESSAGE, hasCompatTag, writeCompatDist } from "../../test/compat-old.ts"

const root = fileURLToPath(new URL("../..", import.meta.url))
const requested = process.argv.slice(2).find(arg => arg === "18" || arg === "19")
const versions = requested ? [requested] : ["18", "19"]
const versionsByMajor: Readonly<Record<string, string>> = { "18": "18.3.1", "19": "19.3.1" }
const pkg: { version: string } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))

if (!existsSync(join(root, "dist/react/index.js"))) {
  throw new Error("Build dist/ first (pnpm build) before running the React matrix")
}
if (!hasCompatTag(root)) throw new Error(COMPAT_TAG_MESSAGE)

function run(cwd: string, command: string, args: string[], extraEnv: Record<string, string> = {}): string {
  return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "true", ...extraEnv } })
}

for (const major of versions) {
  const work = mkdtempSync(join(tmpdir(), `morpheus-react${major}-`))
  try {
    writeFileSync(join(work, "package.json"), `${JSON.stringify({ name: `react-matrix-${major}`, private: true, type: "module" }, null, 2)}\n`)
    writeFileSync(join(work, "tsconfig.json"), `${JSON.stringify({
      compilerOptions: { strict: true, target: "ES2024", module: "NodeNext", moduleResolution: "NodeNext", noEmit: true, allowImportingTsExtensions: true, skipLibCheck: false, types: ["node"], jsx: "react-jsx" },
      include: ["test/**/*.ts", "test/**/*.tsx"],
    }, null, 2)}\n`)
    mkdirSync(join(work, "test"))
    copyFileSync(join(root, "test/react.test.ts"), join(work, "test/react.test.ts"))
    copyFileSync(join(root, "test/react-ssr.test.ts"), join(work, "test/react-ssr.test.ts"))
    copyFileSync(join(root, "test/react-hydration.test.ts"), join(work, "test/react-hydration.test.ts"))
    copyFileSync(join(root, "test/compat-old.ts"), join(work, "test/compat-old.ts"))
    copyFileSync(join(root, "test/compat-react.test.ts"), join(work, "test/compat-react.test.ts"))
    copyFileSync(join(root, "test/fixtures.ts"), join(work, "test/fixtures.ts"))
    copyFileSync(join(root, "test/react-editor.test.tsx"), join(work, "test/react-editor.test.tsx"))
    copyFileSync(join(root, "test/react-editor-ssr.test.ts"), join(work, "test/react-editor-ssr.test.ts"))
    copyFileSync(join(root, "test/react-editor-hydration.test.tsx"), join(work, "test/react-editor-hydration.test.tsx"))
    const testFiles = [
      "test/react.test.ts", "test/react-ssr.test.ts", "test/react-hydration.test.ts", "test/compat-react.test.ts",
      "test/react-editor.test.tsx", "test/react-editor-ssr.test.ts", "test/react-editor-hydration.test.tsx",
    ]
    if (major === "19") {
      copyFileSync(join(root, "test/react-activity.test.ts"), join(work, "test/react-activity.test.ts"))
      testFiles.push("test/react-activity.test.ts")
    }
    const react = versionsByMajor[major]
    if (!react) throw new Error(`Unknown React major ${major}`)
    run(work, "pnpm", ["add", "--save-dev",
      `react@${react}`, `react-dom@${react}`,
      "@testing-library/react@16.3.3", "happy-dom@21.0.4", "vitest@4.1.12",
      "typescript@6.0.3", "@types/react@19.3.4", "@types/react-dom@19.3.0", "@types/node@26.6.12", "zod@4.6.7"])
    const installed = join(work, "node_modules", "@alfredo-petri", "morpheus")
    mkdirSync(installed, { recursive: true })
    cpSync(join(root, "dist"), join(installed, "dist"), { recursive: true })
    copyFileSync(join(root, "package.json"), join(installed, "package.json"))
    // Prove the installed package entry resolves the local react version.
    const resolved = run(work, process.execPath, ["--input-type=module", "-e",
      `import { createRequire } from "node:module"; const req = createRequire(process.cwd() + "/x.js"); console.log(req("react").version); console.log(req("react-dom").version);`])
    const [reactVersion, reactDomVersion] = resolved.trim().split("\n")
    if (reactVersion !== react || reactDomVersion !== react) {
      throw new Error(`React ${major} consumer resolved react ${reactVersion} / react-dom ${reactDomVersion}`)
    }
    const compatOld = join(work, "compat-old")
    writeCompatDist(compatOld, work)
    run(work, process.execPath, [join(work, "node_modules/vitest/vitest.mjs"), "run", ...testFiles], { MORPHEUS_COMPAT_OLD_DIST: compatOld })
    run(work, process.execPath, [join(work, "node_modules/typescript/bin/tsc"), "-p", "."])
    console.log(`React ${react}: component suite and types passed against @alfredo-petri/morpheus@${pkg.version} dist`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
