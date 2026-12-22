// Local database tests: starts a disposable PostgreSQL with `docker --context rootless`, runs
// `pnpm test:postgres` (or the command after `--`) with MORPHEUS_TEST_DATABASE_URL and removes the
// container. Usage: node tools/postgres/run.ts [-- pnpm release:rehearse]
import { execFileSync, spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"

/** Same image and digest as the CI service (checked by tools/release/workflows.test.ts). */
export const POSTGRES_IMAGE = "postgres:18-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5"

const context = process.env.MORPHEUS_DOCKER_CONTEXT ?? "rootless"
const docker = (...args: string[]) => execFileSync("docker", ["--context", context, ...args], { encoding: "utf8" }).trim()

if (import.meta.main) {
  const password = randomBytes(12).toString("hex")
  // RootlessKit may pick an ephemeral port that is taken; retry a few times.
  let container = ""
  for (let attempt = 1; !container; attempt++) {
    try {
      container = docker("run", "--detach", "--rm", "--label", "morpheus-test=1", "--env", `POSTGRES_PASSWORD=${password}`,
        "--publish", "127.0.0.1::5432", POSTGRES_IMAGE)
    } catch (error) {
      if (attempt >= 5 || !String(error).includes("address already in use")) throw error
    }
  }
  let status = 1
  try {
    const port = docker("port", container, "5432/tcp").split("\n")[0]?.split(":").at(-1)
    for (let attempt = 0; ; attempt++) {
      const ready = spawnSync("docker", ["--context", context, "exec", container, "pg_isready", "-U", "postgres", "-h", "127.0.0.1"])
      if (ready.status === 0) break
      if (attempt > 60) throw new Error("PostgreSQL did not become ready")
      execFileSync("sleep", ["0.5"])
    }
    const url = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`
    // Default: the database tests. After `--`, any command, such as `pnpm release:rehearse`.
    const separator = process.argv.indexOf("--")
    const [command = "pnpm", ...args] = separator >= 0 ? process.argv.slice(separator + 1) : ["pnpm", "test:postgres", ...process.argv.slice(2)]
    status = spawnSync(command, args, {
      stdio: "inherit",
      env: { ...process.env, MORPHEUS_TEST_DATABASE_URL: url },
    }).status ?? 1
  } finally {
    docker("rm", "--force", container)
  }
  process.exit(status)
}
