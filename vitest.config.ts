import { fileURLToPath } from "node:url"
import { configDefaults, defineConfig } from "vitest/config"

// Documented examples import the public entry points; tests run them against the sources.
// Database tests are a separate project (`pnpm test:postgres`), selected by path, never skipped.
export const coverage = {
  provider: "v8" as const,
  include: ["src/**/*.ts", "tools/**/*.ts"],
  exclude: [
    "dist/**", "**/*.test.ts", "test/**", "examples/**", "**/fixtures/**",
    // CLI and stdio entry scripts not imported by tests run in a child process or by command; V8 cannot observe them.
    "tools/docs-mcp/server.ts", "tools/release/check.ts", "tools/release/rehearse.ts",
    "tools/build/copy-assets.ts", "tools/bundle/run.ts", "tools/react/matrix.ts",
  ],
  reporter: ["text-summary", "json-summary", "html"],
  reportsDirectory: "coverage",
}

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "test/postgres/**", "fixtures/**"],
    coverage,
  },
  resolve: {
    alias: {
      "@alfredo-petri/morpheus/core": fileURLToPath(new URL("src/core/index.ts", import.meta.url)),
      "@alfredo-petri/morpheus/css": fileURLToPath(new URL("src/css/index.ts", import.meta.url)),
      "@alfredo-petri/morpheus/tailwind": fileURLToPath(new URL("src/tailwind/index.ts", import.meta.url)),
      "@alfredo-petri/morpheus/react/editor": fileURLToPath(new URL("src/react/editor/index.ts", import.meta.url)),
      "@alfredo-petri/morpheus/react": fileURLToPath(new URL("src/react/index.ts", import.meta.url)),
      "@alfredo-petri/morpheus/astro": fileURLToPath(new URL("src/astro/index.ts", import.meta.url)),
      "@alfredo-petri/morpheus/editor": fileURLToPath(new URL("src/editor/index.ts", import.meta.url)),
      "@alfredo-petri/morpheus/mcp": fileURLToPath(new URL("src/mcp/index.ts", import.meta.url)),
      "@alfredo-petri/morpheus/preview/server": fileURLToPath(new URL("src/preview/server.ts", import.meta.url)),
      "@alfredo-petri/morpheus/preview/client": fileURLToPath(new URL("src/preview/client.ts", import.meta.url)),
      "@alfredo-petri/morpheus/preview": fileURLToPath(new URL("src/preview/index.ts", import.meta.url)),
      "@alfredo-petri/morpheus/publication/conformance": fileURLToPath(new URL("src/publication/conformance.ts", import.meta.url)),
      "@alfredo-petri/morpheus/publication": fileURLToPath(new URL("src/publication/index.ts", import.meta.url)),
      "@alfredo-petri/morpheus/postgres": fileURLToPath(new URL("src/postgres/index.ts", import.meta.url)),
    },
  },
})
