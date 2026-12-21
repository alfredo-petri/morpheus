import { fileURLToPath } from "node:url"
import { configDefaults, defineConfig } from "vitest/config"

// Documented examples import the public entry points; tests run them against the sources.
// Database tests are a separate project (`pnpm test:postgres`), selected by path, never skipped.
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "test/postgres/**"],
  },
  resolve: {
    alias: {
      "@alfredo-petri/morphic/core": fileURLToPath(new URL("src/core/index.ts", import.meta.url)),
      "@alfredo-petri/morphic/css": fileURLToPath(new URL("src/css/index.ts", import.meta.url)),
      "@alfredo-petri/morphic/publication/conformance": fileURLToPath(new URL("src/publication/conformance.ts", import.meta.url)),
      "@alfredo-petri/morphic/publication": fileURLToPath(new URL("src/publication/index.ts", import.meta.url)),
      "@alfredo-petri/morphic/postgres": fileURLToPath(new URL("src/postgres/index.ts", import.meta.url)),
    },
  },
})
