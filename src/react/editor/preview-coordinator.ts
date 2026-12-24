import { createContext } from "react"
import type { EditorPreviewBinding, PreviewError, PreviewTarget, PreviewUpdate } from "../../preview/index.ts"
import type { PreviewHost, PreviewSubmitResult } from "../../preview/client.ts"
import { choosePreviewTarget, modeForTarget, type PreviewMode } from "./preview-paths.ts"

/** Explicit states of the editor/preview synchronisation. */
export type PreviewSyncStatus = "loading" | "ready" | "navigating" | "submitting" | "stale" | "closed"

export interface PreviewSyncTarget {
  readonly mode: PreviewMode
  readonly path: string
  readonly target: PreviewTarget
}

export interface PreviewCoordinatorSnapshot {
  readonly status: PreviewSyncStatus
  readonly desiredMode: PreviewMode
  readonly desiredPath: string
  readonly desiredTarget: PreviewTarget
  readonly confirmedMode: PreviewMode | null
  readonly confirmedPath: string | null
  readonly confirmedTarget: PreviewTarget | null
  readonly error: PreviewError | null
  readonly hostId: number
}

export interface PreviewCoordinatorEnvironment {
  /** Structural signature of the current working configuration. */
  readonly structuralSignature: () => string
  /** Signature of the current working locale (a locale change POSTs even on a published target). */
  readonly localeSignature: () => string
  /** Signature of the published revision and preview theme/motion (changes POST on a published target). */
  readonly publishedSignature: () => string
  /** True when the initial draft document must be synchronised automatically (empty or dirty session). */
  readonly needsInitialSubmit: () => boolean
  /** True when the user preference asks to navigate to the published target after the first ready. */
  readonly preferPublishedOnReady: () => boolean
  readonly onFocusEditor: () => void
}

type OperationKind = "navigate" | "submit"
type OperationReason = "target" | "sync" | "resync" | "initial"

interface Operation {
  readonly id: number
  readonly hostId: number
  readonly kind: OperationKind
  readonly reason: OperationReason
  readonly target: PreviewSyncTarget
  readonly signature: string
  readonly localeSignature: string
  readonly publishedSignature: string
  reportedError: PreviewError | null
}

/** Attachment surface consumed by `PreviewFrame` through the internal React context. */
export interface PreviewCoordinatorAttachment {
  attachHost(host: PreviewHost, binding: EditorPreviewBinding): void
  detachHost(host: PreviewHost): void
  hostReady(host: PreviewHost): void
  hostError(host: PreviewHost, error: PreviewError): void
  hostFocusEditor(host: PreviewHost): void
}

const DEFAULT_TARGET: PreviewSyncTarget = {
  mode: "working",
  path: "/",
  target: { kind: "draft" },
}

function targetOf(binding: EditorPreviewBinding, path: string, target: PreviewTarget): PreviewSyncTarget {
  return { mode: modeForTarget(target), path, target }
}

function initialTarget(binding: EditorPreviewBinding | null): PreviewSyncTarget {
  return binding ? targetOf(binding, binding.initial.path, binding.initial.target) : DEFAULT_TARGET
}

function isHistory(error: PreviewError): boolean {
  return error.code === "preview.superseded" && error.reason?.phase === "history"
}

/**
 * Single internal coordinator for DesignEditor, PreviewFrame and PreviewHost. It owns the host
 * identity, the separate desired and confirmed targets, the six explicit states, one pending host
 * operation at a time and discarding of responses or callbacks from older hosts or operations.
 */
export class PreviewCoordinator implements PreviewCoordinatorAttachment {
  private readonly environment: PreviewCoordinatorEnvironment
  private readonly listeners = new Set<() => void>()
  private host: PreviewHost | null = null
  private hostId = 0
  private operationSeq = 0
  private active: Operation | null = null
  private binding: EditorPreviewBinding | null
  private status: PreviewSyncStatus = "loading"
  private desired: PreviewSyncTarget
  private confirmed: PreviewSyncTarget | null = null
  private confirmedSignature: string | null = null
  private confirmedLocale = ""
  private confirmedPublished = ""
  private needsResync = false
  private error: PreviewError | null = null
  private pendingResync = false
  private initialErrorHandled = false
  private latestUpdate: PreviewUpdate | null = null
  private snapshot: PreviewCoordinatorSnapshot

