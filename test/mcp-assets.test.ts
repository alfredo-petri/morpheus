import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { parseSkillFrontmatter, renderSkillModule, SKILL_MODULE, SKILL_SOURCE } from "../tools/build/generate-skill.ts"

const root = join(import.meta.dirname, "..")

it("keeps the generated skill module in sync with SKILL.md and validates its frontmatter", () => {
  const source = readFileSync(join(root, SKILL_SOURCE), "utf8")
  const skill = parseSkillFrontmatter(source)
  expect(skill.name).toBe("morpheus-design")
  expect(skill.description.length).toBeGreaterThan(0)
  expect(readFileSync(join(root, SKILL_MODULE), "utf8")).toBe(renderSkillModule(source, skill))
  expect(() => parseSkillFrontmatter("no frontmatter")).toThrow(/frontmatter/)
  expect(() => parseSkillFrontmatter("---\nname: Bad Name\ndescription: x\n---\n")).toThrow(/name/)
  expect(() => parseSkillFrontmatter("---\nname: valid\ndescription: bad\u0000\n---\n")).toThrow(/description/)
  expect(() => parseSkillFrontmatter("---\nname: valid\ndescription: x\n---\n# body")).not.toThrow()
  expect(source).not.toContain("with the draft version loaded by the session")
  expect(source).toMatch(/design_save[^\n]*draft version|the session sends[^\n]*draft version/i)
})
