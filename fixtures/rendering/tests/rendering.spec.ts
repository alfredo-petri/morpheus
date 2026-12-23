import AxeBuilder from "@axe-core/playwright"
import { expect, test } from "@playwright/test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { resolution } from "../src/lib/design.ts"

const root = fileURLToPath(new URL("..", import.meta.url))
const base = "http://127.0.0.1:4137"
const color = resolution.tokens.color
const palette = {
  light: {
    background: color.light.background.$value.hex,
    text: color.light.text.$value.hex,
    brand: color.light.brand.$value.hex,
    onBrand: color.light.onBrand.$value.hex,
  },
  dark: {
    background: color.dark.background.$value.hex,
    text: color.dark.text.$value.hex,
    brand: color.dark.brand.$value.hex,
    onBrand: color.dark.onBrand.$value.hex,
  },
}
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]

function channels(value: string): [number, number, number] {
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(value)
  if (!match) throw new Error(`Expected an rgb color, got ${value}`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function hexChannels(hex: string): [number, number, number] {
  return [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16)) as [number, number, number]
}

function expectColor(actual: string, expectedHex: string) {
  expect(channels(actual)).toEqual(hexChannels(expectedHex))
}

function luminance([r, g, b]: [number, number, number]): number {
  const [red, green, blue] = [r, g, b].map(value => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const [high, low] = [luminance(a), luminance(b)].sort((left, right) => right - left) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

function mediaStub(initial: { dark: boolean; reduced: boolean }) {
  const state = { ...initial, darkListeners: new Set<() => void>(), reducedListeners: new Set<() => void>() }
  const original = window.matchMedia.bind(window)
  const scope = window as unknown as {
    __mediaState: typeof state
    __setDark: (value: boolean) => void
    __setReduced: (value: boolean) => void
  }
  scope.__mediaState = state
  scope.__setDark = value => {
    state.dark = value
    for (const listener of [...state.darkListeners]) listener()
  }
  scope.__setReduced = value => {
    state.reduced = value
    for (const listener of [...state.reducedListeners]) listener()
  }
  window.matchMedia = ((query: string) => {
    if (query === "(prefers-color-scheme: dark)") {
      return {
        get matches() { return state.dark },
        media: query,
        onchange: null,
        addEventListener: (_: string, listener: () => void) => { state.darkListeners.add(listener) },
        removeEventListener: (_: string, listener: () => void) => { state.darkListeners.delete(listener) },
        addListener: (listener: () => void) => { state.darkListeners.add(listener) },
        removeListener: (listener: () => void) => { state.darkListeners.delete(listener) },
        dispatchEvent: () => true,
      } as unknown as MediaQueryList
    }
    if (query === "(prefers-reduced-motion: reduce)") {
      return {
        get matches() { return state.reduced },
        media: query,
        onchange: null,
        addEventListener: (_: string, listener: () => void) => { state.reducedListeners.add(listener) },
        removeEventListener: (_: string, listener: () => void) => { state.reducedListeners.delete(listener) },
        addListener: (listener: () => void) => { state.reducedListeners.add(listener) },
        removeListener: (listener: () => void) => { state.reducedListeners.delete(listener) },
        dispatchEvent: () => true,
      } as unknown as MediaQueryList
    }
    return original(query)
  }) as typeof window.matchMedia
}

test("build output, theme asset and compiled Tailwind utilities follow the contract (C3/C5)", () => {
  const en = readFileSync(join(root, "dist/en/index.html"), "utf8")
  const pt = readFileSync(join(root, "dist/pt-BR/index.html"), "utf8")
  expect(en).toContain('<html lang="en"')
  expect(pt).toContain('<html lang="pt-BR"')
  for (const html of [en, pt]) {
    expect(html).toContain('data-morpheus-pattern="editorial"')
    expect(html).toContain('data-morpheus-control-motion="none"')
    expect(html).not.toContain('data-morpheus-org=')
    const style = /<main[^>]*\sstyle="([^"]*)"/.exec(html)?.[1] ?? ""
    expect(style).toContain("--morpheus-radius: 6px")
    expect(style).toContain("--morpheus-font-body")
    expect(style).not.toContain("--morpheus-duration")
    expect(style).not.toContain("200ms")
  }
  const system = readFileSync(join(root, "dist/system/index.html"), "utf8")
  expect(system).toContain("@media (prefers-color-scheme: dark)")
  expect(system).toContain("@media (prefers-reduced-motion: reduce)")
  const reduced = readFileSync(join(root, "dist/reduced/index.html"), "utf8")
  expect(reduced).toContain('data-morpheus-motion="reduced"')

  const cssFiles = readdirSync(join(root, "dist/_astro")).filter(file => file.endsWith(".css"))
  expect(cssFiles.length).toBeGreaterThan(0)
  const css = cssFiles.map(file => readFileSync(join(root, "dist/_astro", file), "utf8")).join("\n")
  expect(css).toMatch(/bg-morpheus-brand[^{]*\{[^}]*background-color:\s*var\(--morpheus-color-brand\)/)
  expect(css).toMatch(/duration-morpheus[^{]*\{[^}]*transition-duration:\s*var\(--morpheus-duration\)/)
  expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/)
  expect(css).toMatch(/transition-duration:\s*(?:0ms|0s)/)
  expect(css).toContain("morpheus-motion=reduced")

  const theme = readFileSync(join(root, "node_modules/@alfredo-petri/morpheus/dist/tailwind/theme.css"), "utf8")
  expect(theme).toContain("@theme inline")
  for (const token of [
    "--color-morpheus-background", "--color-morpheus-text", "--color-morpheus-brand",
    "--color-morpheus-on-brand", "--color-morpheus-focus", "--font-morpheus-heading",
    "--font-morpheus-body", "--radius-morpheus", "--spacing-morpheus-xs",
  ]) expect(theme).toContain(`${token}:`)
  expect(theme).not.toContain("duration-morpheus")
  for (const hostVariable of ["--primary:", "--primary-foreground:", "--background:", "--foreground:", "--ring:"]) {
    expect(theme).not.toContain(hostVariable)
  }
})

for (const [path, language] of [["/en/", "en"], ["/pt-BR/", "pt-BR"]] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`${language} ${theme}: Tailwind utilities, shadcn bridge contrast and axe WCAG 2.2 (C3/C6)`, async ({ page }) => {
      await page.goto(path)
      if (theme === "dark") {
        await page.locator("#toggle-theme").click()
        await expect(page.locator("html")).toHaveClass(/dark/)
      }
      const paletteFor = palette[theme]
      await expect(page.locator("#surface-main")).toHaveCSS("background-color", `rgb(${hexChannels(paletteFor.background).join(", ")})`)
      await expect(page.locator("#surface-main")).toHaveCSS("color", `rgb(${hexChannels(paletteFor.text).join(", ")})`)
      await expect(page.locator("#brand-swatch")).toHaveCSS("background-color", `rgb(${hexChannels(paletteFor.brand).join(", ")})`)
      await expect(page.locator("#brand-swatch")).toHaveCSS("color", `rgb(${hexChannels(paletteFor.onBrand).join(", ")})`)
      await expect(page.locator("#toggle-theme")).toHaveCSS("background-color", `rgb(${hexChannels(paletteFor.brand).join(", ")})`)
      await expect(page.locator("#surface-main")).toHaveCSS("padding", "16px")
      await expect(page.locator("#reason")).toHaveCSS("padding", "8px")
      await expect(page.locator("#reason")).toHaveCSS("border-radius", "6px")
      await expect(page.locator("#surface-main")).toHaveCSS("font-family", /Inter/)
      const headingFont = await page.locator("h1").evaluate(element => getComputedStyle(element).fontFamily)
      expect(headingFont).toContain("Fraunces")

      const reason = await page.locator("#reason").evaluate(element => {
        const style = getComputedStyle(element)
        return { color: style.color, background: style.backgroundColor }
      })
      expectColor(reason.color, paletteFor.text)
      expectColor(reason.background, paletteFor.background)
      expect(contrastRatio(channels(reason.color), channels(reason.background))).toBeGreaterThanOrEqual(4.5)
      // Theme toggling starts the duration-morpheus color transitions; wait for them so axe samples final colors.
      await expect.poll(() => page.evaluate(() => document.getAnimations().every(animation => animation.playState === "finished"))).toBe(true)

      const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()
      expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
      expect(await page.locator("html").getAttribute("lang")).toBe(language)
    })
  }
}

