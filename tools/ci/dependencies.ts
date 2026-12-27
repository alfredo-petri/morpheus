// Transitive runtime dependency discovery for test files (including helpers and dynamic imports).
import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import ts from "typescript"

const ALIASES: Readonly<Record<string, string>> = {
  "@alfredo-petri/morpheus/core": "src/core/index.ts",
  "@alfredo-petri/morpheus/css": "src/css/index.ts",
  "@alfredo-petri/morpheus/tailwind": "src/tailwind/index.ts",
  "@alfredo-petri/morpheus/react/editor": "src/react/editor/index.ts",
  "@alfredo-petri/morpheus/react": "src/react/index.ts",
  "@alfredo-petri/morpheus/astro": "src/astro/index.ts",
  "@alfredo-petri/morpheus/editor": "src/editor/index.ts",
  "@alfredo-petri/morpheus/mcp": "src/mcp/index.ts",
  "@alfredo-petri/morpheus/preview/server": "src/preview/server.ts",
  "@alfredo-petri/morpheus/preview/client": "src/preview/client.ts",
  "@alfredo-petri/morpheus/preview": "src/preview/index.ts",
  "@alfredo-petri/morpheus/publication/conformance": "src/publication/conformance.ts",
  "@alfredo-petri/morpheus/publication": "src/publication/index.ts",
  "@alfredo-petri/morpheus/postgres": "src/postgres/index.ts",
}

const sourceExtensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"] as const

function isSourceFile(file: string): boolean {
  return sourceExtensions.some(extension => file.endsWith(extension))
}

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith(".tsx")) return ts.ScriptKind.TSX
  if (file.endsWith(".jsx")) return ts.ScriptKind.JSX
  if (file.endsWith(".js") || file.endsWith(".mjs") || file.endsWith(".cjs")) return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

const specifierCache = new Map<string, string[]>()
const resolutionCache = new Map<string, string | undefined>()

/** Runtime module specifiers of a single source file; type-only imports and type queries are ignored. */
export function runtimeSpecifiers(file: string): string[] {
  const cached = specifierCache.get(file)
  if (cached) return cached
  const text = readFileSync(file, "utf8")
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file))
  const specifiers: string[] = []
  const add = (specifier: string) => { if (specifier) specifiers.push(specifier) }
  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause
      const onlyTypeBindings = clause !== undefined
        && !clause.isTypeOnly
        && clause.name === undefined
        && clause.namedBindings !== undefined
        && ts.isNamedImports(clause.namedBindings)
        && clause.namedBindings.elements.length > 0
        && clause.namedBindings.elements.every(element => element.isTypeOnly)
      if (clause === undefined || (!clause.isTypeOnly && !onlyTypeBindings)) add(node.moduleSpecifier.text)
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const onlyTypeExports = node.exportClause !== undefined
        && ts.isNamedExports(node.exportClause)
        && node.exportClause.elements.length > 0
        && node.exportClause.elements.every(element => element.isTypeOnly)
      if (!node.isTypeOnly && !onlyTypeExports) add(node.moduleSpecifier.text)
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
        add(node.arguments[0].text)
      } else if (ts.isIdentifier(node.expression) && node.expression.text === "require" && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
        add(node.arguments[0].text)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  specifierCache.set(file, specifiers)
  return specifiers
}

function resolveLocal(root: string, fromFile: string, specifier: string): string | undefined {
  const cacheKey = `${root}\0${fromFile}\0${specifier}`
  if (resolutionCache.has(cacheKey)) return resolutionCache.get(cacheKey)
  const resolved = resolveLocalUncached(root, fromFile, specifier)
  resolutionCache.set(cacheKey, resolved)
  return resolved
}

function resolveLocalUncached(root: string, fromFile: string, specifier: string): string | undefined {
  if (specifier.startsWith(".")) {
    const base = resolve(dirname(fromFile), specifier)
    const candidates = [base]
    const javascriptExtension = /\.(?:js|jsx|mjs|cjs)$/.exec(base)?.[0]
    if (javascriptExtension) {
      const stem = base.slice(0, -javascriptExtension.length)
      for (const extension of sourceExtensions) candidates.push(`${stem}${extension}`)
    }
    for (const extension of sourceExtensions) {
      candidates.push(`${base}${extension}`)
      candidates.push(`${base}/index${extension}`)
    }
    for (const candidate of new Set(candidates)) {
      try {
        if (isSourceFile(candidate) && statSync(candidate).isFile()) return candidate
      } catch {
        // keep trying candidates
      }
    }
    return undefined
  }
  const alias = ALIASES[specifier]
  if (alias) {
    const target = join(root, alias)
    return existsSync(target) ? target : undefined
  }
  return undefined
}

/** Packages and external specifiers reached at runtime from an entry file. */
export function runtimeDependencies(root: string, entry: string): Set<string> {
  const dependencies = new Set<string>()
  const seen = new Set<string>()
  function visit(file: string): void {
    const absolute = resolve(root, file)
    if (seen.has(absolute)) return
    seen.add(absolute)
    let specifiers: string[]
    try {
      specifiers = runtimeSpecifiers(absolute)
    } catch {
      return
    }
    for (const specifier of specifiers) {
      const local = resolveLocal(root, absolute, specifier)
      if (local) visit(local)
      else dependencies.add(specifier)
    }
  }
  visit(entry)
  return dependencies
}

export function vitestEnvironment(file: string): string | undefined {
  try {
    const text = readFileSync(file, "utf8")
    return /^\s*\/\/\s*@vitest-environment\s+(\S+)/m.exec(text)?.[1]
  } catch {
    return undefined
  }
}

export function isReactOrDomDependency(specifier: string): boolean {
  return specifier === "react" || specifier.startsWith("react/")
    || specifier === "react-dom" || specifier.startsWith("react-dom/")
    || specifier === "@testing-library/react" || specifier === "happy-dom"
}

export function isPostgresDriverDependency(specifier: string): boolean {
  return specifier === "pg" || specifier.startsWith("pg/")
}

export function isMcpSdkDependency(specifier: string): boolean {
  return specifier.startsWith("@modelcontextprotocol/")
}
