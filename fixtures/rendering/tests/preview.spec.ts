import type { Browser, BrowserContext, BrowserContextOptions, Frame, Page } from "@playwright/test"
import { expect, test } from "@playwright/test"
import { referenceManifest, resolveDesign, type DesignConfig } from "@alfredo-petri/morpheus/core"
import { capabilities } from "../src/lib/design.ts"
import { createHost, context as designContext, draft, published, type Host, type HostOptions } from "../preview/host.ts"
import { startOrigins } from "../preview/origins.ts"

interface Harness {
  readonly binding: { readonly csrf: { readonly token: string } }
  readonly working: { config: DesignConfig; locale: string; theme: string; motion: string }
  readonly events: unknown[]
  readonly sent: { origin: string; data: unknown }[]
  readonly received: { origin: string; data: { type: string; nonce?: string } }[]
  readonly host: {
    url(): string
    submitStructural(options?: { locale?: string }): Promise<unknown>
    navigate(target: { path: string }, options?: { locale?: string }): Promise<unknown>
  }
  readonly iframe: HTMLIFrameElement
  mount(options?: { timeoutMs?: number; colorScheme?: string | null }): void
  load(): void
  logout(token?: string): Promise<number>
  edit(identity: Partial<DesignConfig["identity"]>): void
  update(): void
}
interface PreviewWindow extends Window {
  readonly firstPaint: { background: string; duration: string }
  readonly applied: { theme: string; motion: string }[]
  readonly received: { origin: string; data: unknown }[]
  readonly connection: { reportError(error: { code: string }): void }
  readonly connectError?: { name: string; code: string }
}
declare const harness: Harness

const PREVIEW = "https://preview.example.com:4443"
const EDITOR = "https://editor.example.com:5173"
const STUDIO = "https://studio.example.com:5173"

const rgb = (hex: string) => `rgb(${[1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16)).join(", ")})`
function colors(config: DesignConfig) {
  const result = resolveDesign({ context: designContext, capabilities, manifest: referenceManifest, config })
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  const { light, dark } = result.value.tokens.color
  return { light: { background: rgb(light.background.$value.hex), brand: light.brand.$value.hex }, dark: { background: rgb(dark.background.$value.hex), brand: dark.brand.$value.hex } }
}

interface Opened {
  readonly host: Host
  readonly context: BrowserContext
  readonly page: Page
  /** Signs in on both origins and opens the editor in this page. */
  signIn(page?: Page, query?: string): Promise<void>
}

/** Submits a form from the document of `page`. */
const submitForm = (page: Page, action: string, fields: Record<string, string> = {}) => page.evaluate(values => {
  const form = document.createElement("form")
  form.method = "post"
  form.action = values.action
  for (const [name, text] of Object.entries(values.fields)) {
    const input = document.createElement("input")
    input.name = name
    input.value = text
    form.append(input)
  }
  document.body.append(form)
  form.submit()
}, { action, fields })

/** Runs one test against its own pair of origins. */
async function withHost(browser: Browser, options: HostOptions & { context?: BrowserContextOptions }, run: (opened: Opened) => Promise<void>) {
  const { context: contextOptions, ...hostOptions } = options
  const host = await createHost(hostOptions)
  const origins = await startOrigins(host.handlers)
  const context = await browser.newContext({ ignoreHTTPSErrors: true, proxy: { server: origins.proxy }, ...contextOptions })
  try {
    const page = await context.newPage()
    const signIn = async (target: Page = page, query = "") => {
      await target.goto(`${host.editorOrigin}/blank`)
      await submitForm(target, `${host.editorOrigin}/login${query}`)
      await target.waitForFunction(() => "harness" in window)
    }
    await run({ host, context, page, signIn })
  } finally {
    await context.close()
    await origins.close()
  }
}

const mount = (page: Page, options: { timeoutMs?: number; colorScheme?: string | null } = {}) => page.evaluate(value => harness.mount(value), options)
const events = (page: Page) => page.evaluate(() => [...harness.events])
const submit = (page: Page, options: { locale?: string } = {}) => page.evaluate(value => harness.host.submitStructural(value), options)
const frameOf = (page: Page): Frame => {
  const frame = page.frames()[1]
  if (!frame) throw new Error("The iframe is not mounted")
  return frame
}
/** Mounts the preview and waits for its first ready. */
async function open(page: Page, options: { timeoutMs?: number; colorScheme?: string | null } = {}) {
  await mount(page, options)
  await expect.poll(() => events(page)).toEqual(["ready"])
  return frameOf(page)
}
const variable = (frame: Frame, name: string) => frame.evaluate(key => getComputedStyle(document.body).getPropertyValue(key).trim(), name)
const variant = (frame: Frame, section: string) => frame.locator(`[data-section="${section}"]`).getAttribute("data-variant")