test("inherit follows a dark ancestor from first paint without writing localStorage (C4/C5)", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("theme", "dark")
    const original = Storage.prototype.setItem
    const scope = window as unknown as { __themeWrites: number; __earlyBackground: string | null }
    scope.__themeWrites = 0
    scope.__earlyBackground = null
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === "theme") scope.__themeWrites++
      return original.call(this, key, value)
    }
    window.addEventListener("DOMContentLoaded", () => {
      const element = document.getElementById("surface-main")
      scope.__earlyBackground = element ? getComputedStyle(element).backgroundColor : null
    })
  })
  await page.goto("/en/", { waitUntil: "domcontentloaded" })
  expect(await page.evaluate(() => (window as unknown as { __earlyBackground: string }).__earlyBackground))
    .toBe(`rgb(${hexChannels(palette.dark.background).join(", ")})`)
  await page.waitForLoadState("load")
  await expect.poll(() => page.locator("#island-surface").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-color-background"))).toBe(palette.dark.background)

  await page.locator("#toggle-theme").click()
  await expect(page.locator("html")).not.toHaveClass(/dark/)
  await expect.poll(() => page.locator("#island-surface").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-color-background"))).toBe(palette.light.background)
  expect(await page.evaluate(() => (window as unknown as { __themeWrites: number }).__themeWrites)).toBe(0)
  expect(await page.evaluate(() => localStorage.getItem("theme"))).toBe("dark")
  expect(await page.locator("#island-surface").getAttribute("class")).not.toContain("dark")
})

