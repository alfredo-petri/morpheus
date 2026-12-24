import type { Browser, BrowserContext, BrowserContextOptions, Frame, Page } from "@playwright/test"
import { expect, test } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { mkdirSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { referenceManifest, resolveDesign } from "@alfredo-petri/morpheus/core"
import type { DesignConfig } from "@alfredo-petri/morpheus/core"
import { createEditorSession } from "@alfredo-petri/morpheus/editor"
import { createDesignPublication, createInMemoryDesignRepository } from "@alfredo-petri/morpheus/publication"
import { DesignEditor } from "@alfredo-petri/morpheus/react/editor"
import type { EditorPreviewBinding } from "@alfredo-petri/morpheus/react/editor"
import { capabilities, config as baseConfig } from "../src/lib/design.ts"
import { createHost, context as designContext, draft as hostDraft, published, type Host, type HostOptions } from "../preview/host.ts"
import { startOrigins } from "../preview/origins.ts"

interface Opened {
  readonly host: Host
  readonly context: BrowserContext
  readonly page: Page
  signIn(page?: Page, query?: string): Promise<void>
}

async function withHost(browser: Browser, options: HostOptions & { context?: BrowserContextOptions; viewport?: { width: number; height: number } }, run: (opened: Opened) => Promise<void>) {
  const { context: contextOptions, viewport, ...hostOptions } = options
  const host = await createHost(hostOptions)
  const origins = await startOrigins(host.handlers)
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    proxy: { server: origins.proxy },
    ...(viewport === undefined ? {} : { viewport }),
    ...contextOptions,
  })
  try {
    const page = await context.newPage()
    const signIn = async (target: Page = page, query = "") => {
      void target
      // Establish both host-only cookies through the request context so the editor page is the only
      // top-level history entry; Browser Back then traverses the iframe history in every engine.
      const first = await context.request.post(`${host.editorOrigin}/login${query}`, {
        headers: { origin: host.editorOrigin }, maxRedirects: 0, failOnStatusCode: false,
      })
      const location = first.headers().location
      if (!location) throw new Error("login did not redirect")
      const second = await context.request.get(location, { maxRedirects: 0, failOnStatusCode: false })
      if (second.status() >= 400) throw new Error(`preview session failed with ${second.status()}`)
    }
    await run({ host, context, page, signIn })
  } finally {
    await context.close()
    await origins.close()
  }
}

function colors(config: DesignConfig) {
  const result = resolveDesign({ context: designContext, capabilities, manifest: referenceManifest, config })
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  const palette = result.value.tokens.color
  const rgb = (hex: string) => `rgb(${[1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16)).join(", ")})`
  return { light: rgb(palette.light.background.$value.hex), dark: rgb(palette.dark.background.$value.hex) }
}

const editorRoot = (page: Page) => page.locator('[class^="morpheus-editor-"]').first()

async function openEditor(page: Page, host: Host, query = "lang=en&theme=light") {
  await page.goto(`${host.editorOrigin}/editor-app?${query}`)
  await page.waitForFunction(() => "__editorHarness" in window)
  await expect(page.locator("h1")).toContainText(/Design editor|Editor de design/)
  await expect(page.locator("iframe")).toBeAttached()
  await expect(frameOf(page).locator("[data-section]").first()).toBeAttached()
  await expect(page.locator('[data-preview-status="ready"], [data-preview-status="stale"]')).toBeAttached({ timeout: 10_000 })
}

const frameOf = (page: Page): Frame => {
  const frame = page.frames().find(candidate => candidate !== page.mainFrame())
  if (!frame) throw new Error("preview iframe is not mounted")
  return frame
}

async function focusByTab(page: Page, predicate: () => boolean, max = 80): Promise<boolean> {
  for (let index = 0; index < max; index++) {
    await page.keyboard.press("Tab")
    if (await page.evaluate(predicate)) return true
  }
  return false
}

async function proxyConfig(page: Page) {
  return await page.evaluate(() => window.__editorHarness!.proxyConfig)
}

async function rpc(page: Page, headers: Record<string, string>, body: unknown) {
  return await page.evaluate(async ({ headers, body }) => {
    const response = await fetch("/editor/rpc", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      credentials: "same-origin",
    })
    return { status: response.status, json: await response.json() }
  }, { headers, body })
}

const ownHeaders = (config: Awaited<ReturnType<typeof proxyConfig>>) => ({
  "x-morpheus-session-ref": config.sessionRef,
  "x-morpheus-tab-id": config.tabId,
  "x-morpheus-csrf": config.csrf,
})

async function alignment(page: Page) {
  const publishedChecked = await page.getByRole("group", { name: "Preview target" }).getByLabel("Published").isChecked()
  const state = await page.evaluate(() => {
    const current = window.__editorHarness!.proxy.state()
    const active = current.config?.activePattern
    const variant = active === "product"
      ? (current.config?.preferences.product?.sections?.work?.variant ?? "grid")
      : "list"
    return { variant, active, previewEffects: current.config?.preferences.product?.controls?.previewEffects ?? null }
  })
  let frameInfo: { readonly path: string; readonly variant: string | null } | null = null
  try {
    const frame = frameOf(page)
    frameInfo = await frame.evaluate(() => ({
      path: location.pathname,
      variant: document.querySelector('[data-section="work"]')?.getAttribute("data-variant") ?? null,
    }))
  } catch {
    frameInfo = null
  }
  const target = publishedChecked ? "published" : "working"
  const expectedPath = target === "published" ? "/published" : "/preview"
  const expectedVariant = target === "published" ? "list" : state.variant
  return {
    aligned: frameInfo !== null && frameInfo.path === expectedPath && frameInfo.variant === expectedVariant,
    target, frameInfo, state, expectedVariant,
  }
}

async function expectAligned(page: Page, message = "") {
  await expect.poll(async () => {
    const ready = await page.locator('[data-preview-status="ready"]').count()
    return ready > 0 && (await alignment(page)).aligned
  }, { timeout: 10_000, message }).toBe(true)
  await page.waitForTimeout(350)
  const final = await alignment(page)
  expect(final.aligned, `${message} ${JSON.stringify(final)}`).toBe(true)
  return final
}

async function previewPostsOf(host: Host) {
  return host.previewRequests().filter(request => request.method === "POST")
}

async function frameBack(page: Page) {
  const engine = page.context().browser()?.browserType().name()
  if (engine === "webkit") {
    // WebKit traverses the joint session history from the top-level window.
    await page.evaluate(() => { window.history.back() })
    return
  }
  // Chromium/Firefox traverse the preview iframe history directly without touching top-level history.
  const frame = frameOf(page)
  await frame.evaluate(() => { setTimeout(() => window.history.back(), 0) }).catch(() => undefined)
}


