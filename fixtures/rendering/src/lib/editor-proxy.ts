// Browser side of the reference host proxy. The EditorSession and every credential live on the
// server; this object only forwards operations with a monotonic snapshot sequence per tab.
import type {
  CommandEnvelope, EditorSession, EditorSessionListener, ExecuteResult, LeaveRequest, LeaveResult,
  PreferencesResult, ResolvedEditorPreferences, ToolCatalog, ToolCatalogEntry, UserPreferencePatch,
} from "@alfredo-petri/morpheus/editor"
import type { EditorState } from "@alfredo-petri/morpheus/editor"
import type { DesignManifest } from "@alfredo-petri/morpheus/core"

export interface EditorProxyConfig {
  readonly endpoint: string
  readonly eventsEndpoint: string
  /** Reference of this tab's server session; sent apart from the secret tab identifier. */
  readonly sessionRef: string
  /** Opaque CSPRNG tab identifier issued by the server. */
  readonly tabId: string
  readonly csrf: string
  readonly localStorageKey?: string
}

interface SnapshotEnvelope {
  readonly sequence: number
  readonly state: EditorState
  readonly preferences: ResolvedEditorPreferences
  readonly manifest?: DesignManifest
  readonly toolCatalog: { readonly entries: readonly ToolCatalogEntry[] }
}

interface ProxyResult {
  readonly ok: boolean
  readonly result?: unknown
  readonly envelope?: SnapshotEnvelope
}

function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const item of Object.values(value as Record<string, unknown>)) freeze(item)
  }
  return value
}