for (const sameSite of ["Lax", "Strict"] as const) {
  test(`host-only cookies with SameSite=${sameSite} follow the iframe GET and the editor POST, and never cross origins (C15)`, async ({ browser }) => {
    await withHost(browser, { sameSite }, async ({ host, context, page, signIn }) => {
      await signIn()
      const frame = await open(page)
      expect(await submit(page)).toEqual({ ok: true })
      const requests = host.previewRequests()
      expect(requests.map(request => request.method)).toEqual(["GET", "POST"])
      for (const request of requests) expect(request.cookie).toMatch(/^__Host-preview=[\w-]+$/)
      expect(requests[0]?.origin).toBeUndefined()
      expect(requests[1]?.origin).toBe(EDITOR)
      await page.goto(`${EDITOR}/empty`)
      expect(host.log.filter(entry => entry.site === "editor").every(entry => !entry.cookie.includes("__Host-preview"))).toBe(true)
      const stored = await context.cookies()
      expect(stored.map(cookie => [cookie.name, cookie.domain, cookie.httpOnly, cookie.secure, cookie.path]).sort()).toEqual([
        ["__Host-admin", "editor.example.com", true, true, "/"], ["__Host-preview", "preview.example.com", true, true, "/"],
      ])
      expect(frame.isDetached()).toBe(true)
    })
  })
}

test("morpheus.localhost keeps the same site in this engine and system (C15)", async ({ browser }) => {
  const names = { previewOrigin: "https://preview.morpheus.localhost:4443", editorOrigins: ["https://editor.morpheus.localhost:5173"], registrableDomain: "morpheus.localhost", development: true }
  await withHost(browser, names, async ({ host, page, signIn }) => {
    await signIn()
    await open(page)
    expect(await submit(page)).toEqual({ ok: true })
    expect(host.previewRequests().every(request => request.cookie.startsWith("__Host-preview="))).toBe(true)
  })
})

test("control: a cookie of another site is held back from the iframe and the POST (C15)", async ({ browser }) => {
  const seen: { method: string; cookie: string }[] = []
  const other = "https://preview.other.com:4443"
  const origins = await startOrigins({
    [EDITOR]: (_request, response) => { response.setHeader("content-type", "text/html"); response.end(`<iframe name="p" src="${other}/frame"></iframe><form method="post" target="p" action="${other}/frame"></form>`) },
    [other]: (request, response) => {
      if (request.url === "/frame") seen.push({ method: request.method ?? "", cookie: request.headers.cookie ?? "" })
      response.writeHead(200, { "content-type": "text/html", "set-cookie": "__Host-preview=1; Secure; Path=/; HttpOnly; SameSite=Lax" }).end("ok")
    },
  })
  const context = await browser.newContext({ ignoreHTTPSErrors: true, proxy: { server: origins.proxy } })
  try {
    const page = await context.newPage()
    await page.goto(`${other}/first`)
    await page.goto(EDITOR)
    await page.evaluate(() => document.querySelector("form")!.submit())
    await expect.poll(() => seen).toEqual([{ method: "GET", cookie: "" }, { method: "POST", cookie: "" }])
  } finally {
    await context.close()
    await origins.close()
  }
})