test("editor keyboard flow, blocked values with reasons, one command per gesture and focus return (C14, C17)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host)
    const root = editorRoot(page)
    await expect(root).toHaveAttribute("lang", "en")
    await expect(frameOf(page).locator("html")).toHaveAttribute("lang", "en")
    await expect(page.locator("iframe")).toHaveCSS("color-scheme", "light dark")
    await expect(page.locator('select').filter({ hasText: "Technical Editorial" })).toHaveValue("product")

    // First Tab reaches the action bar; focus is visibly outlined and everything has a 24 px target.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press("Tab")
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe("Undo")
    const focusStyle = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement as HTMLElement)
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth }
    })
    expect(focusStyle.outlineStyle).not.toBe("none")
    expect(Number.parseFloat(focusStyle.outlineWidth)).toBeGreaterThanOrEqual(2)
    const smallTargets = await root.evaluate(element => [...element.querySelectorAll<HTMLElement>("button, select, input")]
      .filter(control => {
        const rect = control.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0 && (rect.width < 24 || rect.height < 24)
      })
      .map(control => `${control.tagName}:${(control.textContent ?? control.getAttribute("type") ?? "").slice(0, 20)}:${control.getBoundingClientRect().width}x${control.getBoundingClientRect().height}`))
    expect(smallTargets).toEqual([])

    // Tab to the Pattern select and change Product -> Editorial with the keyboard.
    const reachedPattern = await focusByTab(page, () => document.activeElement?.tagName === "SELECT" && [...(document.activeElement as HTMLSelectElement).options].some(option => option.textContent === "Technical Editorial"))
    expect(reachedPattern).toBe(true)
    await page.keyboard.press("ArrowUp")
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.activePattern)).toBe("editorial")
    // Ctrl+Z outside a text field undoes the change.
    await page.getByRole("button", { name: "Save" }).focus()
    await page.keyboard.press("Control+z")
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.activePattern)).toBe("product")

    // Compact is blocked by the manifest constraint while preview effects are on; reason is described.
    const compact = page.getByLabel("Compact")
    await expect(compact).toHaveAttribute("aria-disabled", "true")
    const described = await compact.getAttribute("aria-describedby")
    expect(described).toBeTruthy()
    await expect(page.locator(`#${described!.split(" ")[0]}`)).toContainText(/not compatible/i)
    await page.getByRole("group", { name: "Preview effects" }).getByLabel("Off").click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.controls?.previewEffects)).toBe("off")
    await expect(compact).not.toHaveAttribute("aria-disabled")
    await compact.click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.controls?.density)).toBe("compact")
    await expect(page.getByRole("radio", { name: "On" })).toHaveAttribute("aria-disabled", "true")

    // Back to Editorial through the select, keys restore width and suspend product choices.
    await page.locator('select').filter({ hasText: "Technical Editorial" }).selectOption("editorial")
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.activePattern)).toBe("editorial")
    await expect(page.getByText("Saved choices for other styles")).toBeVisible()
    await expect(page.locator("main")).toContainText("Bento")
    await expect(page.getByLabel("Reading width")).toHaveValue("72")

    // Slider keyboard events emit one command per key; a drag emits one command at the end.
    const commands: string[] = []
    page.on("request", request => {
      if (request.url().endsWith("/editor/rpc") && request.method() === "POST") {
        const body = request.postDataJSON() as { op?: string; args?: { command?: string } }
        if (body.op === "execute" && body.args?.command === "design.setControl") commands.push(JSON.stringify(body.args))
      }
    })
    const width = page.getByLabel("Reading width")
    await width.focus()
    await page.keyboard.press("ArrowRight")
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.editorial?.controls?.readingWidth)).toBe(73)
    expect(commands).toHaveLength(1)
    await page.keyboard.press("ArrowLeft")
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.editorial?.controls?.readingWidth)).toBe(72)
    expect(commands).toHaveLength(2)
    const box = await width.boundingBox()
    if (!box) throw new Error("slider has no box")
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2, { steps: 6 })
    await page.mouse.up()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.editorial?.controls?.readingWidth)).not.toBe(72)
    expect(commands).toHaveLength(3)

    // Escape inside the preview focuses the editor's action bar again.
    await frameOf(page).locator("#inside").focus()
    await page.keyboard.press("Escape")
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe("Undo")
  })
})

test("preview targets working and published, structural POST, widths and system color-scheme independence (C15, C17, round 19 items 4 and 7)", async ({ browser }) => {
  const palette = colors(hostDraft)
  await withHost(browser, { context: { colorScheme: "light", reducedMotion: "no-preference" } }, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=en&theme=light&previewTheme=system")
    const frame = frameOf(page)
    await expect(frame.locator('[data-section="work"]')).toHaveAttribute("data-variant", "bento")
    // Clean draft uses GET only; no automatic POST.
    expect(host.previewRequests().map(request => request.method)).toEqual(["GET"])
    await expect(frame.locator("html")).toHaveAttribute("data-morpheus-theme", "system")
    expect(await frame.evaluate(() => (window as unknown as { firstPaint: { background: string } }).firstPaint.background)).toBe(palette.light)

    // Change the variant through the UI: structural POST preserves unsaved changes without saving.
    await page.getByRole("group", { name: "Projects" }).getByLabel("Grid").click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.sections?.work?.variant)).toBe("grid")
    await expect.poll(() => frame.locator('[data-section="work"]').getAttribute("data-variant")).toBe("grid")
    expect(host.previewRequests().at(-1)?.method).toBe("POST")
    const stored = await host.publication.draft({ context: designContext, actor: "editor-7" })
    expect(stored.ok && stored.value).toMatchObject({ draftVersion: 3 })
    expect(stored.ok && stored.value).toMatchObject({ config: { preferences: { product: { sections: { work: { variant: "bento" } } } } } })

    // Switch preview target to published and back through the path rule.
    await page.getByRole("group", { name: "Preview target" }).getByLabel("Published").click()
    await expect.poll(() => frame.locator('[data-section="work"]').getAttribute("data-variant")).toBe("list")
    expect(host.previewRequests().at(-1)?.method).toBe("POST")
    await page.getByRole("group", { name: "Preview target" }).getByLabel("Working").click()
    await expect.poll(() => frame.locator('[data-section="work"]').getAttribute("data-variant")).toBe("grid")

    // Width presets and a custom width change the layout width without persisting.
    await page.getByRole("button", { name: "1280 px" }).click()
    await expect(page.locator("iframe")).toHaveCSS("width", "1280px")
    const custom = page.getByLabel("Preview 280–2560 px")
    await custom.fill("9999")
    await expect(custom).toHaveAttribute("aria-invalid", "true")
    await expect(page.locator("iframe")).toHaveCSS("width", "1280px")
    await custom.fill("640")
    await expect(page.locator("iframe")).toHaveCSS("width", "640px")
  })

  // Editor theme dark with previewTheme system: the preview follows the system, not the editor.
  await withHost(browser, { context: { colorScheme: "light" } }, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=en&theme=dark&previewTheme=system")
    await expect(editorRoot(page)).toHaveAttribute("data-editor-theme", "dark")
    const frame = frameOf(page)
    await expect(frame.locator("html")).toHaveAttribute("data-morpheus-theme", "system")
    expect(await frame.evaluate(() => (window as unknown as { firstPaint: { background: string } }).firstPaint.background)).toBe(palette.light)
  })
})

