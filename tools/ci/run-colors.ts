// Run one grouped set of deterministic color shards sequentially, preserving every shard report.
// Usage: node tools/ci/run-colors.ts <group>
import { spawnSync } from "node:child_process"
import { resolve } from "node:path"
import { COLOR_COVERAGE } from "./projects.ts"

const root = resolve(import.meta.dirname, "../..")
const groupId = Number(process.argv[2])
const group = COLOR_COVERAGE.groups.find(candidate => candidate.id === groupId)
if (!group) {
  console.error(`Usage: node tools/ci/run-colors.ts <${COLOR_COVERAGE.groups.map(item => item.id).join("|")}>`)
  process.exit(2)
}

for (const shard of group.shards) {
  const result = spawnSync("pnpm", [
    "test:colors",
    `--shard=${shard}/${COLOR_COVERAGE.shards}`,
    `--report=colors-report-${shard}.json`,
  ], { cwd: root, stdio: ["ignore", "inherit", "inherit"] })
  if (result.error) {
    console.error(String(result.error))
    process.exit(1)
  }
  if (result.status !== 0) process.exit(result.status ?? 1)
}