test("the first load echoes its correlation once and exposes no credential in the URL, page or messages (C15)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, page, signIn }) => {
    const headers: Record<string, string>[] = []
    page.on("response", response => { if (response.url().startsWith(`${PREVIEW}/preview?`)) headers.push(response.headers()) })
    await signIn()
    const frame = await open(page)
    const { url, token, received, sent } = await page.evaluate(() => ({ url: harness.host.url(), token: harness.binding.csrf.token, received: harness.received, sent: harness.sent }))
    const correlation = new URL(url).searchParams.get("morpheus_load")!
    expect(url).toBe(`${PREVIEW}/preview?morpheus_load=${correlation}`)
    expect(host.previewRequests().map(request => request.url)).toEqual([`/preview?morpheus_load=${correlation}`])
    expect(received).toEqual([{ origin: PREVIEW, data: { type: "morpheus:ready", protocol: 1, nonce: correlation } }])
    expect(sent).toEqual([])
    const page$ = await frame.evaluate(() => ({
      html: document.documentElement.outerHTML,
      withoutScripts: [...document.querySelectorAll("*")].filter(element => element.tagName !== "SCRIPT").flatMap(element => [...element.attributes].map(attribute => attribute.value)).join("\n"),
      slot: Symbol.for("morpheus.preview.bootstrap") in globalThis,
      cookie: document.cookie,
    }))
    expect(page$.slot).toBe(false)
    expect(page$.cookie).toBe("")
    expect(page$.html.split(correlation)).toHaveLength(2)
    expect(page$.withoutScripts).not.toContain(correlation)
    for (const secret of [token, "editor-7", ...host.log.flatMap(entry => entry.cookie.split("; ").map(pair => pair.split("=")[1] ?? "").filter(Boolean))]) expect(page$.html).not.toContain(secret)
    expect(headers[0]).toMatchObject({ "cache-control": "private, no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" })
    expect(headers[0]?.["content-security-policy"]).toContain(`frame-ancestors ${EDITOR}`)
  })
})

test("a structural POST shows the working design without saving it, and published ignores it (C15, C17)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, page, signIn }) => {
    await signIn()
    await open(page)
    expect(await variant(frameOf(page), "work")).toBe("bento")
    await page.evaluate(() => { harness.working.config = { ...harness.working.config, activePattern: "editorial" } })
    expect(await submit(page)).toEqual({ ok: true })
    expect(await variant(frameOf(page), "work")).toBe("list")
    const stored = await host.publication.draft({ context: designContext, actor: "editor-7" })
    expect(stored.ok && stored.value).toMatchObject({ config: draft, draftVersion: 3 })
    expect(await page.evaluate(() => harness.host.navigate({ path: "/published" }))).toEqual({ ok: true })
    expect(await variable(frameOf(page), "--morpheus-color-brand")).toBe(colors(published).light.brand)
    // The form left the editor document, and only the answer crossed as a message.
    expect(await page.evaluate(() => document.querySelectorAll("form").length)).toBe(0)
    expect(await page.evaluate(() => harness.sent)).toEqual([])
    expect(await page.evaluate(() => harness.host.navigate({ path: "/compare" }))).toEqual({ ok: true })
    // The comparison is of the stored draft with the head, not of the working design.
    expect(await frameOf(page).locator("#changes").textContent()).toBe("activePattern,identity.brand.h")
  })
})

for (const field of ["submit", "action", "method", "target", "remove", "append", "setAttribute", "elements", "parentNode"]) {
  test(`the CSRF field may be called ${field} (round 19 item 9)`, async ({ browser }) => {
    await withHost(browser, { csrfField: field }, async ({ host, page, signIn }) => {
      await signIn()
      await open(page)
      expect(await submit(page)).toEqual({ ok: true })
      expect(host.previewRequests().at(-1)).toMatchObject({ method: "POST", url: "/preview", origin: EDITOR })
      expect(await page.evaluate(() => document.querySelectorAll("form").length)).toBe(0)
    })
  })
}

test("a wrong CSRF token, a wrong Origin or an ended administrative session is refused without reads (C15, round 19 item 5)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, context, page, signIn }) => {
    await signIn()
    await open(page)
    host.reads.length = 0
    const post = async (from: string, token: string) => {
      const other = await context.newPage()
      await other.goto(from)
      await submitForm(other, `${PREVIEW}/preview`, { csrf: token, nonce: "n".repeat(24) })
      await other.waitForURL(`${PREVIEW}/preview`)
      const failure = await other.locator("#failure").textContent()
      await other.close()
      return failure
    }
    const token = await page.evaluate(() => harness.binding.csrf.token)
    expect(await post(`${EDITOR}/blank`, "x".repeat(43))).toBe("preview.csrf-invalid")
    expect(await post(`${PREVIEW}/blank`, token)).toBe("preview.origin-rejected")
    expect(await submit(page, { locale: "fr" })).toEqual({ ok: false, error: { code: "preview.locale-unavailable" } })
    expect(host.reads).toEqual([])

    expect(await page.evaluate(() => harness.logout())).toBe(204)
    expect(await submit(page)).toEqual({ ok: false, error: { code: "preview.session-invalid" } })
    await page.evaluate(() => { harness.events.length = 0; harness.load() })
    await expect.poll(() => events(page)).toEqual([{ code: "preview.session-invalid" }])
    expect(host.reads).toEqual([])
  })
})

