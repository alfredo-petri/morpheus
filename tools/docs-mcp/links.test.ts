import { existsSync, globSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import GithubSlugger from "github-slugger"
import { marked } from "marked"
import { expect, it } from "vitest"

const root = resolve(process.env.DOCS_ROOT ?? ".")

it("keeps both catalogs complete and resolves local links including anchors", () => {
  const docs = globSync(["*.md", "docs/**/*.md", "aicontext/**/*.md", "specs/**/*.md"], { cwd: root })
  const anchors = new Map<string, Set<string>>()
  const links = new Map<string, { target: string; anchor?: string }[]>()
  for (const path of docs) {
    const slugger = new GithubSlugger()
    const headings = new Set<string>()
    const references: { target: string; anchor?: string }[] = []
    const tokens = marked.lexer(readFileSync(join(root, path), "utf8"))
    marked.walkTokens(tokens, token => {
      if (token.type === "heading") headings.add(slugger.slug(token.text.replaceAll("`", "")))
      if (token.type !== "link" && token.type !== "image") return
      if (/^(https?:|mailto:)/.test(token.href)) return
      const [file, anchor] = decodeURIComponent(token.href).split("#")
      const target = file ? relative(root, resolve(root, dirname(path), file)) : path
      references.push({ target, anchor })
    })
    anchors.set(path, headings)
    links.set(path, references)
  }
  for (const [source, references] of links) {
    for (const { target, anchor } of references) {
      expect(!target.startsWith("..") && existsSync(join(root, target)), `${source} → ${target}`).toBe(true)
      if (anchor) expect(anchors.get(target), `${source} → ${target}#${anchor}`).toContain(anchor)
    }
  }
  for (const folder of ["docs", "aicontext"]) {
    const index = `${folder}/INDEX.md`
    const targets = links.get(index)?.map(link => link.target)
    for (const path of docs.filter(file => file.startsWith(`${folder}/`) && file !== index)) {
      expect(targets, `Missing from ${index}: ${path}`).toContain(path)
    }
  }
})