test("browser Back after a structural POST resynchronises automatically and the next edit still applies (round 2 item 1)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=en&theme=light")
    const frame = frameOf(page)
    await expect(frame.locator('[data-section="work"]')).toHaveAttribute("data-variant", "bento")
    const posts = () => host.previewRequests().filter(request => request.method === "POST")
    await page.getByRole("group", { name: "Projects" }).getByLabel("Grid").click()
    await expect.poll(() => posts().length, { timeout: 8000 }).toBe(1)
    await expect.poll(() => frameOf(page).locator('[data-section="work"]').getAttribute("data-variant"), { timeout: 8000 }).toBe("grid")
    await page.waitForTimeout(300)
    // Browser Back returns to the cached initial GET; the coordinator sends one automatic structural POST.
    await frameBack(page)
    await expect.poll(() => posts().length, { timeout: 8000 }).toBe(2)
    await expect.poll(() => frameOf(page).locator('[data-section="work"]').getAttribute("data-variant"), { timeout: 8000 }).toBe("grid")
    await page.waitForTimeout(400)
    expect(posts().length).toBe(2)
    // The following edit is applied by the resynchronised host without a loop.
    await page.getByRole("group", { name: "Projects" }).getByLabel("Bento").click()
    await expect.poll(() => posts().length, { timeout: 8000 }).toBe(3)
    await expect.poll(() => frameOf(page).locator('[data-section="work"]').getAttribute("data-variant"), { timeout: 8000 }).toBe("bento")
    await page.waitForTimeout(300)
    expect(posts().length).toBe(3)
  })
})

test("structural edit during a pending Published navigation waits and appears when returning to Working (round 2 item 2)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, context, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=en&theme=light")
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let held = false
    await context.route("**/published", async route => {
      if (route.request().method() === "POST" && !held) {
        held = true
        await gate
      }
      await route.continue().catch(() => undefined)
    })
    const previewPosts: string[] = []
    const record = (request: { method(): string; url(): string }) => {
      if (request.method() === "POST") {
        const url = new URL(request.url())
        if (url.hostname === new URL(host.previewOrigin).hostname) previewPosts.push(url.pathname)
      }
    }
    page.on("request", record)
    await page.getByRole("group", { name: "Preview target" }).getByLabel("Published").click()
    await expect.poll(() => previewPosts.length).toBe(1)
    expect(previewPosts[0]).toBe("/published")
    // Edit while the navigation POST is still waiting for its response: no second concurrent POST.
    await page.getByRole("group", { name: "Projects" }).getByLabel("Grid").click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.sections?.work?.variant)).toBe("grid")
    await page.waitForTimeout(200)
    expect(previewPosts).toEqual(["/published"])
    release()
    await expect.poll(() => frameOf(page).locator('[data-section="work"]').getAttribute("data-variant"), { timeout: 8000 }).toBe("list")
    await expect(page.getByRole("group", { name: "Preview target" }).getByLabel("Published")).toBeChecked()
    expect(previewPosts).toEqual(["/published"])
    await page.getByRole("group", { name: "Preview target" }).getByLabel("Working").click()
    await expect.poll(() => previewPosts.length).toBe(2)
    expect(previewPosts[1]).toBe("/preview")
    await expect.poll(() => frameOf(page).locator('[data-section="work"]').getAttribute("data-variant"), { timeout: 8000 }).toBe("grid")
    await expect(page.getByRole("group", { name: "Preview target" }).getByLabel("Working")).toBeChecked()
    await page.unroute("**/published")
    page.off("request", record)
  })
})

test("an empty session with initialConfig auto-submits once after draft-not-found and shows the config (round 2 item 4)", async ({ browser }) => {
  await withHost(browser, { empty: true }, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=en&theme=light")
    const frame = frameOf(page)
    await expect(frame.locator('[data-section="work"]')).toHaveAttribute("data-variant", "bento")
    const requests = host.previewRequests()
    expect(requests.map(request => request.method)).toEqual(["GET", "POST"])
    expect(requests[1]!.url).toMatch(/^\/preview$/)
    expect(await page.evaluate(() => window.__editorHarness!.proxy.state().origin)).toBe("empty")
    expect(await page.evaluate(() => window.__editorHarness!.proxy.state().draft)).toBeNull()
    const stored = await host.publication.draft({ context: designContext, actor: "editor-7" })
    expect(stored.ok && stored.value).toBeNull()
    await page.waitForTimeout(300)
    expect(host.previewRequests().map(request => request.method)).toEqual(["GET", "POST"])
  })
})

test("the confirmation dialog traps focus, ignores the backdrop, blocks undo shortcuts and returns focus (round 1 items 4 and 8)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host)
    await page.getByRole("group", { name: "Preview effects" }).getByLabel("Off").click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.controls?.previewEffects)).toBe("off")
    await page.getByRole("button", { name: "Save" }).click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().dirty)).toBe(false)
    const publish = page.getByRole("button", { name: "Publish" })
    await publish.focus()
    await publish.click()
    const dialog = page.getByRole("dialog")
    await expect(dialog).toBeVisible()
    // Clicking the backdrop must not focus behind the dialog nor close it.
    await page.locator(".me-dialog-backdrop").click({ position: { x: 4, y: 4 } })
    await expect(dialog).toBeVisible()
    expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"], dialog') !== null)).toBe(true)
    await page.keyboard.press("Control+z")
    expect(await page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.controls?.previewEffects)).toBe("off")
    for (const key of ["Tab", "Tab", "Shift+Tab", "Tab"]) {
      await page.keyboard.press(key)
      expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"], dialog') !== null)).toBe(true)
    }
    await page.keyboard.press("Escape")
    await expect(dialog).toBeHidden()
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe("Publish")
  })
})

