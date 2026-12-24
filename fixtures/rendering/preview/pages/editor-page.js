// Editor document around `createPreviewHost`, with the iframe a visual editor would mount.
import { referenceManifest, resolveDesign } from "@alfredo-petri/morpheus/core"
import { toCssVariables } from "@alfredo-petri/morpheus/css"
import { createPreviewHost } from "@alfredo-petri/morpheus/preview/client"

const { binding, adminCsrf, config, capabilities } = JSON.parse(document.getElementById("data").textContent)
const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replaceAll("+", "-").replaceAll("/", "_")
const working = { config, locale: "en", theme: "system", motion: "full" }
const events = []
const sent = []
const received = []
let element = null
let host = null

window.addEventListener("message", event => { received.push({ origin: event.origin, data: event.data }) })

function updateOf(next) {
  const result = resolveDesign({ context: next.context, capabilities, manifest: referenceManifest, config: next })
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  const sets = toCssVariables(result.value)
  const pick = (map, controls) => Object.fromEntries(Object.entries(map).filter(([name]) => name.startsWith("--morpheus-control-") === controls))
  const group = theme => ({ full: pick(sets[theme].full, false), reduced: pick(sets[theme].reduced, false) })
  return { theme: working.theme, motion: working.motion, variables: { light: group("light"), dark: group("dark") }, rangeControls: pick(sets.light.full, true) }
}

window.harness = {
  binding, working, events, sent, received,
  get host() { return host },
  get iframe() { return element },
  /** Status of the administrative sign-out, with the given token or the right one. */
  logout: async (token = adminCsrf) => (await fetch("/logout", { method: "POST", headers: { "x-csrf-token": token } })).status,
  /** Mounts the iframe and arms its first load. `colorScheme` null leaves the inherited one. */
  mount({ timeoutMs, colorScheme = "light dark" } = {}) {
    element = document.createElement("iframe")
    element.name = `morpheus-preview-${random()}`
    element.title = "Preview"
    element.setAttribute("sandbox", "allow-scripts allow-forms allow-same-origin")
    element.setAttribute("referrerpolicy", "no-referrer")
    element.style.cssText = `width: 768px; height: 500px;${colorScheme === null ? "" : ` color-scheme: ${colorScheme};`}`
    document.getElementById("frame").append(element)
    host = createPreviewHost({
      name: element.name,
      postMessage: (message, origin) => { sent.push({ origin, data: message }); element.contentWindow.postMessage(message, origin) },
      get contentWindow() { return element.contentWindow },
    }, binding, {
      document, window, ...(timeoutMs === undefined ? {} : { timeoutMs }),
      getWorkingConfig: () => working.config, getWorkingLocale: () => working.locale,
      getWorkingTheme: () => working.theme, getWorkingMotion: () => working.motion,
      callbacks: {
        onReady: () => events.push("ready"),
        onError: error => events.push(error),
        onFocusEditor: () => { events.push("focus"); document.getElementById("first").focus() },
      },
    })
    this.load()
  },
  load() {
    host.beginExternalLoad(random())
    element.src = host.url()
  },
  /** Changes the working design as a slider would, without saving. */
  edit(identity) {
    working.config = { ...working.config, identity: { ...working.config.identity, ...identity } }
    host.update(updateOf(working.config))
  },
  update: () => { host.update(updateOf(working.config)) },
}
