import { describe, expect, it } from "vitest"
import type { EditorPreviewBinding } from "../src/preview/index.ts"
import type { PreviewHost, PreviewSubmitResult } from "../src/preview/client.ts"
import type { PreviewUpdate } from "../src/preview/index.ts"
import { PreviewCoordinator } from "../src/react/editor/preview-coordinator.ts"

const EDITOR = "https://editor.example.com:5173"
const PREVIEW = "https://preview.example.com:4443"
const binding: EditorPreviewBinding = {
  editorOrigin: EDITOR,
  previewOrigin: PREVIEW,
  previewPaths: ["/preview", "/published"],
  routeTargets: {
    "GET /preview": { kind: "draft" }, "POST /preview": { kind: "draft" },
    "GET /published": { kind: "published" }, "POST /published": { kind: "published" },
  },
  csrf: { field: "csrf", token: "t".repeat(32) },
  initial: { path: "/preview", target: { kind: "draft" } },
}

const getOnly: EditorPreviewBinding = {
  ...binding,
  previewPaths: ["/preview"],
  routeTargets: { "GET /preview": { kind: "draft" } },
  initial: { path: "/preview", target: { kind: "draft" } },
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(res => { resolve = res })
  return { promise, resolve }
}

interface FakeHost extends PreviewHost {
  readonly calls: {
    readonly navigate: { readonly path?: string }[]
    readonly submit: { readonly path: string }[]
    readonly updates: PreviewUpdate[]
  }
  readonly pending: { readonly kind: "navigate" | "submit"; readonly path?: string; readonly deferred: ReturnType<typeof deferred<PreviewSubmitResult>> }[]
  readonly disposed: boolean[]
  /** Path of the displayed/bound document; a navigate changes it only when accepted. */
  path(): string
  setDisplayedPath(path: string): void
}

function fakeHost(initialPath = "/preview"): FakeHost {
  const calls = { navigate: [] as { readonly path?: string }[], submit: [] as { readonly path: string }[], updates: [] as PreviewUpdate[] }
  const pending: FakeHost["pending"][number][] = []
  let disposeCount = 0
  let displayedPath = initialPath
  const host: FakeHost = {
    calls, pending,
    get disposed() { return [disposeCount > 0] },
    path: () => displayedPath,
    setDisplayedPath: (next: string) => { displayedPath = next },
    url: () => `${PREVIEW}/preview?morpheus_load=nonce`,
    update: update => { calls.updates.push(update) },
    navigate: target => {
      calls.navigate.push({ path: target.path })
      const d = deferred<PreviewSubmitResult>()
      const destination = target.path
      void d.promise.then(result => { if (result.ok) displayedPath = destination })
      pending.push({ kind: "navigate", path: destination, deferred: d })
      return d.promise
    },
    submitStructural: () => {
      calls.submit.push({ path: displayedPath })
      const d = deferred<PreviewSubmitResult>()
      pending.push({ kind: "submit", path: displayedPath, deferred: d })
      return d.promise
    },
    beginExternalLoad: () => undefined,
    dispose: () => { disposeCount++ },
  }
  return host
}

function setup(options: {
  readonly route?: EditorPreviewBinding
  readonly needsInitial?: boolean
  readonly preferPublished?: boolean
  readonly structural?: string
  readonly locale?: string
  readonly published?: string
} = {}) {
  const route = options.route ?? binding
  let needsInitial = options.needsInitial ?? false
  let preferPublished = options.preferPublished ?? false
  let structural = options.structural ?? "s0"
  let locale = options.locale ?? "en"
  let published = options.published ?? "p0"
  let focused = 0
  const snapshots: unknown[] = []
  const coordinator = new PreviewCoordinator({
    initialBinding: route,
    structuralSignature: () => structural,
    localeSignature: () => locale,
    publishedSignature: () => published,
    needsInitialSubmit: () => needsInitial,
    preferPublishedOnReady: () => preferPublished,
    onFocusEditor: () => { focused++ },
  })
  coordinator.subscribe(() => { snapshots.push(coordinator.getSnapshot()) })
  const host = fakeHost(route.initial.path)
  return {
    coordinator, host, snapshots,
    setNeedsInitial: (value: boolean) => { needsInitial = value },
    setPreferPublished: (value: boolean) => { preferPublished = value },
    setStructural: (value: string) => { structural = value },
    setLocale: (value: string) => { locale = value },
    setPublished: (value: string) => { published = value },
    focusCount: () => focused,
    snapshot: () => coordinator.getSnapshot(),
  }
}