function catalogOf(entries: readonly ToolCatalogEntry[]): ToolCatalog {
  const frozen = Object.freeze([...entries])
  return Object.freeze({
    entries: frozen,
    has: (name: string) => frozen.some(entry => entry.name === name),
  }) as ToolCatalog
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** Host proxy of one browser tab: no state copy can diverge because every snapshot comes from the server. */
export class EditorProxy implements EditorSession {
  private current: {
    sequence: number
    state: EditorState
    preferences: ResolvedEditorPreferences
    manifest?: DesignManifest
    toolCatalog: ToolCatalog
  }
  private readonly listeners = new Set<EditorSessionListener>()
  private abort: AbortController | null = null
  private closed = false
  private readonly config: EditorProxyConfig

  private constructor(config: EditorProxyConfig, envelope: SnapshotEnvelope) {
    this.config = config
    this.current = {
      sequence: envelope.sequence,
      state: freeze(envelope.state),
      preferences: freeze(envelope.preferences),
      ...(envelope.manifest === undefined ? {} : { manifest: freeze(envelope.manifest) }),
      toolCatalog: catalogOf(envelope.toolCatalog.entries),
    }
    this.startEvents()
  }

  private headers(): Record<string, string> {
    return {
      "content-type": "application/json",
      "x-morpheus-session-ref": this.config.sessionRef,
      "x-morpheus-tab-id": this.config.tabId,
      "x-morpheus-csrf": this.config.csrf,
    }
  }

  static async connect(config: EditorProxyConfig): Promise<EditorProxy> {
    const response = await fetch(config.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-morpheus-session-ref": config.sessionRef,
        "x-morpheus-tab-id": config.tabId,
        "x-morpheus-csrf": config.csrf,
      },
      body: JSON.stringify({ op: "snapshot", args: {} }),
      credentials: "same-origin",
    })
    if (!response.ok) throw new Error("editor proxy unavailable")
    const payload = await response.json() as ProxyResult
    if (!payload.envelope) throw new Error("editor proxy has no snapshot")
    return new EditorProxy(config, payload.envelope)
  }

  private apply(envelope: SnapshotEnvelope | undefined): void {
    if (!envelope || this.closed) return
    if (envelope.sequence <= this.current.sequence) return
    const state = freeze(envelope.state)
    const preferences = freeze(envelope.preferences)
    const toolCatalog = catalogOf(freeze(envelope.toolCatalog.entries))
    const manifest = envelope.manifest === undefined ? this.current.manifest : freeze(envelope.manifest)
    this.current = { sequence: envelope.sequence, state, preferences, ...(manifest === undefined ? {} : { manifest }), toolCatalog }
    for (const listener of [...this.listeners]) {
      try {
        listener({ state, preferences })
      } catch {
        // A listener failure never breaks the transport.
      }
    }
  }

  private startEvents(): void {
    if (typeof fetch !== "function" || this.closed) return
    const controller = new AbortController()
    this.abort = controller
    void (async () => {
      try {
        const response = await fetch(this.config.eventsEndpoint, { method: "GET", headers: this.headers(), credentials: "same-origin", signal: controller.signal })
        if (!response.ok || !response.body) return
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""
        while (!this.closed) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let boundary = buffer.indexOf("\n\n")
          while (boundary >= 0) {
            const chunk = buffer.slice(0, boundary)
            buffer = buffer.slice(boundary + 2)
            boundary = buffer.indexOf("\n\n")
            for (const line of chunk.split("\n")) {
              if (!line.startsWith("data: ")) continue
              try {
                const message = JSON.parse(line.slice(6)) as { envelope?: SnapshotEnvelope }
                this.apply(message.envelope)
              } catch {
                // Malformed server events are ignored.
              }
            }
          }
        }
      } catch {
        // Aborted on disposal or a closed stream.
      }
    })()
  }

  private async call(op: string, args: unknown): Promise<ProxyResult> {
    if (this.closed) return { ok: false, result: { code: "editor.session-expired" } }
    const response = await fetch(this.config.endpoint, {
      method: "POST",
      headers: this.headers(),
      credentials: "same-origin",
      body: JSON.stringify({ op, args }),
    })
    if (!response.ok) throw new Error("editor proxy failed")
    const payload = await response.json() as ProxyResult
    this.apply(payload.envelope)
    return payload
  }

  state(): EditorState {
    return this.current.state
  }

  preferences(): ResolvedEditorPreferences {
    return this.current.preferences
  }

  toolCatalog(): ToolCatalog {
    return this.current.toolCatalog
  }

  get manifest(): DesignManifest | undefined {
    return this.current.manifest
  }

  subscribe(listener: EditorSessionListener): () => void {
    if (this.closed) return () => {}
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async execute(command: string, input: unknown, envelope?: CommandEnvelope): Promise<ExecuteResult> {
    const payload = await this.call("execute", { command, input, envelope })
    return payload.result as ExecuteResult
  }

  async updatePreferences(patch: UserPreferencePatch): Promise<PreferencesResult> {
    const payload = await this.call("updatePreferences", { patch: clone(patch) })
    const result = payload.result as PreferencesResult
    if (result.ok && this.config.localStorageKey && typeof localStorage !== "undefined") {
      try {
        const previous = localStorage.getItem(this.config.localStorageKey)
        const stored = previous ? JSON.parse(previous) as Record<string, unknown> : {}
        localStorage.setItem(this.config.localStorageKey, JSON.stringify({ ...stored, ...clone(patch) }))
      } catch {
        // Storage failures do not change the accepted preference.
      }
    }
    return result
  }

  async updateSystemReducedMotion(reduced: boolean): Promise<PreferencesResult> {
    const payload = await this.call("updateSystemReducedMotion", { reduced })
    return payload.result as PreferencesResult
  }

  async updateInheritedTheme(theme: "light" | "dark" | null): Promise<PreferencesResult> {
    const payload = await this.call("updateInheritedTheme", { theme })
    return payload.result as PreferencesResult
  }

  async requestLeave(request: LeaveRequest): Promise<LeaveResult> {
    const payload = await this.call("requestLeave", { request: clone(request) })
    return payload.result as LeaveResult
  }

  dispose(options?: { readonly confirmation?: string }): Promise<LeaveResult>
  dispose(options: { readonly forced: true; readonly reason: "logout" | "revocation" | "shutdown" }): void
  dispose(options?: { readonly confirmation?: string; readonly forced?: boolean; readonly reason?: "logout" | "revocation" | "shutdown" }): Promise<LeaveResult> | void {
    if (options?.forced === true) {
      // Forced disposal belongs only to the server.
      return
    }
    return this.call("dispose", { confirmation: options?.confirmation }).then(payload => {
      const result = payload.result as LeaveResult
      if (result.status === "allowed" || result.status === "expired") this.close()
      return result
    })
  }

  private close(): void {
    if (this.closed) return
    this.closed = true
    this.listeners.clear()
    this.abort?.abort()
    this.abort = null
  }
}
