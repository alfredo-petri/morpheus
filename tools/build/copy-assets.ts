// Copy non-TypeScript build assets into dist/ after `tsc`; `release:check` compares them too.
import { copyFileSync, mkdirSync } from "node:fs"
import { dirname, join } from "node:path"

const root = join(import.meta.dirname, "../..")

/** Non-generated assets listed in `ENTRY_POINTS`, source to dist-relative target. */
export const BUILD_ASSETS = [
  ["src/tailwind/theme.css", "tailwind/theme.css"],
] as const

export function copyAssets(outDir: string): void {
  for (const [source, target] of BUILD_ASSETS) {
    const destination = join(outDir, target)
    mkdirSync(dirname(destination), { recursive: true })
    copyFileSync(join(root, source), destination)
  }
}

if (import.meta.main) copyAssets(join(root, "dist"))