async function flush() { await Promise.resolve(); await Promise.resolve() }

const success: PreviewSubmitResult = { ok: true }
const refusal = (code = "preview.config-invalid"): PreviewSubmitResult => ({ ok: false, error: { code } as never })
const historyError = { code: "preview.superseded", reason: { phase: "history" } } as const

describe("preview coordinator transition table", () => {
  const table: readonly {
    readonly name: string
    readonly run: () => Promise<void>
  }[] = [
    {
      name: "loading: attach host starts loading and keeps desired and confirmed separate",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        expect(ctx.snapshot()).toMatchObject({ status: "loading", desiredMode: "working", desiredPath: "/preview", confirmedMode: null, confirmedPath: null })
        expect(ctx.host.calls.navigate).toEqual([])
        expect(ctx.host.calls.submit).toEqual([])
      },
    },
    {
      name: "loading -> ready: first ready confirms the initial target without reopening an op",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        expect(ctx.snapshot()).toMatchObject({ status: "ready", desiredMode: "working", confirmedMode: "working", confirmedPath: "/preview", confirmedTarget: { kind: "draft" } })
        expect(ctx.host.calls.submit).toEqual([])
      },
    },
    {
      name: "loading -> submitting: initial sync submits automatically after ready",
      run: async () => {
        const ctx = setup({ needsInitial: true })
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        expect(ctx.snapshot()).toMatchObject({ status: "submitting", confirmedMode: "working", confirmedPath: "/preview", desiredMode: "working" })
        expect(ctx.host.calls.submit).toHaveLength(1)
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot().status).toBe("ready")
        expect(ctx.host.calls.submit).toHaveLength(1)
      },
    },
    {
      name: "loading -> stale: initial draft-not-found without auto sync keeps the announced route aligned and reports the error",
      run: async () => {
        const ctx = setup({ needsInitial: false })
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostError(ctx.host, { code: "preview.draft-not-found" })
        expect(ctx.snapshot()).toMatchObject({ status: "stale", desiredMode: "working", confirmedMode: "working", error: { code: "preview.draft-not-found" } })
        expect(ctx.host.calls.submit).toEqual([])
      },
    },
    {
      name: "loading -> submitting: initial draft-not-found with an empty session auto-submits without waiting for a synthetic ready",
      run: async () => {
        const ctx = setup({ needsInitial: true })
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostError(ctx.host, { code: "preview.draft-not-found" })
        expect(ctx.snapshot()).toMatchObject({ status: "submitting", desiredMode: "working", confirmedMode: "working", error: null })
        expect(ctx.host.calls.submit).toHaveLength(1)
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", confirmedMode: "working" })
      },
    },
    {
      name: "loading -> ready -> navigating: prefer published updates desired and serializes one navigation",
      run: async () => {
        const ctx = setup({ preferPublished: true })
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        expect(ctx.snapshot()).toMatchObject({ status: "navigating", desiredMode: "published", confirmedMode: "working" })
        expect(ctx.host.calls.navigate).toEqual([{ path: "/published" }])
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", desiredMode: "published", confirmedMode: "published", confirmedPath: "/published" })
      },
    },
    {
      name: "ready -> navigating: request target starts one navigate; success confirms target",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        expect(ctx.coordinator.requestTarget("published")).toBe(true)
        expect(ctx.snapshot()).toMatchObject({ status: "navigating", desiredMode: "published", confirmedMode: "working" })
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", desiredMode: "published", confirmedMode: "published", confirmedTarget: { kind: "published" } })
      },
    },
    {
      name: "ready: same target request and unchanged structural signature are no-ops",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        expect(ctx.coordinator.requestTarget("working")).toBe(true)
        ctx.coordinator.sync()
        expect(ctx.snapshot().status).toBe("ready")
        expect(ctx.host.calls.navigate).toEqual([])
        expect(ctx.host.calls.submit).toEqual([])
      },
    },
    {
      name: "ready -> error: route without POST reports typed error and leaves announced mode unchanged",
      run: async () => {
        const ctx = setup({ route: getOnly })
        ctx.coordinator.attachHost(ctx.host, getOnly)
        ctx.coordinator.hostReady(ctx.host)
        expect(ctx.coordinator.requestTarget("published")).toBe(false)
        expect(ctx.snapshot()).toMatchObject({ status: "ready", desiredMode: "working", confirmedMode: "working", error: { code: "preview.config-invalid", reason: { reason: "missing-target" } } })
        expect(ctx.host.calls.navigate).toEqual([])
      },
    },
    {
      name: "loading + request target: desired changes but no operation starts before the host is ready",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        expect(ctx.coordinator.requestTarget("published")).toBe(true)
        expect(ctx.snapshot()).toMatchObject({ status: "loading", desiredMode: "published", confirmedMode: null })
        expect(ctx.host.calls.navigate).toEqual([])
        expect(ctx.host.calls.submit).toEqual([])
        ctx.coordinator.hostReady(ctx.host)
        expect(ctx.snapshot()).toMatchObject({ status: "navigating", desiredMode: "published", confirmedMode: "working" })
        expect(ctx.host.calls.navigate).toEqual([{ path: "/published" }])
      },
    },
    {
      name: "ready -> submitting: structural change submits once and updates the committed signature",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.setStructural("s1")
        ctx.coordinator.sync()
        expect(ctx.snapshot().status).toBe("submitting")
        expect(ctx.host.calls.submit).toHaveLength(1)
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot().status).toBe("ready")
        ctx.coordinator.sync()
        expect(ctx.host.calls.submit).toHaveLength(1)
      },
    },
    {
      name: "submitting + structural change: waits and then submits the newer signature, one operation at a time",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.setStructural("s1")
        ctx.coordinator.sync()
        ctx.setStructural("s2")
        ctx.coordinator.sync()
        expect(ctx.host.calls.submit).toHaveLength(1)
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot().status).toBe("submitting")
        expect(ctx.host.calls.submit).toHaveLength(2)
        ctx.host.pending[1]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot().status).toBe("ready")
        expect(ctx.host.calls.submit).toHaveLength(2)
      },
    },
    {
      name: "navigating published + structural edit: no concurrent POST; published hides edit and returning shows it",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.requestTarget("published")
        ctx.setStructural("s1")
        ctx.coordinator.sync()
        expect(ctx.host.calls.submit).toHaveLength(0)
        expect(ctx.host.calls.navigate).toHaveLength(1)
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", desiredMode: "published", confirmedMode: "published" })
        expect(ctx.host.calls.submit).toHaveLength(0)
        ctx.coordinator.requestTarget("working")
        expect(ctx.snapshot().status).toBe("navigating")
        expect(ctx.host.calls.navigate).toHaveLength(2)
        ctx.host.pending[1]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", desiredMode: "working", confirmedMode: "working" })
        expect(ctx.host.calls.submit).toHaveLength(0)
      },
    },
    {
      name: "navigating + request new target: desired changes during the pending navigation, next navigate starts after it",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.requestTarget("published")
        ctx.coordinator.requestTarget("working")
        expect(ctx.snapshot()).toMatchObject({ status: "navigating", desiredMode: "working", confirmedMode: "working" })
        expect(ctx.host.calls.navigate).toHaveLength(1)
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "navigating", desiredMode: "working", confirmedMode: "published" })
        expect(ctx.host.calls.navigate).toHaveLength(2)
        ctx.host.pending[1]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", desiredMode: "working", confirmedMode: "working" })
      },
    },
    {
      name: "navigating + preflight failure: old confirmed target and announced mode stay aligned with the old document",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.requestTarget("published")
        ctx.host.pending[0]!.deferred.resolve(refusal("preview.config-invalid"))
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", desiredMode: "working", confirmedMode: "working", error: { code: "preview.config-invalid" } })
      },
    },
    {
      name: "navigating + host error page: attempted target becomes confirmed and stale with the error",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.requestTarget("published")
        const error = { code: "preview.config-invalid", reason: { reason: "missing-post-route" } } as const
        ctx.coordinator.hostError(ctx.host, error)
        ctx.host.pending[0]!.deferred.resolve({ ok: false, error: error as never })
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "stale", desiredMode: "published", confirmedMode: "published", error: { code: "preview.config-invalid" } })
      },
    },
    {
      name: "ready -> stale -> submitting: history superseded resynchronises once with submitStructural",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.hostError(ctx.host, historyError)
        expect(ctx.snapshot().status).toBe("submitting")
        expect(ctx.host.calls.submit).toHaveLength(1)
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot().status).toBe("ready")
      },
    },
    {
      name: "submitting + history: repeated history during the pending resync does not create parallel resyncs",
      run: async () => {
        const ctx = setup({ needsInitial: true })
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.hostError(ctx.host, historyError)
        ctx.coordinator.hostError(ctx.host, historyError)
        expect(ctx.host.calls.submit).toHaveLength(1)
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        expect(ctx.host.calls.submit).toHaveLength(2)
        expect(ctx.snapshot().status).toBe("submitting")
        ctx.coordinator.hostError(ctx.host, historyError)
        expect(ctx.host.calls.submit).toHaveLength(2)
        ctx.host.pending[1]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot().status).toBe("ready")
      },
    },
    {
      name: "stale resync failure: reports the error without an automatic infinite retry",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.hostError(ctx.host, historyError)
        ctx.host.pending[0]!.deferred.resolve({ ok: false, error: { code: "preview.timeout" } })
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "stale", desiredMode: "working", confirmedMode: "working", error: { code: "preview.timeout" } })
        expect(ctx.host.calls.submit).toHaveLength(1)
      },
    },
    {
      name: "host change during a pending operation: old response and old callbacks are discarded, new host waits for ready",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.requestTarget("published")
        const oldHost = ctx.host
        const newHost = fakeHost()
        ctx.coordinator.detachHost(oldHost)
        ctx.coordinator.attachHost(newHost, binding)
        oldHost.pending[0]!.deferred.resolve(success)
        await flush()
        ctx.coordinator.hostReady(oldHost)
        ctx.coordinator.hostError(oldHost, { code: "preview.config-invalid" })
        expect(ctx.snapshot()).toMatchObject({ status: "loading", desiredMode: "working", confirmedMode: null, error: null })
        expect(newHost.calls.navigate).toEqual([])
        expect(newHost.calls.submit).toEqual([])
        ctx.coordinator.hostReady(newHost)
        expect(ctx.snapshot()).toMatchObject({ status: "ready", desiredMode: "working", confirmedMode: "working" })
      },
    },
    {
      name: "stale host responses: old host ready, error, focus and updates are ignored; new host receives the latest visual update",
      run: async () => {
        const ctx = setup()
        const update = { theme: "dark", motion: "full", variables: {}, rangeControls: {} } as unknown as PreviewUpdate
        ctx.coordinator.updateVisual(update)
        ctx.coordinator.attachHost(ctx.host, binding)
        expect(ctx.host.calls.updates).toEqual([update])
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.hostFocusEditor(ctx.host)
        expect(ctx.focusCount()).toBe(1)
        const newHost = fakeHost()
        ctx.coordinator.attachHost(newHost, binding)
        expect(newHost.calls.updates).toEqual([update])
        ctx.coordinator.hostFocusEditor(ctx.host)
        expect(ctx.focusCount()).toBe(1)
        ctx.coordinator.updateVisual(update)
        expect(newHost.calls.updates).toEqual([update, update])
        expect(ctx.host.calls.updates).toHaveLength(1)
      },
    },
    {
      name: "closed: detach closes, pending response is discarded and no new operation starts",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.requestTarget("published")
        ctx.coordinator.detachHost(ctx.host)
        expect(ctx.snapshot()).toMatchObject({ status: "closed", confirmedMode: null })
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot().status).toBe("closed")
        expect(ctx.coordinator.requestTarget("working")).toBe(false)
        expect(ctx.host.calls.navigate).toHaveLength(1)
        expect(ctx.host.calls.submit).toEqual([])
      },
    },
    {
      name: "navigating published + timeout: announced target returns to working, the host path stays working and the next edit submits the working draft path",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.requestTarget("published")
        expect(ctx.host.pending[0]).toMatchObject({ kind: "navigate", path: "/published" })
        ctx.host.pending[0]!.deferred.resolve(refusal("preview.timeout"))
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "stale", desiredMode: "working", desiredPath: "/preview", confirmedMode: "working", confirmedPath: "/preview", error: { code: "preview.timeout" } })
        expect(ctx.host.path()).toBe("/preview")
        // A late ready callback from the timed-out transition cannot move the confirmed target to published.
        ctx.coordinator.hostReady(ctx.host)
        expect(ctx.snapshot().confirmedMode).toBe("working")
        ctx.setStructural("s1")
        ctx.coordinator.sync()
        expect(ctx.snapshot().status).toBe("submitting")
        expect(ctx.host.calls.submit).toEqual([{ path: "/preview" }])
        expect(ctx.host.pending[1]).toMatchObject({ kind: "submit", path: "/preview" })
        ctx.host.pending[1]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", confirmedMode: "working", confirmedPath: "/preview" })
      },
    },
    {
      name: "published target: a new published revision or preview theme submits again without config (round 4 item 4)",
      run: async () => {
        const ctx = setup({ published: "rev1:editor" })
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.requestTarget("published")
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", confirmedMode: "published" })
        ctx.setPublished("rev2:editor")
        ctx.coordinator.sync()
        expect(ctx.snapshot().status).toBe("submitting")
        expect(ctx.host.pending[1]).toMatchObject({ kind: "submit", path: "/published" })
        ctx.host.pending[1]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot().status).toBe("ready")
        ctx.setPublished("rev2:dark")
        ctx.coordinator.sync()
        expect(ctx.snapshot().status).toBe("submitting")
        expect(ctx.host.pending[2]).toMatchObject({ kind: "submit", path: "/published" })
        ctx.host.pending[2]!.deferred.resolve(success)
        await flush()
        ctx.coordinator.sync()
        expect(ctx.host.calls.submit).toEqual([{ path: "/published" }, { path: "/published" }])
      },
    },
    {
      name: "navigation timeout followed by an identity visual update resubmits the working path with config (round 4 item 5)",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.requestTarget("published")
        ctx.host.pending[0]!.deferred.resolve(refusal("preview.timeout"))
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "stale", desiredMode: "working", confirmedMode: "working", error: { code: "preview.timeout" } })
        expect(ctx.host.path()).toBe("/preview")
        ctx.coordinator.updateVisual({ theme: "dark", motion: "full", variables: {}, rangeControls: {} } as unknown as PreviewUpdate)
        expect(ctx.snapshot().status).toBe("submitting")
        expect(ctx.host.calls.submit).toEqual([{ path: "/preview" }])
        expect(ctx.host.pending[1]).toMatchObject({ kind: "submit", path: "/preview" })
        ctx.host.pending[1]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", confirmedMode: "working", confirmedPath: "/preview" })
        // A late ready callback cannot mark the timed-out page ready or change the target.
        ctx.coordinator.hostReady(ctx.host)
        expect(ctx.snapshot()).toMatchObject({ status: "ready", confirmedMode: "working" })
      },
    },
    {
      name: "locale change: submits with the new locale on the draft target and also on the published target, updating the signature without structural changes",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.setLocale("pt-BR")
        ctx.coordinator.sync()
        expect(ctx.snapshot().status).toBe("submitting")
        expect(ctx.host.pending[0]).toMatchObject({ kind: "submit", path: "/preview" })
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot().status).toBe("ready")
        ctx.setLocale("pt-BR")
        ctx.coordinator.sync()
        expect(ctx.host.calls.submit).toHaveLength(1)
        ctx.coordinator.requestTarget("published")
        expect(ctx.host.pending[1]).toMatchObject({ kind: "navigate", path: "/published" })
        ctx.host.pending[1]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", confirmedMode: "published", confirmedPath: "/published" })
        ctx.setLocale("en")
        ctx.coordinator.sync()
        expect(ctx.snapshot().status).toBe("submitting")
        expect(ctx.host.calls.submit).toEqual([{ path: "/preview" }, { path: "/published" }])
        ctx.host.pending[2]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", confirmedMode: "published", confirmedPath: "/published" })
        ctx.coordinator.sync()
        expect(ctx.host.calls.submit).toHaveLength(2)
      },
    },
    {
      name: "structural error page followed by undo resynchronises the working draft once (round 6 item 3)",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.setStructural("s1")
        ctx.coordinator.sync()
        const error = { code: "preview.config-invalid" } as const
        ctx.coordinator.hostError(ctx.host, error)
        ctx.host.pending[0]!.deferred.resolve({ ok: false, error: error as never })
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "stale", confirmedMode: "working", error: { code: "preview.config-invalid" } })
        ctx.setStructural("s0")
        ctx.coordinator.sync()
        expect(ctx.snapshot().status).toBe("submitting")
        expect(ctx.host.calls.submit).toEqual([{ path: "/preview" }, { path: "/preview" }])
        ctx.host.pending[1]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", confirmedMode: "working", error: null })
        expect(ctx.host.calls.submit).toHaveLength(2)
        ctx.coordinator.sync()
        expect(ctx.host.calls.submit).toHaveLength(2)
      },
    },
    {
      name: "Published to Working error page resynchronises the working draft once after undo (round 6 item 3)",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.requestTarget("published")
        ctx.host.pending[0]!.deferred.resolve(success)
        await flush()
        ctx.setStructural("s1")
        ctx.coordinator.sync()
        expect(ctx.host.calls.submit).toHaveLength(0)
        ctx.coordinator.requestTarget("working")
        ctx.host.setDisplayedPath("/preview")
        const error = { code: "preview.config-invalid" } as const
        ctx.coordinator.hostError(ctx.host, error)
        ctx.host.pending[1]!.deferred.resolve({ ok: false, error: error as never })
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "stale", desiredMode: "working", confirmedMode: "working", error: { code: "preview.config-invalid" } })
        ctx.setStructural("s0")
        ctx.coordinator.sync()
        expect(ctx.snapshot().status).toBe("submitting")
        expect(ctx.host.calls.submit).toEqual([{ path: "/preview" }])
        ctx.host.pending[2]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", confirmedMode: "working", error: null })
        expect(ctx.host.calls.submit).toHaveLength(1)
        ctx.coordinator.sync()
        expect(ctx.host.calls.submit).toHaveLength(1)
      },
    },
    {
      name: "history resync error page resynchronises once on the next edit (round 6 item 3)",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.hostError(ctx.host, historyError)
        const error = { code: "preview.config-invalid" } as const
        ctx.coordinator.hostError(ctx.host, error)
        ctx.host.pending[0]!.deferred.resolve({ ok: false, error: error as never })
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "stale", confirmedMode: "working", error: { code: "preview.config-invalid" } })
        expect(ctx.host.calls.submit).toHaveLength(1)
        ctx.coordinator.updateVisual({ theme: "dark", motion: "full", variables: {}, rangeControls: {} } as unknown as PreviewUpdate)
        expect(ctx.snapshot().status).toBe("submitting")
        expect(ctx.host.calls.submit).toEqual([{ path: "/preview" }, { path: "/preview" }])
        ctx.host.pending[1]!.deferred.resolve(success)
        await flush()
        expect(ctx.snapshot()).toMatchObject({ status: "ready", confirmedMode: "working", error: null })
        expect(ctx.host.calls.submit).toHaveLength(2)
        ctx.coordinator.updateVisual({ theme: "dark", motion: "full", variables: {}, rangeControls: {} } as unknown as PreviewUpdate)
        expect(ctx.host.calls.submit).toHaveLength(2)
      },
    },
    {
      name: "focus callback runs only for the current host and only outside pending operations",
      run: async () => {
        const ctx = setup()
        ctx.coordinator.attachHost(ctx.host, binding)
        ctx.coordinator.hostFocusEditor(ctx.host)
        expect(ctx.focusCount()).toBe(0)
        ctx.coordinator.hostReady(ctx.host)
        ctx.coordinator.hostFocusEditor(ctx.host)
        ctx.coordinator.requestTarget("published")
        ctx.coordinator.hostFocusEditor(ctx.host)
        expect(ctx.focusCount()).toBe(1)
      },
    },
  ]

  for (const row of table) it(row.name, row.run)
})
