// Global setup of `pnpm test:postgres`: a real database is required; the suite never skips.
export default function setup() {
  if (!process.env.MORPHEUS_TEST_DATABASE_URL) {
    throw new Error("MORPHEUS_TEST_DATABASE_URL is not set. Run `pnpm test:postgres:docker` or point it at a disposable PostgreSQL 18 database.")
  }
}