for (const [policy, accepted] of [
  ["strict-origin-when-cross-origin", true], ["origin-when-cross-origin", true], ["origin", true], ["no-referrer", false], ["same-origin", false],
] as const) {
  test(`the editor Referrer-Policy ${policy} ${accepted ? "keeps" : "removes"} the Origin of the POST (C15)`, async ({ browser }) => {
    await withHost(browser, {}, async ({ host, page, signIn }) => {
      await signIn(page, `?referrer=${policy}`)
      await open(page)
      host.reads.length = 0
      expect(await submit(page)).toEqual(accepted ? { ok: true } : { ok: false, error: { code: "preview.origin-rejected" } })
      // Engines differ in how they hide it: `Origin: null` or no header at all.
      expect(accepted ? [EDITOR] : ["null", undefined]).toContain(host.previewRequests().at(-1)?.origin)
      expect(host.reads).toEqual(accepted ? ["draft.read"] : [])
    })
  })
}

test("the preview session stays in its organization and administrative POSTs check Origin and CSRF (round 1 items 2 and 7)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, context, page, signIn }) => {
    await signIn()
    await open(page)
    host.reads.length = 0
    const other = await context.newPage()
    await other.goto(`${PREVIEW}/other?morpheus_load=${"o".repeat(24)}`)
    expect(await other.locator("#failure").textContent()).toBe("preview.session-invalid")
    expect(host.reads).toEqual([])

    // The preview is the same site: the browser attaches the administrative cookie to its forms.
    for (const path of ["/logout", "/login"]) {
      const attacker = await context.newPage()
      await attacker.goto(`${PREVIEW}/blank`)
      const answer = attacker.waitForResponse(`${EDITOR}${path}`)
      await submitForm(attacker, `${EDITOR}${path}`)
      expect((await answer).status(), path).toBe(403)
      expect(host.log.at(-1)).toMatchObject({ site: "editor", method: "POST", url: path, origin: PREVIEW, cookie: expect.stringContaining("__Host-admin=") })
      await attacker.close()
    }
    expect(await page.evaluate(() => harness.logout("x".repeat(43)))).toBe(403)
    // A valid admin cookie and CSRF token from the preview Origin are still refused because Origin must be the editor.
    const adminCsrf = await page.evaluate(() => JSON.parse(document.getElementById("data")!.textContent!).adminCsrf as string)
    const forgedLogout = await context.request.post(`${EDITOR}/logout`, {
      headers: { origin: PREVIEW, "x-csrf-token": adminCsrf }, failOnStatusCode: false,
    })
    expect(forgedLogout.status()).toBe(403)
    expect(host.log.at(-1)).toMatchObject({ site: "editor", method: "POST", url: "/logout", origin: PREVIEW, cookie: expect.stringContaining("__Host-admin=") })
    expect(await submit(page)).toEqual({ ok: true })
    expect(await page.evaluate(() => harness.logout())).toBe(204)
    expect(await submit(page)).toEqual({ ok: false, error: { code: "preview.session-invalid" } })
  })
})

