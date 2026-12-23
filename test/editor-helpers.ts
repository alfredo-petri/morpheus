import { createDesignPublication, createInMemoryDesignRepository } from "../src/publication/index.ts"
import { referenceManifest } from "../src/core/index.ts"
import type { DesignConfig, DesignManifest, PresetRegistry, MigrationRegistry } from "../src/core/index.ts"
import type { Clock, DesignPublication, DesignRepository, DesignRevisionPublished, PublicationAction, PublicationPolicy } from "../src/publication/index.ts"
import { createEditorSession } from "../src/editor/index.ts"
import type { EditorSessionPorts, EditorSession, EditorPreferenceKey, HostManifestLabels } from "../src/editor/index.ts"
import { capabilities, context, profiles } from "./fixtures.ts"

export interface FakeClock extends Clock {
  advance(ms: number): void
  set(iso: string): void
}

export function fakeClock(initial = "2026-12-21T12:00:00.000Z"): FakeClock {
  let time = Date.parse(initial)
  return {
    now: () => new Date(time),
    advance: (ms: number) => { time += ms },
    set: (iso: string) => { time = Date.parse(iso) },
  }
}

export function allowPolicy(deny: readonly PublicationAction[] = []): PublicationPolicy & { calls: PublicationAction[] } {
  const calls: PublicationAction[] = []
  return {
    calls,
    authorize: async ({ action }) => {
      calls.push(action)
      return { allowed: !deny.includes(action) }
    },
  }
}

export interface SpyRepository {
  readonly repository: DesignRepository
  readonly calls: string[]
}

export function spyRepository(base: DesignRepository = createInMemoryDesignRepository()): SpyRepository {
  const calls: string[] = []
  const repository = Object.fromEntries(Object.entries(base).map(([name, method]) => [
    name,
    async (...args: unknown[]) => {
      calls.push(name)
      return (method as (...values: unknown[]) => Promise<unknown>)(...args)
    },
  ])) as unknown as DesignRepository
  return { repository, calls }
}

export interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

export function stubPublication(overrides: Partial<DesignPublication> = {}): DesignPublication {
  const unexpected = (name: string) => async () => { throw new Error(`unexpected publication.${name}`) }
  const defaults: Record<string, unknown> = {
    published: unexpected("published"),
    revision: unexpected("revision"),
    revisions: unexpected("revisions"),
    draft: unexpected("draft"),
    saveDraft: unexpected("saveDraft"),
    applyPreset: unexpected("applyPreset"),
    publish: unexpected("publish"),
    restore: unexpected("restore"),
    compare: unexpected("compare"),
    relayEvents: unexpected("relayEvents"),
  }
  return { ...defaults, ...overrides } as unknown as DesignPublication
}

export interface EditorHarness {
  readonly session: EditorSession
  readonly repository: DesignRepository
  readonly clock: FakeClock
  readonly policy: PublicationPolicy & { calls: PublicationAction[] }
  readonly publication: DesignPublication
  readonly events: DesignRevisionPublished[]
  readonly manifest: DesignManifest
}

export interface MakeEditorOptions {
  readonly repository?: DesignRepository
  readonly policy?: PublicationPolicy
  readonly clock?: FakeClock
  readonly manifest?: DesignManifest
  readonly presets?: PresetRegistry
  readonly migrations?: MigrationRegistry
  readonly preferences?: EditorSessionPorts["preferences"]
  readonly tools?: EditorSessionPorts["tools"]
  readonly confirmation?: EditorSessionPorts["confirmation"]
  readonly initialConfig?: unknown
  readonly telemetry?: EditorSessionPorts["telemetry"]
  readonly labels?: HostManifestLabels
  readonly capabilities?: EditorSessionPorts["capabilities"]
  readonly actor?: string
  readonly sessionId?: string
}

export async function makeEditor(options: MakeEditorOptions = {}): Promise<EditorHarness> {
  const repository = options.repository ?? createInMemoryDesignRepository()
  const clock = options.clock ?? fakeClock()
  const policy = (options.policy ?? allowPolicy()) as PublicationPolicy & { calls?: PublicationAction[] }
  const manifest = options.manifest ?? referenceManifest
  const presets = options.presets ?? { presets: [] }
  const events: DesignRevisionPublished[] = []
  const publication = createDesignPublication({
    repository,
    policy,
    clock,
    events: { deliver: async event => { events.push(event) } },
    manifest,
    presets,
  })
  const session = await createEditorSession({
    publication,
    policy,
    clock,
    context,
    actor: options.actor ?? "ana",
    sessionId: options.sessionId ?? "tab-1",
    capabilities: options.capabilities ?? capabilities,
    manifest,
    presets,
    ...(options.migrations === undefined ? {} : { migrations: options.migrations }),
    ...(options.labels === undefined ? {} : { labels: options.labels }),
    ...(options.preferences === undefined ? {} : { preferences: options.preferences }),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    ...(options.confirmation === undefined ? {} : { confirmation: options.confirmation }),
    ...(options.initialConfig === undefined ? {} : { initialConfig: options.initialConfig }),
    ...(options.telemetry === undefined ? {} : { telemetry: options.telemetry }),
  })
  return {
    session,
    repository,
    clock,
    policy: policy as PublicationPolicy & { calls: PublicationAction[] },
    publication,
    events,
    manifest,
  }
}

export async function seedPublished(config: DesignConfig = profiles): Promise<{ repository: DesignRepository; service: DesignPublication }> {
  const repository = createInMemoryDesignRepository()
  const service = createDesignPublication({
    repository,
    policy: allowPolicy(),
    clock: fakeClock(),
    events: { deliver: async () => {} },
    manifest: referenceManifest,
  })
  const saved = await service.saveDraft({ context, actor: "ana", config, expectedDraftVersion: null })
  if (!saved.ok) throw new Error(JSON.stringify(saved.error))
  const published = await service.publish({ context, actor: "ana", capabilities, expectedHead: null, expectedDraftVersion: saved.value.draftVersion })
  if (!published.ok) throw new Error(JSON.stringify(published.error))
  return { repository, service }
}

export async function seedDraft(config: DesignConfig = profiles, repository: DesignRepository = createInMemoryDesignRepository()): Promise<DesignRepository> {
  const service = createDesignPublication({
    repository,
    policy: allowPolicy(),
    clock: fakeClock(),
    events: { deliver: async () => {} },
    manifest: referenceManifest,
  })
  const saved = await service.saveDraft({ context, actor: "ana", config, expectedDraftVersion: null })
  if (!saved.ok) throw new Error(JSON.stringify(saved.error))
  return repository
}

export const samplePresets: PresetRegistry = {
  presets: [{
    id: "editorial-focus",
    version: "1.0.0",
    pattern: "editorial",
    patternVersion: "1.0.0",
    activate: true,
    controls: { readingWidth: 72, motion: "none" },
  }],
}

export function preferences(overrides: Partial<NonNullable<EditorSessionPorts["preferences"]>> = {}): NonNullable<EditorSessionPorts["preferences"]> {
  return { host: {}, ...overrides }
}

export const locked = (keys: EditorPreferenceKey[]): EditorPreferenceKey[] => keys
