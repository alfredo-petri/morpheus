import { defineConfig } from "vitest/config"
import base, { coverage } from "./vitest.config.ts"

// `pnpm test:postgres`: tests against a real PostgreSQL. Fails without MORPHEUS_TEST_DATABASE_URL.
export default defineConfig({
  resolve: base.resolve,
  test: {
    include: ["test/postgres/**/*.test.ts"],
    globalSetup: ["test/postgres/setup.ts"],
    testTimeout: 30_000,
    coverage,
  },
})