test("system theme resolves by prefers-color-scheme on the first paint of GET without scripts (C5)", async ({ browser }) => {
  for (const theme of ["dark", "light"] as const) {
    const context = await browser.newContext({ colorScheme: theme })
    const page = await context.newPage()
    await page.addInitScript(() => {
      window.addEventListener("DOMContentLoaded", () => {
        const element = document.getElementById("surface-main")
        ;(window as unknown as { __earlyBackground: string | null }).__earlyBackground =
          element ? getComputedStyle(element).backgroundColor : null
      })
    })
    await page.goto(`${base}/system/`, { waitUntil: "domcontentloaded" })
    const expected = `rgb(${hexChannels(palette[theme].background).join(", ")})`
    expect(await page.evaluate(() => (window as unknown as { __earlyBackground: string }).__earlyBackground)).toBe(expected)
    await page.waitForLoadState("load")
    await expect(page.locator("#surface-main")).toHaveCSS("background-color", expected)
    expect(await page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(false)
    expect(await page.locator("#surface-main").getAttribute("style")).not.toContain("--morpheus-duration")
    await context.close()
  }
})

test("SSR system dark first painted frames during hydration never show the light palette", async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: "dark" })
  const page = await context.newPage()
  await page.addInitScript(() => {
    const frames: Array<{ background: string; inlineBackground: string; inlineDuration: string; pattern: string | null }> = []
    const scope = window as unknown as { __morpheusFrames: typeof frames }
    scope.__morpheusFrames = frames
    const record = () => {
      const island = document.getElementById("system-island")
      if (island) {
        const style = getComputedStyle(island)
        frames.push({
          background: style.backgroundColor,
          inlineBackground: (island as HTMLElement).style.getPropertyValue("--morpheus-color-background"),
          inlineDuration: (island as HTMLElement).style.getPropertyValue("--morpheus-duration"),
          pattern: island.getAttribute("data-morpheus-pattern"),
        })
      }
      requestAnimationFrame(record)
    }
    requestAnimationFrame(record)
  })
  await page.goto(`${base}/system/`)
  await page.waitForFunction(() => document.getElementById("system-island")?.hasAttribute("data-morpheus-pattern"))
  await expect.poll(() => page.locator("#system-island").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-color-background"))).toBe(palette.dark.background)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  const frames = await page.evaluate(() => (window as unknown as {
    __morpheusFrames: Array<{ background: string; inlineBackground: string; inlineDuration: string; pattern: string | null }>
  }).__morpheusFrames)
  expect(frames.length).toBeGreaterThan(0)
  const lightBackground = `rgb(${hexChannels(palette.light.background).join(", ")})`
  const darkBackground = `rgb(${hexChannels(palette.dark.background).join(", ")})`
  expect(frames.some(frame => frame.inlineBackground === palette.light.background || frame.background === lightBackground)).toBe(false)
  expect(frames.some(frame => frame.background === darkBackground)).toBe(true)
  const hydrated = frames.filter(frame => frame.pattern !== null)
  expect(hydrated.length).toBeGreaterThan(0)
  for (const frame of hydrated) {
    expect(frame.inlineBackground).toBe(palette.dark.background)
    expect(frame.inlineDuration).toBe("200ms")
    expect(frame.background).toBe(darkBackground)
  }
  await context.close()
})

