import { readFileSync } from "node:fs"
import { join } from "node:path"
import { build } from "esbuild"
import { describe, expect, it } from "vitest"
import * as preview from "@alfredo-petri/morpheus/preview"
import type {
  EditorPreviewBinding,
  PreviewAction,
  PreviewClientErrorCode,
  PreviewConnectStatus,
  PreviewError,
  PreviewErrorCode,
  PreviewMessage,
  PreviewNavigateTarget,
  PreviewTarget,
  PreviewUpdate,
} from "@alfredo-petri/morpheus/preview"
import * as client from "@alfredo-petri/morpheus/preview/client"
import type {
  PreviewClientConnection,
  PreviewFrameOptions,
  PreviewHost,
  PreviewHostCallbacks,
  PreviewSubmitResult,
  ResolvedPreviewUpdate,
} from "@alfredo-petri/morpheus/preview/client"
import * as server from "@alfredo-petri/morpheus/preview/server"
import type {
  PreviewAuthorization,
  PreviewAuthResult,
  PreviewComparisonError,
  PreviewComparisonErrorCode,
  PreviewComparisonResult,
  PreviewCsrf,
  PreviewLoadResult,
  PreviewLocaleStore,
  PreviewPolicy,
  PreviewRead,
  PreviewReadPlan,
  PreviewRoute,
  PreviewServerDeps,
  PreviewServerRequest,
  PreviewSessionResolution,
  PreviewStructuralBody,
  VerifiedPreviewSession,
} from "@alfredo-petri/morpheus/preview/server"
import type { PublicationError } from "@alfredo-petri/morpheus/publication"
import { PUBLICATION_ACTIONS } from "@alfredo-petri/morpheus/publication"
import { measurePackage } from "../tools/bundle/measure.ts"

const root = join(import.meta.dirname, "..")

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false

/** Modules and packages an entry reaches at run time. */
async function reach(entry: string) {
  const result = await build({
    absWorkingDir: root, entryPoints: [entry], bundle: true, format: "esm", platform: "neutral", write: false, metafile: true, logLevel: "silent",
    packages: "external",
  })
  const inputs = Object.values(result.metafile.inputs)
  return {
    modules: Object.keys(result.metafile.inputs).sort(),
    packages: [...new Set(inputs.flatMap(input => input.imports.filter(item => item.external).map(item => item.path)))],
  }
}

