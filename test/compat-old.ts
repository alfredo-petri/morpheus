import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

export const COMPAT_TAG = "v0.8.0"
export const COMPAT_TAG_MESSAGE =
  "The compatibility suite compares against the published v0.8.0 package and requires the v0.8.0 git tag. Fetch it with `git fetch --tags --force`; in CI the suite must never be skipped."

const root = join(import.meta.dirname, "..")

/** Decide whether the comparison suite runs, skips outside CI or fails loudly in CI. */
export function compatAvailability(options: { readonly provided?: string; readonly tagAvailable: boolean; readonly ci?: string }): boolean {
  if (options.provided || options.tagAvailable) return true
  if (options.ci) throw new Error(COMPAT_TAG_MESSAGE)
  const warning = `[compat] skipped: ${COMPAT_TAG_MESSAGE}`
  console.warn(warning)
  process.stderr.write(`${warning}\n`)
  return false
}

export function hasCompatTag(sourceRoot = root): boolean {
  try {
    execFileSync("git", ["rev-parse", "--verify", `refs/tags/${COMPAT_TAG}`], { cwd: sourceRoot, stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

/** Copy the published v0.8.0 dist into a module root that resolves dependencies from `dependencyRoot`. */
export function writeCompatDist(destination: string, dependencyRoot: string, sourceRoot = root): void {
  mkdirSync(destination, { recursive: true })
  writeFileSync(join(destination, "package.json"), '{"type":"module"}\n')
  symlinkSync(join(dependencyRoot, "node_modules"), join(destination, "node_modules"), "dir")
  const files = execFileSync("git", ["ls-tree", "-r", "--name-only", COMPAT_TAG, "dist"], { cwd: sourceRoot, encoding: "utf8" })
    .split("\n").filter(Boolean)
  if (files.length === 0) throw new Error(COMPAT_TAG_MESSAGE)
  for (const file of files) {
    const target = join(destination, file)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, execFileSync("git", ["show", `${COMPAT_TAG}:${file}`], { cwd: sourceRoot }))
  }
}

export function prepareCompatDist(dependencyRoot = root): { readonly root: string; readonly cleanup: () => void } {
  const destination = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "morpheus-compat-"))
  try {
    writeCompatDist(destination, dependencyRoot)
  } catch (error) {
    rmSync(destination, { recursive: true, force: true })
    throw error
  }
  return { root: destination, cleanup: () => rmSync(destination, { recursive: true, force: true }) }
}