test("reduced motion floor, explicit selector and Tailwind attribute recipe compute 0ms without emulateMedia (C6)", async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener("DOMContentLoaded", () => {
      const element = document.getElementById("server-transition")
      ;(window as unknown as { __earlyDuration: string | null }).__earlyDuration =
        element ? getComputedStyle(element).transitionDuration : null
    })
  })
  await page.goto("/reduced/", { waitUntil: "domcontentloaded" })
  expect(await page.evaluate(() => (window as unknown as { __earlyDuration: string }).__earlyDuration)).toBe("0s")
  expect(await page.locator("#surface-main").getAttribute("style")).not.toContain("--morpheus-duration")
  expect(await page.locator("#surface-main").getAttribute("style")).not.toContain("200ms")
  expect(await page.locator("#surface-main").getAttribute("data-morpheus-motion")).toBe("reduced")
  await expect(page.locator("#server-transition")).toHaveCSS("transition-duration", "0s")

  await page.goto("/en/")
  await expect(page.locator("#server-transition")).toHaveCSS("transition-duration", "0.2s")
  expect(await page.locator("#surface-main").getAttribute("style")).not.toContain("--morpheus-duration")
  await expect(page.locator("#recipe-transition")).toHaveCSS("transition-duration", "0.2s")
  await page.locator("#recipe-transition").evaluate(element => element.setAttribute("data-morpheus-motion", "reduced"))
  await expect(page.locator("#recipe-transition")).toHaveCSS("transition-duration", "0s")
  await page.locator("#surface-main").evaluate(element => element.setAttribute("data-morpheus-motion", "reduced"))
  await expect(page.locator("#server-transition")).toHaveCSS("transition-duration", "0s")
})

