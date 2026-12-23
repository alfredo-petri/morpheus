import { useEffect, useState } from "react"
import type { EditorPreviewBinding } from "@alfredo-petri/morpheus/preview"
import { DesignEditor } from "@alfredo-petri/morpheus/react/editor"
import { EditorProxy, type EditorProxyConfig } from "../lib/editor-proxy.ts"

interface AppData {
  readonly binding: EditorPreviewBinding
  readonly proxy: EditorProxyConfig
}

declare global {
  interface Window {
    __editorHarness?: {
      readonly proxy: EditorProxy
      readonly binding: EditorPreviewBinding
      readonly proxyConfig: EditorProxyConfig
    }
  }
}

/** Fixture island: connects the browser proxy and mounts the public DesignEditor over it. */
export default function EditorApp() {
  const [state, setState] = useState<{ proxy: EditorProxy; binding: EditorPreviewBinding } | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    let proxy: EditorProxy | null = null
    const source = document.getElementById("editor-app-data")?.textContent
    if (!source) {
      setFailed(true)
      return undefined
    }
    const data = JSON.parse(source) as AppData
    void EditorProxy.connect(data.proxy).then(connected => {
      if (!active) {
        void connected.dispose()
        return
      }
      proxy = connected
      window.__editorHarness = { proxy: connected, binding: data.binding, proxyConfig: data.proxy }
      setState({ proxy: connected, binding: data.binding })
    }).catch(() => {
      if (active) setFailed(true)
    })
    return () => {
      active = false
      if (proxy) void Promise.resolve(proxy.dispose()).catch(() => undefined)
    }
  }, [])

  if (failed) return <p role="alert">editor proxy unavailable</p>
  if (!state) return <p>Loading editor</p>
  return <DesignEditor session={state.proxy} preview={state.binding} onWidthChange={() => undefined} />
}
