// Client of the preview page.
import { connectPreview } from "@alfredo-petri/morpheus/preview/client"

const surface = document.body
const root = document.documentElement
const roles = ["background", "text", "brand", "on-brand", "focus"].map(role => `--morpheus-color-${role}`)
const spaces = ["xs", "s", "m", "l", "xl"].map(step => `--morpheus-space-${step}`)

window.applied = []
window.received = []
window.addEventListener("message", event => { window.received.push({ origin: event.origin, data: event.data }) })
try {
  window.connection = connectPreview({
    editorOrigin: surface.dataset.editorOrigin,
    allowedVariables: [...roles, ...spaces, "--morpheus-font-heading", "--morpheus-font-body", "--morpheus-radius", "--morpheus-duration"],
    allowedRangeControls: ["--morpheus-control-reading-width"],
    apply({ theme, motion, variables, rangeControls }) {
      for (const [name, value] of Object.entries({ ...variables, ...rangeControls })) surface.style.setProperty(name, value)
      root.classList.toggle("dark", theme === "dark")
      window.applied.push({ theme, motion })
    },
  })
  window.addEventListener("keydown", event => { if (event.key === "Escape") window.connection.focusEditor() })
} catch (error) {
  window.connectError = { name: error.name, code: error.code }
}