test("a mute answer leaves no trace in the next document, and Back after a runtime error is reported once (round 1 item 1)", async ({ browser }) => {
  test.setTimeout(60_000)
  await withHost(browser, {}, async ({ host, page, signIn }) => {
    await signIn()
    const healthy = async (seconds: number) => {
      await page.waitForTimeout(seconds * 1000)
      const before = await frameOf(page).evaluate(() => (window as unknown as PreviewWindow).applied.length)
      await page.evaluate(() => harness.update())
      await expect.poll(() => frameOf(page).evaluate(() => (window as unknown as PreviewWindow).applied.length)).toBe(before + 1)
      await frameOf(page).locator("#inside").focus()
      await page.keyboard.press("Escape")
      await expect.poll(() => events(page).then(list => list.at(-1))).toBe("focus")
    }
    host.muteNext(1)
    await mount(page, { timeoutMs: 1500 })
    await expect.poll(() => events(page)).toEqual([{ code: "preview.timeout", reason: { phase: "initial" } }])
    await page.evaluate(() => { harness.events.length = 0; harness.load() })
    await expect.poll(() => events(page)).toEqual(["ready"])
    await healthy(5)
    expect(await events(page)).toEqual(["ready", "focus"])

    host.muteNext(1)
    expect(await submit(page)).toEqual({ ok: false, error: { code: "preview.timeout" } })
    await page.evaluate(() => { harness.events.length = 0 })
    expect(await submit(page)).toEqual({ ok: true })
    await healthy(5)
    expect(await events(page)).toEqual(["ready", "focus"])

    // Back from a page that reported an error to a first GET that no longer answers.
    await page.evaluate(() => { harness.events.length = 0; harness.load() })
    await expect.poll(() => events(page)).toEqual(["ready"])
    expect(await submit(page)).toEqual({ ok: true })
    await page.waitForTimeout(300)
    await frameOf(page).evaluate(() => { (window as unknown as PreviewWindow).connection.reportError({ code: "preview.config-invalid" }) })
    await expect.poll(() => events(page)).toHaveLength(3)
    host.muteNext(1)
    await page.evaluate(() => { harness.events.length = 0; window.history.back() })
    await page.waitForTimeout(5000)
    expect(await events(page)).toEqual([{ code: "preview.superseded", reason: { phase: "history" } }])
  })
})

test("a locale changes only by POST and the next GET keeps it (C15, C17)", async ({ browser }) => {
  await withHost(browser, {}, async ({ page, signIn }) => {
    await signIn()
    await open(page)
    expect(await frameOf(page).locator("html").getAttribute("lang")).toBe("en")
    expect(await submit(page, { locale: "pt-BR" })).toEqual({ ok: true })
    expect(await frameOf(page).locator("html").getAttribute("lang")).toBe("pt-BR")
    expect(await page.evaluate(() => harness.host.navigate({ path: "/published" }, { locale: "es" }))).toEqual({ ok: true })
    await page.evaluate(() => { harness.events.length = 0; harness.load() })
    await expect.poll(() => events(page)).toEqual(["ready"])
    expect(await frameOf(page).locator("html").getAttribute("lang")).toBe("es")
    // An error page answers once, and never with ready.
    await page.evaluate(() => { harness.received.length = 0; harness.working.config = { ...harness.working.config, activePattern: "missing" } })
    expect(await submit(page)).toEqual({ ok: false, error: { code: "preview.config-invalid" } })
    expect(await page.evaluate(() => harness.received.map(message => message.data.type))).toEqual(["morpheus:error"])
  })
})

test("before the session, one editor gets a typed error and several get no message at all (C15)", async ({ browser }) => {
  for (const editorOrigins of [[EDITOR], [EDITOR, STUDIO]]) {
    await withHost(browser, { editorOrigins }, async ({ page, signIn }) => {
      const policies: string[] = []
      page.on("response", response => {
        const url = new URL(response.url())
        if (url.origin === PREVIEW && url.pathname === "/preview") policies.push(response.headers()["content-security-policy"] ?? "")
      })
      await signIn()
      expect(await page.evaluate(() => harness.logout())).toBe(204)
      await mount(page, { timeoutMs: 3000 })
      const single = editorOrigins.length === 1
      const error = single ? { code: "preview.session-invalid" } : { code: "preview.timeout", reason: { phase: "initial" } }
      await expect.poll(() => events(page)).toEqual([error])
      expect(await submit(page)).toEqual({ ok: false, error: { code: single ? "preview.session-invalid" : "preview.timeout" } })
      expect(await page.evaluate(() => harness.received.length)).toBe(single ? 2 : 0)
      expect(await frameOf(page).evaluate(() => (window as unknown as PreviewWindow).connectError)).toEqual(single ? undefined : { name: "PreviewBootstrapError", code: "preview.bootstrap-invalid" })
      expect(policies).toHaveLength(2)
      for (const policy of policies) expect(policy).toMatch(new RegExp(`frame-ancestors ${editorOrigins.join(" ")}$`))
    })
  }
})