test("a published initial target receives no structural POST and returning to working shows the current state (round 1 item 11)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=en&theme=light&target=published")
    const frame = frameOf(page)
    await expect(frame.locator('[data-section="work"]')).toHaveAttribute("data-variant", "list")
    expect(host.previewRequests().map(request => `${request.method} ${request.url}`)).toEqual([
      expect.stringMatching(/^GET \/published\?morpheus_load=/),
    ])
    // Draft state change while the published target is rendered must not submit structurally.
    await page.locator('select').filter({ hasText: "Technical Editorial" }).selectOption("product")
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.activePattern)).toBe("product")
    await page.getByRole("group", { name: "Projects" }).getByLabel("Grid").click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.sections?.work?.variant)).toBe("grid")
    await page.waitForTimeout(200)
    expect(host.previewRequests().map(request => request.method)).toEqual(["GET"])
    // Returning to working POSTs the current working configuration and shows it.
    await page.getByRole("group", { name: "Preview target" }).getByLabel("Working").click()
    await expect.poll(() => host.previewRequests().at(-1)?.method).toBe("POST")
    expect(host.previewRequests().at(-1)?.url).toMatch(/^\/preview$/)
    await expect.poll(() => frameOf(page).locator('[data-section="work"]').getAttribute("data-variant")).toBe("grid")
  })
})

test("confirmations, dirty publish guidance, discard flows and focus return (C14, C17)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host)
    const publish = page.getByRole("button", { name: "Publish" })
    await publish.focus()
    await publish.click()
    const dialog = page.getByRole("dialog")
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText("Confirm this action")
    await expect(dialog).toContainText("Published revision")
    await dialog.getByRole("button", { name: "Cancel" }).click()
    await expect(dialog).toBeHidden()
    expect(await page.evaluate(() => window.__editorHarness!.proxy.state().head)).toBe(1)
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe("Publish")

    await publish.click()
    await dialog.getByRole("button", { name: "Confirm" }).click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().head)).toBe(2)
    const head = await host.publication.published({ context: designContext, actor: "editor-7" })
    expect(head.ok && head.value?.number).toBe(2)

    // A dirty publish reports unsaved changes and guides to Save (no discard option).
    await page.locator('select').filter({ hasText: "Technical Editorial" }).selectOption("editorial")
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().dirty)).toBe(true)
    await publish.click()
    await expect(page.getByRole("alert").filter({ hasText: /unsaved/i })).toContainText("Save")
    await expect(dialog).toBeHidden()

    // Reload asks the leave guard, cancels preserving state and keeps focus on the opener.
    const reload = page.getByRole("button", { name: "Reload" })
    await reload.focus()
    await reload.click()
    const leaveDialog = page.getByRole("dialog")
    await expect(leaveDialog).toContainText("Discard changes and reload?")
    await leaveDialog.getByRole("button", { name: "Cancel" }).click()
    await expect(leaveDialog).toBeHidden()
    expect(await page.evaluate(() => window.__editorHarness!.proxy.state().dirty)).toBe(true)
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe("Reload")
    await reload.click()
    await leaveDialog.getByRole("button", { name: "Confirm" }).click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().dirty)).toBe(false)
    expect(await page.evaluate(() => window.__editorHarness!.proxy.state().config?.activePattern)).toBe("product")

    // Migrate while dirty asks for explicit discard and cancel preserves local state.
    await page.locator('select').filter({ hasText: "Technical Editorial" }).selectOption("editorial")
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().dirty)).toBe(true)
    await page.getByRole("button", { name: "Migrate" }).click()
    const discard = page.getByRole("dialog")
    await expect(discard).toContainText("Discard unsaved changes?")
    await discard.getByRole("button", { name: "Cancel" }).click()
    await expect(discard).toBeHidden()
    expect(await page.evaluate(() => window.__editorHarness!.proxy.state().dirty)).toBe(true)
  })
})

test("proxy isolation per tab, out-of-order snapshots and UI/MCP parity on the same session and preview (C18)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, context, page, signIn }) => {
    await signIn()
    await openEditor(page, host)
    const second = await context.newPage()
    await openEditor(second, host)
    const leftConfig = await proxyConfig(page)
    const rightConfig = await proxyConfig(second)
    expect(leftConfig.tabId).not.toBe(rightConfig.tabId)
    expect(leftConfig.sessionRef).not.toBe(rightConfig.sessionRef)
    expect(leftConfig.tabId).not.toBe(leftConfig.sessionRef)
    expect(leftConfig.tabId).toMatch(/^[A-Za-z0-9_-]{22,43}$/)
    expect(leftConfig.sessionRef).toMatch(/^[A-Za-z0-9_-]{22,43}$/)

    const valid = await rpc(page, ownHeaders(leftConfig), { op: "execute", args: { command: "design.state", input: {} } })
    expect(valid.json.result.ok).toBe(true)

    const draftBefore = await host.publication.draft({ context: designContext, actor: "editor-7" })
    host.reads.length = 0
    const swapSession = await rpc(page, { ...ownHeaders(leftConfig), "x-morpheus-session-ref": rightConfig.sessionRef }, {
      op: "execute", args: { command: "design.save", input: {} },
    })
    expect(swapSession.json.result).toMatchObject({ ok: false, error: { code: "editor.session-expired" } })
    expect(host.reads).toEqual([])
    const swapTab = await rpc(page, { ...ownHeaders(leftConfig), "x-morpheus-tab-id": rightConfig.tabId }, {
      op: "execute", args: { command: "design.save", input: {} },
    })
    expect(swapTab.json.result).toMatchObject({ ok: false, error: { code: "editor.session-expired" } })
    expect(host.reads).toEqual([])
    const swapCsrf = await rpc(page, { ...ownHeaders(leftConfig), "x-morpheus-csrf": rightConfig.csrf }, {
      op: "execute", args: { command: "design.save", input: {} },
    })
    expect(swapCsrf.json.result).toMatchObject({ ok: false, error: { code: "editor.session-expired" } })
    expect(host.reads).toEqual([])
    const draftAfter = await host.publication.draft({ context: designContext, actor: "editor-7" })
    expect(draftAfter).toEqual(draftBefore)

    // Same UI edit without saving reaches the preview by structural POST; MCP saves the same draft and updates the UI.
    await page.getByRole("group", { name: "Projects" }).getByLabel("Grid").click()
    await expect.poll(() => frameOf(page).locator('[data-section="work"]').getAttribute("data-variant")).toBe("grid")
    const mcp = await page.evaluate(async ({ sessionRef }) => {
      const response = await fetch("/editor/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ sessionRef, command: "design.save", input: {}, envelope: undefined }),
      })
      return response.json()
    }, { sessionRef: leftConfig.sessionRef })
    expect(mcp.result.ok).toBe(true)
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().dirty)).toBe(false)
    const saved = await host.publication.draft({ context: designContext, actor: "editor-7" })
    expect(saved.ok && saved.value?.config.preferences.product?.sections?.work?.variant).toBe("grid")
    await expect(frameOf(page).locator('[data-section="work"]')).toHaveAttribute("data-variant", "grid")

    const mcpPattern = await page.evaluate(async ({ sessionRef }) => {
      const response = await fetch("/editor/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ sessionRef, command: "design.setPattern", input: { pattern: "editorial", version: "1.0.0" } }),
      })
      return response.json()
    }, { sessionRef: leftConfig.sessionRef })
    expect(mcpPattern.result.ok).toBe(true)
    await expect.poll(() => page.locator('select').filter({ hasText: "Technical Editorial" }).inputValue()).toBe("editorial")
    await expect.poll(() => frameOf(page).locator('[data-section="work"]').getAttribute("data-variant")).toBe("list")

    // Delayed envelope with an older sequence is discarded by the proxy.
    let releaseFirst!: () => void
    const firstReleased = new Promise<void>(resolve => { releaseFirst = resolve })
    let captureFirst!: (value: unknown) => void
    const firstCaptured = new Promise<unknown>(resolve => { captureFirst = resolve })
    await page.route("**/editor/rpc", async route => {
      const body = route.request().postDataJSON() as { op?: string; args?: { command?: string; input?: { value?: string } } }
      if (body.op !== "execute" || body.args?.command !== "design.setControl") {
        await route.continue()
        return
      }
      const value = body.args.input?.value
      if (value === "off" || value === "on") {
        const response = await route.fetch()
        const json = await response.json()
        if (value === "off") {
          captureFirst(json)
          await firstReleased
        }
        await route.fulfill({ response, json })
        if (value === "on") releaseFirst()
        return
      }
      await route.continue()
    })
    // Back to product for previewEffects controls.
    await page.locator('select').filter({ hasText: "Technical Editorial" }).selectOption("product")
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.activePattern)).toBe("product")
    await page.evaluate(() => {
      const scope = window as unknown as { __draftPromise?: Promise<unknown>; __commitPromise?: Promise<unknown> }
      scope.__draftPromise = window.__editorHarness!.proxy.execute("design.setControl", { control: "previewEffects", value: "off" })
    })
    const older = await firstCaptured as { envelope?: { sequence: number } }
    expect(older.envelope?.sequence).toBeGreaterThan(0)
    await page.evaluate(() => {
      const scope = window as unknown as { __commitPromise?: Promise<unknown> }
      scope.__commitPromise = window.__editorHarness!.proxy.execute("design.setControl", { control: "previewEffects", value: "on" })
    })
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.controls?.previewEffects)).toBe("on")
    await page.evaluate(() => Promise.all([(window as unknown as { __draftPromise?: Promise<unknown> }).__draftPromise, (window as unknown as { __commitPromise?: Promise<unknown> }).__commitPromise]))
    await expect(page.getByRole("group", { name: "Preview effects" }).getByLabel("On")).toBeChecked()
    expect(await page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.controls?.previewEffects)).toBe("on")
    await page.unroute("**/editor/rpc")
  })
})

