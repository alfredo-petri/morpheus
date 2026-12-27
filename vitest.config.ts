import { fileURLToPath } from "node:url"
import { configDefaults, defineConfig } from "vitest/config"
import { VITEST_PROJECTS, projectFiles } from "./tools/ci/projects.ts"

// Documented examples import the public entry points; tests run them against the sources.
// Every test file belongs to exactly one named project in tools/ci/projects.ts.
// `pnpm test` runs core, dom and docs-mcp; PostgreSQL is the separate `postgres` project (`pnpm test:postgres`).
export const coverage = {
  provider: "v8" as const,
  include: ["src/**/*.ts", "tools/**/*.ts"],
  exclude: [
    "dist/**", "**/*.test.ts", "test/**", "examples/**", "**/fixtures/**",
    // CLI and stdio entry scripts not imported by tests run in a child process or by command; V8 cannot observe them.
    "tools/docs-mcp/server.ts", "tools/release/check.ts", "tools/release/rehearse.ts",
    "tools/build/copy-assets.ts", "tools/bundle/run.ts", "tools/react/matrix.ts",
    "tools/ci/run-shard.ts", "tools/ci/run-browser-shard.ts", "tools/ci/run-colors.ts", "tools/ci/changed.ts", "tools/ci/baseline.ts", "tools/ci/final.ts",
  ],
  reporter: ["text-summary", "json-summary", "html"],
  reportsDirectory: "coverage",
}

const alias = {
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
}

export default defineConfig({
  resolve: { alias },
  test: {
    coverage,
    projects: VITEST_PROJECTS.map(project => ({
      resolve: { alias },
      test: {
        name: project.name,
        include: projectFiles(project),
        exclude: [...configDefaults.exclude, "fixtures/**"],
        environment: "node",
        coverage,
        ...(project.name === "postgres"
          ? { globalSetup: ["test/postgres/setup.ts"], testTimeout: 30_000 }
          : {}),
      },
    })),
  },
})
