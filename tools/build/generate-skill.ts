// Generate the embedded design skill module from SKILL.md and copy the asset into dist/.
// Run by `pnpm build` before `tsc`; `release:check` regenerates in memory and compares tracked files.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

const root = join(import.meta.dirname, "../..")

export const SKILL_SOURCE = "src/mcp/skills/morpheus-design/SKILL.md"
export const SKILL_MODULE = "src/mcp/skill.generated.ts"
export const SKILL_DIST = "skills/morpheus-design/SKILL.md"

export interface SkillFrontmatter {
  readonly name: string
  readonly description: string
}

export function parseSkillFrontmatter(source: string): SkillFrontmatter {
  if (!source.startsWith("---\n")) throw new Error("SKILL.md must start with YAML frontmatter")
  const end = source.indexOf("\n---\n", 4)
  if (end < 0) throw new Error("SKILL.md frontmatter must close with ---")
  const block = source.slice(4, end)
  const fields = new Map<string, string>()
  for (const line of block.split("\n")) {
    if (line.trim() === "") continue
    const match = /^([a-z][a-z0-9-]*):\s*(.*)$/.exec(line)
    if (!match) throw new Error(`Invalid frontmatter line: ${line}`)
    if (fields.has(match[1]!)) throw new Error(`Duplicate frontmatter field: ${match[1]}`)
    fields.set(match[1]!, match[2]!.trim())
  }
  const name = fields.get("name") ?? ""
  const description = fields.get("description") ?? ""
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new Error("SKILL.md frontmatter name is invalid")
  if (description.length < 1 || description.length > 1024 || /[\u0000-\u001f\u007f]/.test(description)) {
    throw new Error("SKILL.md frontmatter description is invalid")
  }
  return { name, description }
}

export function renderSkillModule(source: string, skill: SkillFrontmatter = parseSkillFrontmatter(source)): string {
  return [
    "// Generated from src/mcp/skills/morpheus-design/SKILL.md by tools/build/generate-skill.ts. Do not edit.",
    "export const generatedSkill = {",
    `  name: ${JSON.stringify(skill.name)},`,
    `  description: ${JSON.stringify(skill.description)},`,
    `  content: ${JSON.stringify(source)},`,
    "} as const",
    "",
  ].join("\n")
}

export function writeSkillAssets(packageRoot = root, distRoot = join(packageRoot, "dist")): void {
  const source = readFileSync(join(packageRoot, SKILL_SOURCE), "utf8")
  const skill = parseSkillFrontmatter(source)
  const modulePath = join(packageRoot, SKILL_MODULE)
  mkdirSync(dirname(modulePath), { recursive: true })
  writeFileSync(modulePath, renderSkillModule(source, skill))
  const destination = join(distRoot, SKILL_DIST)
  mkdirSync(dirname(destination), { recursive: true })
  copyFileSync(join(packageRoot, SKILL_SOURCE), destination)
}

if (import.meta.main) writeSkillAssets()