describe("preview entries (C15, C19, C21)", () => {
  it("exports exactly the values of the contract", () => {
    expect(Object.keys(preview).sort()).toEqual(["PREVIEW_ACTIONS", "PREVIEW_ERROR_CODES", "PREVIEW_PROTOCOL", "previewMessageSchema"])
    expect(Object.keys(client).sort()).toEqual(["PreviewBootstrapError", "connectPreview", "createPreviewHost"])
    expect(Object.keys(server).sort()).toEqual([
      "authorizePreviewRequest", "compareLoadedPreviewConfigs", "createPreviewServer", "loadPreview", "planPreviewReads",
      "renderPreviewBootstrap", "validatePreviewConfig", "validatePreviewLocale",
    ])
    expect(preview.PREVIEW_ACTIONS).toEqual(["preview.render"])
    expect(preview.PREVIEW_PROTOCOL).toBe(1)
    // The publication service and its hosts do not change.
    expect(PUBLICATION_ACTIONS).not.toContain("preview.render")
  })

  it("keeps top-level, comparison and client-only codes apart by type", () => {
    const checks: true[] = [
      true satisfies Equal<PreviewAction, "preview.render">,
      true satisfies Equal<PreviewClientErrorCode, "preview.bootstrap-invalid">,
      true satisfies Equal<Extract<PreviewErrorCode, PreviewComparisonErrorCode | PreviewClientErrorCode>, never>,
      true satisfies Equal<Extract<PreviewErrorCode, `${string}-not-found`>, "preview.draft-not-found" | "preview.published-not-found">,
      true satisfies Equal<PreviewComparisonErrorCode, "migration.required" | "schema.unsupported-version" | "publication.invalid" | "revision.not-found" | "draft.not-found">,
      true satisfies Equal<PreviewUpdate["theme"], "light" | "dark" | "system">,
      true satisfies Equal<ResolvedPreviewUpdate["theme"], "light" | "dark">,
      true satisfies Equal<PreviewMessage["type"], "morpheus:ready" | "morpheus:error" | "morpheus:focus-editor" | "morpheus:update">,
    ]
    expect(checks).toHaveLength(8)
    const errors: PublicationError["errors"] = ({} as PreviewComparisonError).errors
    expect(errors).toBeUndefined()
    // @ts-expect-error a comparison code is never a top-level preview error
    const top: PreviewError = { code: "draft.not-found" }
    // @ts-expect-error the client-only code is not a server or message code
    const status: PreviewConnectStatus = { error: { code: "preview.bootstrap-invalid" } }
    // @ts-expect-error structure never travels in an update
    const update: PreviewUpdate = { ...({} as PreviewUpdate), pattern: "product" }
    expect([top, status, update]).toHaveLength(3)
  })

  it("exports every type of the contract", () => {
    type Exported = [
      EditorPreviewBinding, PreviewNavigateTarget, PreviewTarget, PreviewClientConnection, PreviewFrameOptions, PreviewHost, PreviewHostCallbacks,
      PreviewSubmitResult, PreviewAuthorization, PreviewAuthResult, PreviewComparisonResult, PreviewCsrf, PreviewLoadResult, PreviewLocaleStore,
      PreviewPolicy, PreviewRead, PreviewReadPlan, PreviewRoute, PreviewServerDeps, PreviewServerRequest, PreviewSessionResolution,
      PreviewStructuralBody, VerifiedPreviewSession,
    ]
    const count: Exported["length"] = 23
    expect(count).toBe(23)
  })

  it("keeps the server out of the browser, and every entry free of frameworks", async () => {
    const shared = await reach("src/preview/index.ts")
    const browser = await reach("src/preview/client.ts")
    const backend = await reach("src/preview/server.ts")
    for (const entry of [shared, browser, backend]) expect(entry.packages).toEqual(["zod"])
    expect(browser.modules.filter(module => /server|publication|postgres|editor\/|mcp|react/.test(module))).toEqual([])
    // The core schemas and resolver would only add weight to the page.
    expect(browser.modules.filter(module => module.startsWith("src/core/"))).toEqual(["src/core/own.ts"])
    // Publication is a port: the server knows its types only.
    expect(backend.modules.filter(module => /client|publication|postgres|editor\/|mcp|react|css/.test(module))).toEqual([])
    for (const entry of ["src/react/index.ts", "src/css/index.ts", "src/core/index.ts", "src/publication/index.ts"]) {
      expect((await reach(entry)).modules.filter(module => module.includes("preview")), entry).toEqual([])
    }
    for (const module of ["server.ts", "client.ts"]) expect(readFileSync(join(root, "src/preview", module), "utf8")).not.toMatch(/["']\*["']/)
  })

  it("keeps the visual editor entry free of server, publication and credentials modules (C7, C15, C21)", async () => {
    const visual = await reach("src/react/editor/index.ts")
    expect(visual.packages.sort()).toEqual(["react", "react/jsx-runtime", "zod"])
    expect(visual.modules.filter(module => /preview\/server|publication|postgres|mcp\/|react-dom/.test(module))).toEqual([])
    const dist = await reach("dist/react/editor/index.js")
    expect(dist.packages.sort()).toEqual(["react", "react/jsx-runtime", "zod"])
    expect(dist.modules.filter(module => /preview\/server|publication|postgres|mcp\/|react-dom/.test(module))).toEqual([])
  })

  it("reports the three entries apart from the public budget, which does not change", async () => {
    const report = await measurePackage(root)
    expect(report.others.map(entry => entry.name)).toEqual(expect.arrayContaining(["preview", "preview/server", "preview/client"]))
    expect(report.entries.map(entry => entry.name)).toEqual(["css", "tailwind", "react"])
  }, 60_000)

  it("keeps react and react-dom as optional peers with the same ranges and adds no dependency", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
    expect(pkg.peerDependencies).toEqual({ react: "^18.2.0 || ^19.0.0", "react-dom": "^18.2.0 || ^19.0.0" })
    expect(pkg.peerDependenciesMeta).toEqual({ react: { optional: true }, "react-dom": { optional: true } })
    expect(Object.keys(pkg.dependencies).sort()).toEqual(["@modelcontextprotocol/server", "marked", "zod"])
  })
})