test("neutral readable chrome for an unresolved published admin revision with keyboard migrate and publish (C14, C17)", async ({ browser }) => {
  await withHost(browser, { invalidPublished: true }, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host)
    const root = editorRoot(page)
    await expect(page.getByRole("alert").first()).toBeVisible()
    const style = await root.evaluate(element => {
      const computed = getComputedStyle(element)
      return { background: computed.backgroundColor, color: computed.color }
    })
    expect(style.background).toBe("rgb(255, 255, 255)")
    expect(style.color).toBe("rgb(17, 17, 17)")
    // Migrate and Publish stay enabled and reachable by Tab; Enter opens their flows.
    const reachedPublish = await focusByTab(page, () => document.activeElement?.textContent === "Publish")
    expect(reachedPublish).toBe(true)
    await page.keyboard.press("Enter")
    const dialog = page.getByRole("dialog")
    await expect(dialog).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(dialog).toBeHidden()
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe("Publish")
    const reachedMigrate = await focusByTab(page, () => document.activeElement?.textContent === "Migrate")
    expect(reachedMigrate).toBe(true)
    await page.keyboard.press("Enter")
    await expect(page.getByRole("status").filter({ hasText: /Done|Concluído/i })).toBeVisible()
  })
})

test("published preview re-renders on a new publication and preview theme change (round 4 item 4)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=en&theme=light")
    const posts = () => host.previewRequests().filter(request => request.method === "POST")
    await page.getByRole("group", { name: "Preview target" }).getByLabel("Published").click()
    await expectAligned(page, "initial published")
    expect(posts()).toHaveLength(1)
    // Change the draft, save and publish revision 2 while Published is the announced target.
    await page.getByRole("group", { name: "Projects" }).getByLabel("Grid").click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().dirty)).toBe(true)
    await page.getByRole("button", { name: "Save", exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().dirty)).toBe(false)
    await page.getByRole("button", { name: "Publish", exact: true }).click()
    const dialog = page.getByRole("dialog")
    await expect(dialog).toBeVisible()
    await dialog.getByRole("button", { name: "Confirm" }).click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().head)).toBe(2)
    await expect.poll(() => posts().length, { timeout: 8000 }).toBe(2)
    expect(posts()[1]!.url).toMatch(/^\/published$/)
    await expect.poll(() => frameOf(page).locator('[data-section="work"]').getAttribute("data-variant"), { timeout: 8000 }).toBe("grid")
    await expect(page.getByRole("group", { name: "Preview target" }).getByLabel("Published")).toBeChecked()
    // Changing preview theme on Published also POSTs without config and updates the rendered theme.
    await page.getByRole("button", { name: "Editor settings", exact: true }).click()
    await page.getByLabel("Preview theme").selectOption("dark")
    await expect.poll(() => posts().length, { timeout: 8000 }).toBe(3)
    expect(posts()[2]!.url).toMatch(/^\/published$/)
    await expect.poll(() => frameOf(page).locator("html").getAttribute("data-morpheus-theme"), { timeout: 8000 }).toBe("dark")
    await expect(page.getByRole("group", { name: "Preview target" }).getByLabel("Published")).toBeChecked()
  })
})

test("appearance improvements: collapsible sections, sticky preview, highlighted Publish, revision list and friendly copy (D-062)", async ({ browser }) => {
  await withHost(browser, { viewport: { width: 1280, height: 900 } }, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=en&theme=light")
    const identity = page.getByRole("button", { name: "Brand and style", exact: true })
    await expect(identity).toHaveAttribute("aria-expanded", "true")
    const presets = page.getByRole("button", { name: "Presets", exact: true })
    await expect(presets).toHaveAttribute("aria-expanded", "false")
    await presets.focus()
    await page.keyboard.press("Space")
    await expect(presets).toHaveAttribute("aria-expanded", "true")
    const presetsPanel = await presets.getAttribute("aria-controls")
    await expect(page.locator(`#${presetsPanel} .me-form-list`)).toBeVisible()

    const preview = page.locator("aside.me-preview")
    expect(await preview.evaluate(element => getComputedStyle(element).position)).toBe("sticky")
    const publish = page.getByRole("button", { name: "Publish", exact: true })
    const undo = page.getByRole("button", { name: "Undo", exact: true })
    const publishBackground = await publish.evaluate(element => getComputedStyle(element).backgroundColor)
    const undoBackground = await undo.evaluate(element => getComputedStyle(element).backgroundColor)
    expect(publishBackground).not.toBe(undoBackground)
    expect(publishBackground).toBe("rgb(0, 126, 154)")

    const revisions = page.getByRole("button", { name: "Revision history", exact: true })
    await revisions.focus()
    await page.keyboard.press("Enter")
    await expect(page.locator(".me-revision-list")).toBeVisible()
    await expect(page.locator(".me-revision-list li")).toContainText("#1")
    await expect(page.locator("body")).not.toContainText("Suspended preferences")
  })

  await withHost(browser, { viewport: { width: 390, height: 844 } }, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=pt-BR&theme=dark")
    const preview = page.locator("aside.me-preview")
    const main = page.locator("main")
    expect((await preview.boundingBox())!.y).toBeLessThan((await main.boundingBox())!.y)
    await expect(page.getByRole("button", { name: "Marca e estilo", exact: true })).toBeVisible()
    await expect(page.getByText("Intensidade da cor")).toBeVisible()
  })
})