test("another allowed editor cannot frame the preview of this session (C15)", async ({ browser }) => {
  await withHost(browser, { editorOrigins: [EDITOR, STUDIO] }, async ({ context, page, signIn }) => {
    await signIn()
    await open(page)
    const other = await context.newPage()
    await other.goto(`${STUDIO}/empty`)
    await other.evaluate(({ preview }) => new Promise<void>(resolve => {
      const frame = document.createElement("iframe")
      const scope = window as unknown as { messages: number }
      scope.messages = 0
      window.addEventListener("message", () => { scope.messages++ })
      frame.addEventListener("load", () => resolve())
      frame.src = `${preview}/preview?morpheus_load=${"s".repeat(24)}`
      document.body.append(frame)
      setTimeout(resolve, 2000)
    }), { preview: PREVIEW })
    await other.waitForTimeout(500)
    expect(await other.evaluate(() => (window as unknown as { messages: number }).messages)).toBe(0)
  })
})

test("updates follow the media after each change and never undo the reduced floor (C15, C17)", async ({ browser }) => {
  await withHost(browser, { context: { colorScheme: "light", reducedMotion: "no-preference" } }, async ({ page, signIn }) => {
    await signIn()
    const frame = await open(page)
    const surface = () => frame.evaluate(() => ({
      background: getComputedStyle(document.body).backgroundColor, duration: getComputedStyle(document.getElementById("moving")!).transitionDuration,
      brand: getComputedStyle(document.body).getPropertyValue("--morpheus-color-brand").trim(),
    }))
    const next = { ...draft, identity: { ...draft.identity, brand: { l: 0.5, c: 0.12, h: 150 } } }
    const expected = colors(next)
    await page.evaluate(brand => harness.edit({ brand }), next.identity.brand)
    await expect.poll(surface).toEqual({ background: expected.light.background, brand: expected.light.brand, duration: "0.2s" })
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" })
    await expect.poll(surface).toEqual({ background: expected.dark.background, brand: expected.dark.brand, duration: "0s" })
    await page.evaluate(() => harness.update())
    await expect.poll(() => frame.evaluate(() => (window as unknown as PreviewWindow).applied.length)).toBeGreaterThanOrEqual(3)
    expect(await surface()).toMatchObject({ background: expected.dark.background, duration: "0s" })
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" })
    await expect.poll(surface).toMatchObject({ background: expected.light.background, duration: "0.2s" })
    // Explicit reduction needs no media.
    await page.evaluate(() => { harness.working.motion = "reduced"; harness.update() })
    await expect.poll(surface).toMatchObject({ duration: "0s" })
    // Only the closed update crossed the windows.
    const crossed = await frame.evaluate(() => (window as unknown as PreviewWindow).received)
    expect(crossed.every(message => message.origin === EDITOR)).toBe(true)
    for (const text of ["activePattern", "preferences", "locale", "schemaVersion", "editor-7"]) expect(JSON.stringify(crossed)).not.toContain(text)
  })
})

test("the last update survives an editor reload and a second tab, and never reaches a published page (round 19 item 2)", async ({ browser }) => {
  await withHost(browser, {}, async ({ context, page, signIn }) => {
    await signIn()
    await open(page)
    const edited = { l: 0.5, c: 0.12, h: 150 }
    const brand = colors({ ...draft, identity: { ...draft.identity, brand: edited } }).light.brand
    const shown = (target: Page) => variable(frameOf(target), "--morpheus-color-brand")

    // A second tab with the same cookies.
    const second = await context.newPage()
    await second.goto(`${EDITOR}/editor`)
    await second.waitForFunction(() => "harness" in window)
    await open(second)
    await page.evaluate(value => harness.edit({ brand: value }), edited)
    await expect.poll(() => shown(page)).toBe(brand)
    expect(await shown(second)).toBe(colors(draft).light.brand)
    // The correlation of one tab means nothing in the other.
    const foreign = await page.evaluate(() => harness.received[0]!.data.nonce!)
    await frameOf(second).evaluate(({ nonce, origin }) => { window.parent.postMessage({ type: "morpheus:focus-editor", protocol: 1, nonce }, origin) }, { nonce: foreign, origin: EDITOR })

    await page.evaluate(() => harness.load())
    await expect.poll(() => events(page)).toEqual(["ready", "ready"])
    await expect.poll(() => shown(page)).toBe(brand)
    // Reload of the iframe itself: same correlation, so only the update comes back.
    await frameOf(page).evaluate(() => { location.reload() })
    await expect.poll(() => page.evaluate(() => harness.received.length)).toBe(3)
    await expect.poll(() => shown(page)).toBe(brand)
    expect(await events(page)).toEqual(["ready", "ready"])
    expect(await events(second)).toEqual(["ready"])

    expect(await page.evaluate(() => harness.host.navigate({ path: "/published" }))).toEqual({ ok: true })
    await page.evaluate(() => { harness.sent.length = 0; harness.update() })
    await page.waitForTimeout(200)
    expect(await page.evaluate(() => harness.sent)).toEqual([])
    expect(await shown(page)).toBe(colors(published).light.brand)
    // The POST back to the draft renders the working design by itself.
    expect(await page.evaluate(() => harness.host.navigate({ path: "/preview" }))).toEqual({ ok: true })
    expect(await frameOf(page).evaluate(() => (window as unknown as PreviewWindow).applied)).toEqual([])
    expect(await shown(page)).toBe(brand)
  })
})