  constructor(options: {
    readonly initialBinding: EditorPreviewBinding | null
    readonly structuralSignature: () => string
    readonly localeSignature?: () => string
    readonly publishedSignature?: () => string
    readonly needsInitialSubmit: () => boolean
    readonly preferPublishedOnReady: () => boolean
    readonly onFocusEditor: () => void
  }) {
    this.environment = {
      structuralSignature: options.structuralSignature,
      localeSignature: options.localeSignature ?? (() => ""),
      publishedSignature: options.publishedSignature ?? (() => ""),
      needsInitialSubmit: options.needsInitialSubmit,
      preferPublishedOnReady: options.preferPublishedOnReady,
      onFocusEditor: options.onFocusEditor,
    }
    this.binding = options.initialBinding
    this.desired = initialTarget(options.initialBinding)
    this.snapshot = this.buildSnapshot()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  readonly getSnapshot = (): PreviewCoordinatorSnapshot => this.snapshot

  private buildSnapshot(): PreviewCoordinatorSnapshot {
    return Object.freeze({
      status: this.status,
      desiredMode: this.desired.mode,
      desiredPath: this.desired.path,
      desiredTarget: this.desired.target,
      confirmedMode: this.confirmed?.mode ?? null,
      confirmedPath: this.confirmed?.path ?? null,
      confirmedTarget: this.confirmed?.target ?? null,
      error: this.error,
      hostId: this.hostId,
    })
  }

  private notify(): void {
    const next = this.buildSnapshot()
    if (next.status === this.snapshot.status && next.desiredMode === this.snapshot.desiredMode && next.desiredPath === this.snapshot.desiredPath
      && next.desiredTarget === this.snapshot.desiredTarget && next.confirmedMode === this.snapshot.confirmedMode
      && next.confirmedPath === this.snapshot.confirmedPath && next.confirmedTarget === this.snapshot.confirmedTarget
      && next.error === this.snapshot.error && next.hostId === this.snapshot.hostId) {
      return
    }
    this.snapshot = next
    for (const listener of [...this.listeners]) {
      try { listener() } catch { /* a listener failure never breaks the coordinator */ }
    }
  }

  attachHost(host: PreviewHost, binding: EditorPreviewBinding): void {
    this.operationSeq++
    this.active = null
    this.host = host
    this.hostId++
    this.binding = binding
    this.status = "loading"
    this.desired = initialTarget(binding)
    this.confirmed = null
    this.confirmedSignature = null
    this.confirmedLocale = ""
    this.confirmedPublished = ""
    this.needsResync = false
    this.error = null
    this.pendingResync = false
    this.initialErrorHandled = false
    if (this.latestUpdate) {
      try { host.update(this.latestUpdate) } catch { /* an invalid stored visual update never breaks attach */ }
    }
    this.notify()
  }

  detachHost(host: PreviewHost): void {
    if (host !== this.host) return
    this.operationSeq++
    this.active = null
    this.host = null
    this.hostId++
    this.status = "closed"
    this.confirmed = null
    this.confirmedSignature = null
    this.confirmedLocale = ""
    this.confirmedPublished = ""
    this.needsResync = false
    this.error = null
    this.pendingResync = false
    this.notify()
  }

  updateVisual(update: PreviewUpdate | null): void {
    if (update === null) return
    this.latestUpdate = update
    if (this.host && this.status !== "closed") {
      try { this.host.update(update) } catch { /* PreviewHost keeps the last valid update */ }
      if (this.needsResync && this.status !== "loading" && !this.active) this.reconcile()
    }
  }

  hostReady(host: PreviewHost): void {
    if (host !== this.host || this.status === "closed") return
    // A ready callback of an accepted submission only accompanies the operation Promise; that Promise
    // owns the state transition. A ready without an active operation is the initial load or a reload.
    if (this.active) return
    if (this.needsResync) return
    if (this.status === "loading" || this.confirmed === null) {
      const binding = this.binding
      if (!binding) return
      const initial = targetOf(binding, binding.initial.path, binding.initial.target)
      this.confirmed = initial
      this.confirmedLocale = this.environment.localeSignature()
      this.confirmedPublished = this.environment.publishedSignature()
      this.error = null
      this.status = "ready"
      const canSync = initial.target.kind === "draft"
        && binding.routeTargets[`POST ${initial.path}`]?.kind === "draft"
        && this.environment.needsInitialSubmit()
      this.confirmedSignature = canSync ? null : this.environment.structuralSignature()
      if (this.environment.preferPublishedOnReady() && initial.target.kind === "draft") {
        const published = choosePreviewTarget(binding, "published", initial.path)
        if (published) this.desired = targetOf(binding, published.path, published.target)
      }
      this.notify()
      this.reconcile()
      return
    }
    // The bound document answered ready again without a coordinated operation (iframe reload).
    this.error = null
    this.status = "ready"
    this.notify()
    this.reconcile()
  }

  hostError(host: PreviewHost, error: PreviewError): void {
    if (host !== this.host || this.status === "closed") return
    if (isHistory(error)) {
      if (this.active) {
        if (this.active.kind === "submit" && this.active.reason === "resync") return
        this.pendingResync = true
        return
      }
      if (!this.confirmed || !this.binding) {
        this.error = error
        this.status = "stale"
        this.notify()
        return
      }
      this.beginResync()
      return
    }
    if (this.active) {
      // The host reports an error page during a submission before its Promise settles; keep it on
      // the operation so the Promise outcome decides the final target and state.
      if (this.active.reportedError === null) this.active.reportedError = error
      return
    }
    if (error.code === "preview.draft-not-found" && this.binding && this.confirmed === null && !this.initialErrorHandled) {
      this.initialErrorHandled = true
      const binding = this.binding
      const initial = targetOf(binding, binding.initial.path, binding.initial.target)
      this.confirmed = initial
      this.confirmedLocale = this.environment.localeSignature()
      this.confirmedPublished = this.environment.publishedSignature()
      const canSubmit = initial.target.kind === "draft"
        && binding.routeTargets[`POST ${initial.path}`]?.kind === "draft"
        && this.environment.needsInitialSubmit()
      if (canSubmit) {
        this.confirmedSignature = null
        this.error = null
        this.startOperation("submit", initial, "initial")
        return
      }
      this.desired = initial
      this.confirmedSignature = null
      this.error = error
      this.status = "stale"
      this.notify()
      return
    }
    if (this.status === "loading" && this.confirmed === null && this.binding) {
      const initial = targetOf(this.binding, this.binding.initial.path, this.binding.initial.target)
      this.confirmed = initial
      this.confirmedLocale = this.environment.localeSignature()
      this.confirmedPublished = this.environment.publishedSignature()
      this.desired = initial
      this.confirmedSignature = null
    }
    this.error = error
    this.status = "stale"
    this.notify()
  }

  hostFocusEditor(host: PreviewHost): void {
    if (host !== this.host || this.status === "loading" || this.status === "closed" || this.active) return
    this.environment.onFocusEditor()
  }

  requestTarget(value: string): boolean {
    if (!this.binding || (value !== "working" && value !== "published")) return false
    if (this.status === "closed") return false
    const mode = value as PreviewMode
    const currentPath = this.confirmed?.path ?? this.binding.initial.path
    const choice = choosePreviewTarget(this.binding, mode, currentPath)
    if (!choice) {
      this.error = { code: "preview.config-invalid", reason: { reason: "missing-target" } }
      this.notify()
      return false
    }
    this.desired = targetOf(this.binding, choice.path, choice.target)
    this.error = null
    this.notify()
    if (this.host && this.status !== "loading") this.reconcile()
    return true
  }

  /** Called when the working configuration changes; submits structural changes serially. */
  sync(): void {
    this.reconcile()
  }

  private reconcile(): void {
    if (!this.host || !this.binding || this.active || this.status === "closed" || this.status === "loading") return
    if (!this.confirmed) return
    if (this.pendingResync) {
      this.beginResync()
      return
    }
    const confirmed = this.confirmed
    const desiredChoice = choosePreviewTarget(this.binding, this.desired.mode, confirmed.path)
    if (!desiredChoice) {
      this.desired = confirmed
      this.error = { code: "preview.config-invalid", reason: { reason: "missing-target" } }
      this.notify()
      return
    }
    const desired = targetOf(this.binding, desiredChoice.path, desiredChoice.target)
    const aligned = desired.mode === confirmed.mode && desired.path === confirmed.path && desired.target.kind === confirmed.target.kind
    if (!aligned) {
      this.startOperation("navigate", desired, "target")
      return
    }
    this.desired = desired
    const locale = this.environment.localeSignature()
    const published = this.environment.publishedSignature()
    const postTarget = this.binding.routeTargets[`POST ${confirmed.path}`]
    if (this.needsResync) {
      if (postTarget && postTarget.kind === confirmed.target.kind) {
        this.startOperation("submit", confirmed, "sync")
        return
      }
    }
    if (confirmed.target.kind === "draft" && postTarget?.kind === "draft") {
      const signature = this.environment.structuralSignature()
      if (signature !== this.confirmedSignature || locale !== this.confirmedLocale) {
        this.startOperation("submit", confirmed, "sync")
        return
      }
    } else if (confirmed.target.kind === "published" && postTarget?.kind === "published"
      && (locale !== this.confirmedLocale || published !== this.confirmedPublished)) {
      this.startOperation("submit", confirmed, "sync")
      return
    }
  }

  private beginResync(): void {
    this.pendingResync = false
    if (!this.host || !this.binding || !this.confirmed || this.active) {
      if (this.active) this.pendingResync = true
      return
    }
    if (!this.binding.routeTargets[`POST ${this.confirmed.path}`]) {
      this.error = { code: "preview.superseded", reason: { phase: "history" } }
      this.status = "stale"
      this.notify()
      return
    }
    this.startOperation("submit", this.confirmed, "resync")
  }

  private isCurrent(operation: Operation): boolean {
    return this.active === operation && this.host !== null && this.hostId === operation.hostId
  }

  private startOperation(kind: OperationKind, target: PreviewSyncTarget, reason: OperationReason): void {
    const host = this.host
    if (!host || this.active) return
    const operation: Operation = {
      id: ++this.operationSeq,
      hostId: this.hostId,
      kind,
      reason,
      target,
      signature: this.environment.structuralSignature(),
      localeSignature: this.environment.localeSignature(),
      publishedSignature: this.environment.publishedSignature(),
      reportedError: null,
    }
    this.active = operation
    this.status = kind === "navigate" ? "navigating" : "submitting"
    this.error = null
    this.notify()
    let pending: Promise<PreviewSubmitResult>
    try {
      pending = kind === "navigate" ? host.navigate({ path: target.path }) : host.submitStructural()
    } catch {
      pending = Promise.resolve({ ok: false, error: { code: "preview.timeout", reason: { phase: "initial" } } })
    }
    void pending.then(result => {
      this.finishOperation(operation, result)
    }).catch(() => {
      this.finishOperation(operation, { ok: false, error: { code: "preview.timeout" } })
    })
  }

  private finishOperation(operation: Operation, result: PreviewSubmitResult): void {
    if (!this.isCurrent(operation)) return
    this.active = null
    if (!result.ok) {
      this.failOperation(operation, result.error)
      return
    }
    if (operation.kind === "navigate") {
      this.confirmed = operation.target
      this.confirmedSignature = operation.signature
    } else if (operation.target.target.kind === "draft") {
      // A draft submission rendered the working configuration; a published submission only changed locale.
      this.confirmedSignature = operation.signature
    }
    this.confirmedLocale = operation.localeSignature
    this.confirmedPublished = operation.publishedSignature
    this.needsResync = false
    this.error = null
    this.status = "ready"
    this.notify()
    if (this.pendingResync) {
      this.beginResync()
      return
    }
    this.reconcile()
  }

  private failOperation(operation: Operation, error: PreviewError): void {
    const reported = operation.reportedError
    const lost = reported === null && error.code === "preview.timeout"
    if (reported !== null || operation.reason === "resync" || operation.reason === "initial") {
      if (reported !== null) this.confirmed = operation.target
      if (reported !== null || lost || operation.reason === "resync") this.needsResync = this.confirmed !== null
      this.desired = this.confirmed ?? operation.target
      this.error = reported ?? error
      this.status = "stale"
    } else if (lost) {
      this.error = error
      if (this.confirmed) this.desired = this.confirmed
      this.needsResync = this.confirmed !== null
      this.status = "stale"
    } else {
      this.error = error
      if (this.confirmed) this.desired = this.confirmed
      this.status = this.confirmed ? "ready" : "stale"
    }
    this.notify()
    if (this.pendingResync) {
      this.beginResync()
    }
  }
}

/** Internal context shared with PreviewFrame; never a public editor prop or export. */
export const PreviewCoordinatorContext = createContext<PreviewCoordinatorAttachment | null>(null)
