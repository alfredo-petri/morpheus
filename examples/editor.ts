import assert from "node:assert/strict"
import { referenceManifest, type DesignConfig, type HostCapabilities } from "@alfredo-petri/morpheus/core"
import { createDesignPublication, createInMemoryDesignRepository } from "@alfredo-petri/morpheus/publication"
import { createEditorSession, type ConfirmationSummary } from "@alfredo-petri/morpheus/editor"

const context = { organization: "example-org", surface: "public" } as const

const capabilities: HostCapabilities = {
  sections: [{ id: "intro", type: "hero" }, { id: "notes", type: "articles" }, { id: "work", type: "projects" }],
  renderers: { hero: ["typographic", "showcase"], articles: ["list", "cards"], projects: ["list", "grid", "bento"] },
  fonts: { editorial: { heading: ["Fraunces", "serif"], body: ["Inter", "sans-serif"] } },
}

const config: DesignConfig = {
  schemaVersion: 1,
  context,
  identity: { brand: { l: 0.55, c: 0.15, h: 220 }, contrast: "standard", fonts: "editorial", space: 4, radius: 6, motion: 200 },
  activePattern: "editorial",
  patterns: { editorial: "1.0.0", product: "1.0.0" },
  preferences: { editorial: { controls: { readingWidth: 72 } } },
}

// The host supplies trusted context, authorization, time and storage.
const policy = { authorize: async () => ({ allowed: true }) }
const clock = { now: () => new Date("2026-12-23T12:00:00.000Z") }
const repository = createInMemoryDesignRepository()
const manifest = referenceManifest
const publication = createDesignPublication({
  repository,
  policy,
  clock,
  events: { deliver: async () => {} },
  manifest,
})

const session = await createEditorSession({
  publication,
  policy,
  clock,
  context,
  actor: "editor",
  sessionId: "tab-1",
  capabilities,
  manifest,
  preferences: { host: { theme: "system", previewWidths: [360, 768, 1280] } },
  tools: { sensitive: { publish: true } },
  initialConfig: config,
})

const options = await session.execute("design.options", {})
assert.ok(options.ok)
const edited = await session.execute("design.setControl", { control: "readingWidth", value: 70 })
if (!edited.ok || edited.command !== "design.setControl") throw new Error("expected setControl success")
assert.ok(edited.value.dirty)
const undone = await session.execute("design.undo", {})
assert.ok(undone.ok)
const saved = await session.execute("design.save", {})
assert.ok(saved.ok)

// Publishing is sensitive: the first call returns a state-bound challenge, the second confirms it.
const challenge = await session.execute("design.publish", {})
assert.equal(challenge.ok, false)
const error = challenge.ok ? null : challenge.error as { code: string; confirmation?: string; summary?: ConfirmationSummary }
assert.equal(error?.code, "editor.confirmation-required")
assert.ok(error?.confirmation)
assert.equal(error?.summary?.command, "design.publish")
const published = await session.execute("design.publish", {}, { confirmation: error!.confirmation! })
assert.ok(published.ok)
assert.equal(session.state().head, 1)
const snapshot = session.state()
assert.equal(snapshot.published?.revision, 1)
console.log(`editor example: published revision ${snapshot.published?.revision} with confirmation`)