test("axe WCAG 2.2, languages and themes on desktop and mobile (C14, C17)", async ({ browser }) => {
  const analyze = (page: import("@playwright/test").Page) => new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"])
    .analyze()
  const expandSections = async (page: import("@playwright/test").Page) => {
    while (await page.locator('button[aria-expanded="false"]').count() > 0) {
      await page.locator('button[aria-expanded="false"]').first().click()
    }
    await expect(page.locator(".me-revision-list")).toBeVisible()
  }
  const expectDialogAxe = async (page: import("@playwright/test").Page, label: string) => {
    await page.getByRole("button", { name: /Publish|Publicar/, exact: true }).click()
    const dialog = page.getByRole("dialog")
    await expect(dialog).toBeVisible()
    const results = await analyze(page)
    expect(results.violations, `${label} dialog: ${JSON.stringify(results.violations)}`).toEqual([])
    await page.keyboard.press("Escape")
    await expect(dialog).toBeHidden()
  }
  for (const language of ["en", "pt-BR"] as const) {
    for (const theme of ["light", "dark"] as const) {
      await withHost(browser, { viewport: { width: 1280, height: 900 } }, async ({ host, page, signIn }) => {
        await signIn()
        await openEditor(page, host, `lang=${language}&theme=${theme}`)
        await expect(editorRoot(page)).toHaveAttribute("lang", language)
        await expect(editorRoot(page)).toHaveAttribute("data-editor-theme", theme)
        await expect(frameOf(page).locator("html")).toHaveAttribute("lang", language)
        await expect(frameOf(page).locator("html")).toHaveAttribute("data-morpheus-theme", theme)
        const results = await analyze(page)
        expect(results.violations, `${language} ${theme}: ${JSON.stringify(results.violations)}`).toEqual([])
        // Contrast of the reason text in both themes is checked by axe; verify computed colors differ.
        const colors = await page.evaluate(() => {
          const root = document.querySelector('[class^="morpheus-editor-"]') as HTMLElement
          return { background: getComputedStyle(root).backgroundColor, color: getComputedStyle(root).color }
        })
        expect(colors.background).not.toBe(colors.color)
        // Collapsed sections are hidden by default; open every one and check while visible.
        await expandSections(page)
        const expanded = await analyze(page)
        expect(expanded.violations, `${language} ${theme} expanded sections: ${JSON.stringify(expanded.violations)}`).toEqual([])
        await expectDialogAxe(page, `${language} ${theme}`)
      })
    }
  }

  await withHost(browser, { viewport: { width: 390, height: 844 } }, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=pt-BR&theme=dark")
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(1)
    const results = await analyze(page)
    expect(results.violations, JSON.stringify(results.violations)).toEqual([])
    await expandSections(page)
    const expanded = await analyze(page)
    expect(expanded.violations, `mobile expanded sections: ${JSON.stringify(expanded.violations)}`).toEqual([])
    await expectDialogAxe(page, "mobile")
    const dialogOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(dialogOverflow).toBeLessThanOrEqual(1)
  })
})

test("server-rendered dark editor keeps the reduced-motion media floor at 0ms before hydration (round 6 item 7)", async ({ browser }) => {
  const binding: EditorPreviewBinding = {
    editorOrigin: "https://editor.example.com:5173", previewOrigin: "https://preview.example.com:4443",
    previewPaths: ["/preview"], routeTargets: { "GET /preview": { kind: "draft" }, "POST /preview": { kind: "draft" } },
    csrf: { field: "csrf", token: "t".repeat(32) }, initial: { path: "/preview", target: { kind: "draft" } },
  }
  const clock = { now: () => new Date("2026-12-23T12:00:00.000Z") }
  const policy = { authorize: async () => ({ allowed: true }) }
  const publication = createDesignPublication({ repository: createInMemoryDesignRepository(), policy, clock, events: { deliver: async () => {} }, manifest: referenceManifest })
  const session = await createEditorSession({
    publication, policy, clock, context: designContext, actor: "ana", sessionId: "ssr-tab", capabilities, manifest: referenceManifest,
    initialConfig: baseConfig, preferences: { host: { theme: "dark" } },
  })
  const html = renderToStaticMarkup(createElement(DesignEditor, { session, preview: binding }))
  const context = await browser.newContext({ colorScheme: "dark", reducedMotion: "reduce" })
  try {
    const page = await context.newPage()
    await page.setContent(`<!doctype html>${html}`)
    const duration = await page.evaluate(() => {
      const root = document.querySelector<HTMLElement>('[class^="morpheus-editor-"]')
      return root ? getComputedStyle(root).getPropertyValue("--morpheus-duration").trim() : "missing"
    })
    expect(duration).toBe("0ms")
  } finally {
    await context.close()
  }
})

test("the visual editor browser bundle never contains the server session, confirmation store or publication (C21)", () => {
  const directory = join(import.meta.dirname, "..", "dist", "_astro")
  const files = readdirSync(directory).filter(file => file.endsWith(".js"))
  expect(files.length).toBeGreaterThan(0)
  const bundle = files.map(file => readFileSync(join(directory, file), "utf8")).join("\n")
  for (const forbidden of [
    "createEditorSession", "ConfirmationStore", "createDesignPublication", "createInMemoryDesignRepository",
    "loadPreview", "createPreviewServer", "compareLoadedPreviewConfigs", "hex:",
  ]) expect(bundle, forbidden).not.toContain(forbidden)
})

test("the compare panel shows the service result and lists unsaved work apart (C16, C17)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host)
    await page.getByRole("button", { name: "What changed", exact: true }).click()
    await page.getByRole("button", { name: "Compare", exact: true }).click()
    await expect(page.locator("main")).toContainText("activePattern")
    await expect(page.locator("main")).toContainText("identity.brand.h")
    await page.locator('select').filter({ hasText: "Technical Editorial" }).selectOption("editorial")
    await expect(page.locator("main")).toContainText("Changes not saved yet")
  })
})

