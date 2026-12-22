import assert from "node:assert/strict"
import { referenceManifest, type DesignConfig, type HostCapabilities } from "@alfredo-petri/morpheus/core"
import {
  createDesignPublication,
  createInMemoryDesignRepository,
  type DesignRevisionPublished,
  type PublicationPolicy,
} from "@alfredo-petri/morpheus/publication"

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

// Your session decides who may do what; the site reads published revisions only.
const policy: PublicationPolicy = {
  authorize: async ({ action, actor }) => ({ allowed: actor === "editor" || action === "published.read" }),
}
const delivered: DesignRevisionPublished[] = []
const publication = createDesignPublication({
  repository: createInMemoryDesignRepository(), // replace with your durable adapter
  policy,
  clock: { now: () => new Date() },
  events: { deliver: async event => { delivered.push(event) } },
  manifest: referenceManifest,
})
const editor = { context, actor: "editor" }

const draft = await publication.saveDraft({ ...editor, config, expectedDraftVersion: null })
assert.ok(draft.ok)
const first = await publication.publish({ ...editor, capabilities, expectedHead: null, expectedDraftVersion: draft.value.draftVersion })
assert.ok(first.ok && first.value.delivery === "delivered")

// Publishing closes the draft at the next version. A session that read the old state gets a conflict.
const product = await publication.saveDraft({ ...editor, config: { ...config, activePattern: "product" }, expectedDraftVersion: 2 })
assert.ok(product.ok)
const stale = await publication.publish({ ...editor, capabilities, expectedHead: null, expectedDraftVersion: 2 })
assert.equal(stale.ok ? "published" : stale.error.code, "publication.conflict")
const second = await publication.publish({ ...editor, capabilities, expectedHead: 1, expectedDraftVersion: 3 })
assert.ok(second.ok && second.value.revision.number === 2)

// Restoring revision 1 creates a draft; publishing it appends revision 3.
const restored = await publication.restore({ ...editor, revision: 1, expectedDraftVersion: 4 })
assert.ok(restored.ok && restored.value.restoredFrom === 1)
const third = await publication.publish({ ...editor, capabilities, expectedHead: 2, expectedDraftVersion: 5 })
assert.ok(third.ok && third.value.revision.restoredFrom === 1)

const site = await publication.published({ context, actor: "visitor" })
assert.ok(site.ok && site.value?.config.activePattern === "editorial")
const denied = await publication.draft({ context, actor: "visitor" })
assert.equal(denied.ok ? "read" : denied.error.code, "publication.unauthorized")
console.log(delivered.map(event => `${event.type} ${event.organization}/${event.surface} #${event.revision}`).join("\n"))