test("a late message of the previous document is ignored after an editor reload (C15)", async ({ browser }) => {
  await withHost(browser, {}, async ({ page, signIn }) => {
    await signIn()
    await open(page)
    const old = await page.evaluate(() => harness.received[0]!.data.nonce!)
    await page.evaluate(() => { harness.events.length = 0; harness.load() })
    await expect.poll(() => events(page)).toEqual(["ready"])
    await frameOf(page).evaluate(({ nonce, origin }) => {
      for (const type of ["morpheus:error", "morpheus:focus-editor"]) window.parent.postMessage({ type, protocol: 1, nonce, ...(type === "morpheus:error" ? { code: "preview.config-invalid" } : {}) }, origin)
    }, { nonce: old, origin: EDITOR })
    await page.waitForTimeout(200)
    expect(await events(page)).toEqual(["ready"])
  })
})

test("browser Back after structural submissions is reported, and a submission synchronises again (round 19 item 8)", async ({ browser }) => {
  await withHost(browser, {}, async ({ page, signIn }) => {
    await signIn()
    await open(page)
    expect(await submit(page)).toEqual({ ok: true })
    await page.waitForTimeout(300)
    const history = { code: "preview.superseded", reason: { phase: "history" } }
    // Going back from the submission lands on the first GET, which speaks again with its old correlation.
    await page.evaluate(() => { harness.events.length = 0; window.history.back() })
    await expect.poll(() => events(page), { timeout: 8000 }).toEqual([history])
    expect(await submit(page)).toEqual({ ok: true })
    expect((await events(page)).at(-1)).toBe("ready")
    await page.evaluate(() => harness.edit({ brand: { l: 0.5, c: 0.12, h: 150 } }))
    await expect.poll(() => frameOf(page).evaluate(() => (window as unknown as PreviewWindow).applied.length)).toBe(1)
  })
})

test("theme and motion are right on the first paint of GET and POST without touching any storage (C15, C17)", async ({ browser }) => {
  const palette = colors(draft)
  for (const [colorScheme, reducedMotion, background, duration] of [
    ["dark", "reduce", palette.dark.background, "0s"], ["light", "no-preference", palette.light.background, "0.2s"],
  ] as const) {
    await withHost(browser, { context: { colorScheme, reducedMotion } }, async ({ page, signIn }) => {
      await signIn()
      await page.evaluate(() => { localStorage.setItem("theme", "light") })
      await open(page)
      const paint = () => frameOf(page).evaluate(() => ({
        paint: (window as unknown as PreviewWindow).firstPaint, theme: document.documentElement.dataset.morpheusTheme, dark: document.documentElement.className,
        motion: document.documentElement.dataset.morpheusMotion, storage: localStorage.length + sessionStorage.length,
      }))
      // `system` and `full` stay as chosen; the media decide.
      const expected = { paint: { background, duration }, theme: "system", dark: "", motion: "full", storage: 0 }
      expect(await paint()).toEqual(expected)
      expect(await submit(page)).toEqual({ ok: true })
      expect(await paint()).toEqual(expected)
      await page.evaluate(() => { harness.working.theme = "dark"; harness.working.motion = "reduced" })
      expect(await submit(page)).toEqual({ ok: true })
      expect(await paint()).toEqual({ paint: { background: palette.dark.background, duration: "0s" }, theme: "dark", dark: "dark", motion: "reduced", storage: 0 })
      expect(await page.evaluate(() => localStorage.getItem("theme"))).toBe("light")
    })
  }
})

