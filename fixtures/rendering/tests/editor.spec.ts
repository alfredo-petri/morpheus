import type { Browser, BrowserContext, BrowserContextOptions, Frame, Page } from "@playwright/test"
import { expect, test } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { mkdirSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { referenceManifest, resolveDesign } from "@alfredo-petri/morpheus/core"
import type { DesignConfig } from "@alfredo-petri/morpheus/core"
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
      await target.goto(`${host.editorOrigin}/login${query}`)
      await target.waitForFunction(() => "harness" in window || location.pathname === "/editor")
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
    await expect(page.locator(`#${described!.split(" ")[0]}`)).toContainText(/violates/i)
    await page.getByRole("group", { name: "Preview effects" }).getByLabel("Off").click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.controls?.previewEffects)).toBe("off")
    await expect(compact).not.toHaveAttribute("aria-disabled")
    await compact.click()
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.preferences.product?.controls?.density)).toBe("compact")
    await expect(page.getByRole("radio", { name: "On" })).toHaveAttribute("aria-disabled", "true")

    // Back to Editorial through the select, keys restore width and suspend product choices.
    await page.locator('select').filter({ hasText: "Technical Editorial" }).selectOption("editorial")
    await expect.poll(() => page.evaluate(() => window.__editorHarness!.proxy.state().config?.activePattern)).toBe("editorial")
    await expect(page.getByText("Suspended preferences")).toBeVisible()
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
    await page.getByRole("group", { name: "work" }).getByLabel("Grid").click()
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
    await page.getByRole("group", { name: "work" }).getByLabel("Grid").click()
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
    await page.getByRole("group", { name: "work" }).getByLabel("Grid").click()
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

test("axe WCAG 2.2, languages and themes on desktop and mobile (C14, C17)", async ({ browser }) => {
  for (const language of ["en", "pt-BR"] as const) {
    for (const theme of ["light", "dark"] as const) {
      await withHost(browser, { viewport: { width: 1280, height: 900 } }, async ({ host, page, signIn }) => {
        await signIn()
        await openEditor(page, host, `lang=${language}&theme=${theme}`)
        await expect(editorRoot(page)).toHaveAttribute("lang", language)
        await expect(editorRoot(page)).toHaveAttribute("data-editor-theme", theme)
        await expect(frameOf(page).locator("html")).toHaveAttribute("lang", language)
        await expect(frameOf(page).locator("html")).toHaveAttribute("data-morpheus-theme", theme)
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"])
          .analyze()
        expect(results.violations, `${language} ${theme}: ${JSON.stringify(results.violations)}`).toEqual([])
        // Contrast of the reason text in both themes is checked by axe; verify computed colors differ.
        const colors = await page.evaluate(() => {
          const root = document.querySelector('[class^="morpheus-editor-"]') as HTMLElement
          return { background: getComputedStyle(root).backgroundColor, color: getComputedStyle(root).color }
        })
        expect(colors.background).not.toBe(colors.color)
      })
    }
  }

  await withHost(browser, { viewport: { width: 390, height: 844 } }, async ({ host, page, signIn }) => {
    await signIn()
    await openEditor(page, host, "lang=pt-BR&theme=dark")
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(1)
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"])
      .analyze()
    expect(results.violations, JSON.stringify(results.violations)).toEqual([])
  })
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
    await page.getByRole("button", { name: "Compare" }).click()
    await expect(page.locator("main")).toContainText("activePattern")
    await expect(page.locator("main")).toContainText("identity.brand.h")
    await page.locator('select').filter({ hasText: "Technical Editorial" }).selectOption("editorial")
    await expect(page.locator("main")).toContainText("Working changes (not saved)")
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