test("MorpheusSurface never writes full duration inline under reduced media and reacts to media changes (C4/C6)", async ({ page }) => {
  await page.addInitScript(mediaStub, { dark: false, reduced: true })
  await page.goto("/en/")
  await expect.poll(() => page.locator("#island-surface").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-duration"))).toBe("0ms")
  expect(await page.locator("#island-surface").getAttribute("style")).not.toContain("200ms")
  await expect(page.locator("#react-transition")).toHaveCSS("transition-duration", "0s")

  await page.evaluate(() => (window as unknown as { __setReduced: (value: boolean) => void }).__setReduced(false))
  await expect.poll(() => page.locator("#island-surface").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-duration"))).toBe("200ms")
  await expect(page.locator("#react-transition")).toHaveCSS("transition-duration", "0.2s")
  await page.evaluate(() => (window as unknown as { __setReduced: (value: boolean) => void }).__setReduced(true))
  await expect.poll(() => page.locator("#island-surface").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-duration"))).toBe("0ms")
  await expect(page.locator("#react-transition")).toHaveCSS("transition-duration", "0s")
})

test("MorpheusSurface system theme reacts to prefers-color-scheme changes without touching the host stylesheet (C4)", async ({ page }) => {
  await page.addInitScript(mediaStub, { dark: false, reduced: false })
  await page.goto("/system/")
  await expect.poll(() => page.locator("#system-island").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-color-background"))).toBe(palette.light.background)
  await page.evaluate(() => (window as unknown as { __setDark: (value: boolean) => void }).__setDark(true))
  await expect.poll(() => page.locator("#system-island").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-color-background"))).toBe(palette.dark.background)
  await expect(page.locator("#system-island")).toHaveCSS("background-color", `rgb(${hexChannels(palette.dark.background).join(", ")})`)
  await expect(page.locator("#surface-main")).toHaveCSS("background-color", `rgb(${hexChannels(palette.light.background).join(", ")})`)
})

test("React without any stylesheet provides motion, explicit reduced motion and runtime media changes (C4/C6)", async ({ page }) => {
  const html = readFileSync(join(root, "dist/react-only/index.html"), "utf8")
  expect(html).not.toContain("rel=\"stylesheet\"")
  for (const style of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) expect(style[1]).not.toContain("--morpheus")
  expect(html).not.toContain("--morpheus-duration: 200ms")
  expect(html).not.toContain("--morpheus-duration: 0ms")
  await page.goto("/react-only/")
  await expect.poll(() => page.locator("#island-full").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-duration"))).toBe("200ms")
  expect(await page.locator("#island-full").evaluate(element =>
    getComputedStyle(element).getPropertyValue("--morpheus-duration").trim())).toBe("200ms")
  await expect(page.locator("#island-full #react-transition")).toHaveCSS("transition-duration", "0.2s")
  expect(await page.locator("#island-full").evaluate(element =>
    getComputedStyle(element).getPropertyValue("--morpheus-color-background").trim())).toBe(palette.light.background)
  await expect(page.locator("#island-reduced #react-transition")).toHaveCSS("transition-duration", "0s")
  expect(await page.locator("#island-reduced").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-duration"))).toBe("0ms")
})

test("MorpheusSurface without a stylesheet reacts to prefers-reduced-motion changes in both directions (C4/C6)", async ({ page }) => {
  await page.addInitScript(mediaStub, { dark: false, reduced: true })
  await page.goto("/react-only/")
  await expect.poll(() => page.locator("#island-full").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-duration"))).toBe("0ms")
  await expect(page.locator("#island-full #react-transition")).toHaveCSS("transition-duration", "0s")
  expect(await page.locator("#island-full").evaluate(element =>
    getComputedStyle(element).getPropertyValue("--morpheus-duration").trim())).toBe("0ms")
  await page.evaluate(() => (window as unknown as { __setReduced: (value: boolean) => void }).__setReduced(false))
  await expect.poll(() => page.locator("#island-full").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-duration"))).toBe("200ms")
  await expect(page.locator("#island-full #react-transition")).toHaveCSS("transition-duration", "0.2s")
  expect(await page.locator("#island-reduced").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-duration"))).toBe("0ms")
  await expect(page.locator("#island-reduced #react-transition")).toHaveCSS("transition-duration", "0s")
  await page.evaluate(() => (window as unknown as { __setReduced: (value: boolean) => void }).__setReduced(true))
  await expect.poll(() => page.locator("#island-full").evaluate(element =>
    (element as HTMLElement).style.getPropertyValue("--morpheus-duration"))).toBe("0ms")
  expect(await page.locator("#island-full").evaluate(element =>
    getComputedStyle(element).getPropertyValue("--morpheus-duration").trim())).toBe("0ms")
})