test("a system preview follows the system, not the color-scheme of the editor (round 19 item 7)", async ({ browser }) => {
  const palette = colors(draft)
  for (const system of ["light", "dark"] as const) {
    for (const scheme of ["light", "dark", "light dark"]) {
      await withHost(browser, { context: { colorScheme: system } }, async ({ page, signIn }) => {
        await signIn(page, `?scheme=${encodeURIComponent(scheme)}`)
        const frame = await open(page)
        const { background } = await frame.evaluate(() => (window as unknown as PreviewWindow).firstPaint)
        expect(background, `system ${system}, editor ${scheme}`).toBe(palette[system].background)
      })
    }
  }
})

test("neither side reads the document, storage or cookies of the other (C15)", async ({ browser }) => {
  await withHost(browser, {}, async ({ page, signIn }) => {
    await signIn()
    await page.evaluate(() => { localStorage.setItem("private", "admin"); sessionStorage.setItem("private", "admin") })
    const frame = await open(page)
    const blocked = (read: string) => `(() => { try { return String(${read}) } catch (error) { return error.name } })()`
    for (const read of ["window.parent.document.title", "window.parent.localStorage.length", "window.top.document.cookie"]) expect(await frame.evaluate(blocked(read))).toBe("SecurityError")
    for (const read of ["harness.iframe.contentWindow.document.title", "harness.iframe.contentWindow.localStorage.length"]) expect(await page.evaluate(blocked(read))).toBe("SecurityError")
    expect(await page.evaluate(() => harness.iframe.contentDocument)).toBeNull()
    expect(await frame.evaluate(() => [localStorage.getItem("private"), sessionStorage.getItem("private"), document.cookie])).toEqual([null, null, ""])
    // The sandbox keeps the preview from moving the editor.
    await frame.evaluate(() => { try { window.top!.location.href = "about:blank" } catch { /* refused */ } })
    await page.waitForTimeout(200)
    expect(page.url()).toBe(`${EDITOR}/editor`)
  })
})

test("Escape inside the preview gives the focus back to the editor (C15)", async ({ browser }) => {
  await withHost(browser, {}, async ({ page, signIn }) => {
    await signIn()
    const frame = await open(page)
    await frame.locator("#inside").focus()
    await page.keyboard.press("Escape")
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("first")
    expect(await events(page)).toEqual(["ready", "focus"])
  })
})

test("Escape inside a bound error page returns focus to the editor (round 5 item 3)", async ({ browser }) => {
  await withHost(browser, {}, async ({ host, page, signIn }) => {
    await signIn()
    const frame = await open(page)
    await page.evaluate(() => {
      harness.events.length = 0
      harness.working.config = { ...harness.working.config, activePattern: "missing" }
    })
    expect(await submit(page)).toEqual({ ok: false, error: { code: "preview.config-invalid" } })
    await expect(frameOf(page).locator("#failure")).toContainText("preview.config-invalid")
    await expect.poll(() => events(page)).toEqual([{ code: "preview.config-invalid" }])
    await frameOf(page).locator("#inside").focus()
    await page.keyboard.press("Escape")
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("first")
    expect(await events(page)).toEqual([{ code: "preview.config-invalid" }, "focus"])
    void frame
    void host
  })
})

test("an identity change reaches the page in at most 100 ms at p95 (C15)", async ({ browser }) => {
  await withHost(browser, {}, async ({ page, signIn }) => {
    await signIn()
    const frame = await open(page)
    const samples: number[] = []
    for (let index = 0; index < 20; index++) {
      const sent = await page.evaluate(radius => {
        harness.edit({ radius })
        return performance.timeOrigin + performance.getEntriesByName("morpheus:update-sent").at(-1)!.startTime
      }, index * 0.5)
      await expect.poll(() => frame.evaluate(() => (window as unknown as PreviewWindow).applied.length)).toBe(index + 1)
      samples.push(await frame.evaluate(() => performance.timeOrigin + performance.getEntriesByName("morpheus:update-applied").at(-1)!.startTime) - sent)
    }
    samples.sort((a, b) => a - b)
    test.info().annotations.push({ type: "latency", description: `p95 ${samples[18]!.toFixed(1)} ms, max ${samples[19]!.toFixed(1)} ms` })
    expect(samples[18]).toBeLessThanOrEqual(100)
  })
})