test("hostile pass A: UI edit, Back, delayed MCP, target switch, server error and final alignment", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, context, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=en&theme=light")
    // 1. UI structural edit, then Back to the safe initial GET entry.
    await page.getByRole("group", { name: "Projects" }).getByLabel("Grid").click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.sections?.work?.variant)).toBe("grid")
    await expectAligned(page, "after UI edit")
    await frameBack(page)
    await expectAligned(page, "after Back resync")
    const afterBack = (await previewPostsOf(host)).length
    await page.waitForTimeout(400)
    expect((await previewPostsOf(host)).length).toBe(afterBack)

    // 2. Delayed MCP mutation response while switching target: coordinator serializes POSTs.
    let releaseMcp!: () => void
    const mcpGate = new Promise<void>(resolve => { releaseMcp = resolve })
    let reachedMcp!: () => void
    const mcpReached = new Promise<void>(resolve => { reachedMcp = resolve })
    let holdingMcp = false
    await context.route("**/editor/mcp", async route => {
      const body = route.request().postDataJSON() as { command?: string; input?: { control?: string; value?: string } }
      if (!holdingMcp && body.command === "design.setControl" && body.input?.control === "previewEffects" && body.input?.value === "off") {
        holdingMcp = true
        const response = await route.fetch()
        reachedMcp()
        await mcpGate
        await route.fulfill({ response })
        return
      }
      await route.continue()
    })
    const sessionRef = (await proxyConfig(page)).sessionRef
    const pendingMcp = page.evaluate(async ({ sessionRef }) => {
      const response = await fetch("/editor/mcp", {
        method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin",
        body: JSON.stringify({ sessionRef, command: "design.setControl", input: { control: "previewEffects", value: "off" } }),
      })
      return response.json()
    }, { sessionRef })
    await mcpReached
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.controls?.previewEffects)).toBe("off")
    await page.getByRole("group", { name: "Preview target" }).getByLabel("Published").click()
    await expectAligned(page, "published while MCP response is held")
    releaseMcp()
    expect((await pendingMcp).result.ok).toBe(true)
    await context.unroute("**/editor/mcp")
    await expectAligned(page, "after released MCP response")

    // 3. Back to Working shows the working state.
    await page.getByRole("group", { name: "Preview target" }).getByLabel("Working").click()
    await expectAligned(page, "back to working")

    // 4. Server error on an edit does not desynchronise the announced target and displayed document.
    let injectedError = false
    await context.route("**/editor/rpc", async route => {
      const body = route.request().postDataJSON() as { op?: string; args?: { command?: string; input?: { variant?: string } } }
      if (!injectedError && body.op === "execute" && body.args?.command === "design.setSection" && body.args?.input?.variant === "bento") {
        injectedError = true
        await route.fulfill({ status: 500, contentType: "application/json", body: "{}" })
        return
      }
      await route.continue()
    })
    await page.getByRole("group", { name: "Projects" }).getByLabel("Bento").click()
    await expect(page.getByRole("alert").filter({ hasText: /could not complete/i })).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.sections?.work?.variant)).toBe("grid")
    await expectAligned(page, "after server error")
    await context.unroute("**/editor/rpc")

    // 5. A successful edit after the error clears it and still updates the preview.
    await page.getByRole("group", { name: "Projects" }).getByLabel("Bento").click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.sections?.work?.variant)).toBe("bento")
    await expectAligned(page, "after recovery edit")
    const posts = (await previewPostsOf(host)).length
    await page.waitForTimeout(400)
    expect((await previewPostsOf(host)).length).toBe(posts)
  })
})

test("hostile pass B: delayed navigation, edit while pending, Back from Published, server error and MCP mutation", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, context, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=en&theme=light")
    let releaseNav!: () => void
    const navGate = new Promise<void>(resolve => { releaseNav = resolve })
    let reachedNav!: () => void
    const navReached = new Promise<void>(resolve => { reachedNav = resolve })
    let holdingNav = false
    const navigations: string[] = []
    page.on("request", request => {
      if (request.method() !== "POST") return
      const url = new URL(request.url())
      if (url.hostname === new URL(host.previewOrigin).hostname) navigations.push(url.pathname)
    })
    await context.route("**/published", async route => {
      if (route.request().method() === "POST" && !holdingNav) {
        holdingNav = true
        reachedNav()
        await navGate
      }
      await route.continue().catch(() => undefined)
    })
    // 1. Start navigation to Published but hold its response.
    await page.getByRole("group", { name: "Preview target" }).getByLabel("Published").click()
    await navReached
    // 2. Edit while navigation is pending: no concurrent POST.
    await page.getByRole("group", { name: "Projects" }).getByLabel("Grid").click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.sections?.work?.variant)).toBe("grid")
    await page.waitForTimeout(200)
    expect(navigations).toEqual(["/published"])
    releaseNav()
    await expectAligned(page, "published after delayed navigation")
    expect(navigations).toEqual(["/published"])
    await context.unroute("**/published")

    // 3. Back from the single Published POST to the initial GET resynchronises Published without a loop.
    await frameBack(page)
    await expectAligned(page, "published after Back")
    const afterBack = (await previewPostsOf(host)).length
    await page.waitForTimeout(400)
    expect((await previewPostsOf(host)).length).toBe(afterBack)

    // 4. Server error while published.
    let injectedError = false
    await context.route("**/editor/rpc", async route => {
      const body = route.request().postDataJSON() as { op?: string; args?: { command?: string; input?: { variant?: string } } }
      if (!injectedError && body.op === "execute" && body.args?.command === "design.setSection" && body.args?.input?.variant === "bento") {
        injectedError = true
        await route.fulfill({ status: 500, contentType: "application/json", body: "{}" })
        return
      }
      await route.continue()
    })
    await page.getByRole("group", { name: "Projects" }).getByLabel("Bento").click()
    await expect(page.getByRole("alert").filter({ hasText: /could not complete/i })).toBeVisible()
    await expectAligned(page, "after server error while published")
    await context.unroute("**/editor/rpc")

    // 5. MCP mutation while published updates the session but must not POST to the published document.
    const sessionRef = (await proxyConfig(page)).sessionRef
    const before = navigations.length
    const mcp = await page.evaluate(async ({ sessionRef }) => {
      const response = await fetch("/editor/mcp", {
        method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin",
        body: JSON.stringify({ sessionRef, command: "design.setSection", input: { section: "work", variant: "bento" } }),
      })
      return response.json()
    }, { sessionRef })
    expect(mcp.result.ok).toBe(true)
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.sections?.work?.variant)).toBe("bento")
    await page.waitForTimeout(250)
    expect(navigations.length).toBe(before)
    await expectAligned(page, "published after MCP mutation")

    // 6. Returning to Working sends the current configuration and shows it.
    await page.getByRole("group", { name: "Preview target" }).getByLabel("Working").click()
    await expectAligned(page, "working after MCP mutation")
    const posts = (await previewPostsOf(host)).length
    await page.waitForTimeout(400)
    expect((await previewPostsOf(host)).length).toBe(posts)
  })
})

test("hostile pass C: delayed MCP mutation, Back before releasing response, target switches and server error", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, context, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=en&theme=light")
    // 1. Initial structural edit prepares the history entry for Back.
    await page.getByRole("group", { name: "Projects" }).getByLabel("Grid").click()
    await expectAligned(page, "initial edit")
    // 2. Delayed MCP identity mutation (visual update, no structural POST) while its HTTP response is held.
    let releaseMcp!: () => void
    const mcpGate = new Promise<void>(resolve => { releaseMcp = resolve })
    let reachedMcp!: () => void
    const mcpReached = new Promise<void>(resolve => { reachedMcp = resolve })
    let holdingMcp = false
    await context.route("**/editor/mcp", async route => {
      const body = route.request().postDataJSON() as { command?: string; input?: { identity?: { brand?: { l?: number } } } }
      if (!holdingMcp && body.command === "design.setIdentity" && body.input?.identity?.brand?.l === 0.5) {
        holdingMcp = true
        const response = await route.fetch()
        reachedMcp()
        await mcpGate
        await route.fulfill({ response })
        return
      }
      await route.continue()
    })
    const sessionRef = (await proxyConfig(page)).sessionRef
    const pendingMcp = page.evaluate(async ({ sessionRef, identity }) => {
      const response = await fetch("/editor/mcp", {
        method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin",
        body: JSON.stringify({ sessionRef, command: "design.setIdentity", input: { identity } }),
      })
      return response.json()
    }, { sessionRef, identity: { ...baseConfig.identity, brand: { ...baseConfig.identity.brand, l: 0.5 } } })
    await mcpReached
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.identity.brand.l)).toBe(0.5)
    // 3. Back to the safe initial GET entry while the MCP response is still held.
    await frameBack(page)
    await expectAligned(page, "Back resync during delayed MCP")
    releaseMcp()
    expect((await pendingMcp).result.ok).toBe(true)
    await context.unroute("**/editor/mcp")
    await expectAligned(page, "after releasing delayed MCP")

    // 4. Target switches after releasing the delayed response.
    await page.getByRole("group", { name: "Preview target" }).getByLabel("Published").click()
    await expectAligned(page, "published target switch")
    await page.getByRole("group", { name: "Preview target" }).getByLabel("Working").click()
    await expectAligned(page, "working target switch")

    // 5. Server error after the target switches must not change alignment.
    let injectedError = false
    await context.route("**/editor/rpc", async route => {
      const body = route.request().postDataJSON() as { op?: string; args?: { command?: string } }
      if (!injectedError && body.op === "execute" && body.args?.command === "design.setSection") {
        injectedError = true
        await route.fulfill({ status: 500, contentType: "application/json", body: "{}" })
        return
      }
      await route.continue()
    })
    await page.getByRole("group", { name: "Projects" }).getByLabel("Bento").click()
    await expect(page.getByRole("alert").filter({ hasText: /could not complete/i })).toBeVisible()
    await context.unroute("**/editor/rpc")
    await expectAligned(page, "final alignment")
    const posts = (await previewPostsOf(host)).length
    await page.waitForTimeout(400)
    expect((await previewPostsOf(host)).length).toBe(posts)
  })
})

test("switching language in the UI POSTs the locale without saving and works on draft and published (round 3 item 3)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=en&theme=light")
    const before = await host.publication.draft({ context: designContext, actor: "editor-7" })
    const beforeConfig = await page.evaluate(() => window.__editorHarness!.proxy.state().config)
    const posts = () => host.previewRequests().filter(request => request.method === "POST")
    await page.getByRole("button", { name: "Editor settings", exact: true }).click()
    await page.getByLabel("Language").selectOption("pt-BR")
    await expect.poll(() => posts().length, { timeout: 8000 }).toBe(1)
    expect(posts()[0]!.url).toMatch(/^\/preview$/)
    await expect.poll(() => editorRoot(page).getAttribute("lang")).toBe("pt-BR")
    await expect(frameOf(page).locator("html")).toHaveAttribute("lang", "pt-BR")
    expect(await page.evaluate(() => window.__editorHarness!.proxy.state().config)).toEqual(beforeConfig)
    expect(await host.publication.draft({ context: designContext, actor: "editor-7" })).toEqual(before)
    // Published target: changing the language POSTs only the locale and keeps the stored draft.
    await page.getByRole("group", { name: /Preview target|Alvo da prévia/ }).getByLabel("Publicado").click()
    await expect.poll(() => posts().length, { timeout: 8000 }).toBe(2)
    expect(posts()[1]!.url).toMatch(/^\/published$/)
    await expect(frameOf(page).locator("html")).toHaveAttribute("lang", "pt-BR")
    await page.getByLabel("Idioma").selectOption("en")
    await expect.poll(() => posts().length, { timeout: 8000 }).toBe(3)
    expect(posts()[2]!.url).toMatch(/^\/published$/)
    await expect(frameOf(page).locator("html")).toHaveAttribute("lang", "en")
    await expect(editorRoot(page)).toHaveAttribute("lang", "en")
    expect(await page.evaluate(() => window.__editorHarness!.proxy.state().config)).toEqual(beforeConfig)
    expect(await host.publication.draft({ context: designContext, actor: "editor-7" })).toEqual(before)
  })
})

test("captures editor screenshots in both languages, themes and widths", async ({ browser }) => {
  const directory = process.env.MORPHEUS_CAPTURE_DIR
  test.skip(!directory, "set MORPHEUS_CAPTURE_DIR to capture screenshots")
  if (!directory) return
  mkdirSync(directory, { recursive: true })
  for (const language of ["en", "pt-BR"] as const) {
    for (const theme of ["light", "dark"] as const) {
      for (const device of [{ name: "desktop", viewport: { width: 1440, height: 1000 } }, { name: "mobile", viewport: { width: 390, height: 844 } }] as const) {
        await withHost(browser, { viewport: device.viewport }, async ({ host, page, signIn }) => {
          await signIn()
          await openEditor(page, host, `lang=${language}&theme=${theme}`)
          // Chromium defers painting a cross-origin iframe that starts below the viewport. Bring the preview into
          // view and let two animation frames paint it before the full-page capture, or mobile captures stay blank.
          await page.locator("iframe").scrollIntoViewIfNeeded()
          await page.evaluate(() => new Promise<void>(resolve => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          }))
          await page.waitForTimeout(300)
          await page.screenshot({ path: join(directory, `editor-${language}-${theme}-${device.name}.png`), fullPage: true })
        })
      }
    }
  }
})
