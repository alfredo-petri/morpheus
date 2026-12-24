import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { validateEditorPreviewBinding } from "../../internal/preview-binding.ts"
import { createPreviewHost, type PreviewHost } from "../../preview/client.ts"
import type { PreviewFrameProps } from "./types.ts"
import { stableSerialize } from "./stable.ts"
import { PreviewCoordinatorContext } from "./preview-coordinator.ts"
import type { PreviewWorkingGetters } from "./types.ts"

const DEFAULT_WIDTHS = [360, 768, 1280] as const
const MIN_WIDTH = 280
const MAX_WIDTH = 2560
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect
const DEFAULT_WORKING: PreviewWorkingGetters = {
  getWorkingConfig: () => null,
  getWorkingLocale: () => "en",
  getWorkingTheme: () => "system",
  getWorkingMotion: () => "full",
}

function base64Url(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
  let output = ""
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]!
    const b = index + 1 < bytes.length ? bytes[index + 1]! : 0
    const c = index + 2 < bytes.length ? bytes[index + 2]! : 0
    output += alphabet[a >> 2]
    output += alphabet[((a & 3) << 4) | (b >> 4)]
    if (index + 1 < bytes.length) output += alphabet[((b & 15) << 2) | (c >> 6)]
    if (index + 2 < bytes.length) output += alphabet[c & 63]
  }
  return output
}

function randomCorrelation(): string {
  const bytes = new Uint8Array(24)
  const source = globalThis.crypto
  if (!source || typeof source.getRandomValues !== "function") throw new TypeError("crypto.getRandomValues is required")
  source.getRandomValues(bytes)
  return base64Url(bytes)
}

function validWidth(value: number): boolean {
  return Number.isInteger(value) && value >= MIN_WIDTH && value <= MAX_WIDTH
}

/**
 * Visual preview frame: validates the host binding before mounting any iframe, generates a fresh
 * load correlation, fixes `color-scheme: light dark`, exposes the width presets and forwards the
 * three host callbacks. It never receives config, credentials or locale from the preview page.
 */
export function PreviewFrame({ options, working, onHost }: PreviewFrameProps) {
  const coordinator = useContext(PreviewCoordinatorContext)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const hostRef = useRef<PreviewHost | null>(null)
  const [width, setWidthState] = useState(options.initialWidth)
  const widthRef = useRef(options.initialWidth)
  const setWidth = (next: number | ((previous: number) => number)) => {
    const resolved = typeof next === "function" ? next(widthRef.current) : next
    widthRef.current = resolved
    setWidthState(resolved)
  }
  const [custom, setCustom] = useState(String(options.initialWidth))
  const [invalid, setInvalid] = useState(false)
  // Stable across SSR and hydration; opaque and unique per mounted frame.
  const reactId = useId()
  const name = `morpheus-preview-${reactId.replace(/[^A-Za-z0-9_-]/g, "")}`

  const optionsRef = useRef(options)
  const workingRef = useRef(working)
  const onHostRef = useRef(onHost)
  useBrowserLayoutEffect(() => {
    optionsRef.current = options
    workingRef.current = working
    onHostRef.current = onHost
  })
  const bindingKey = stableSerialize(options.binding)
  const validation = useMemo(() => validateEditorPreviewBinding(options.binding), [bindingKey])
  const widths = useMemo(() => {
    const raw = options.widths ?? DEFAULT_WIDTHS
    if (!Array.isArray(raw) || raw.length === 0 || !raw.every(value => validWidth(value))) return null
    const sorted = [...new Set(raw)].sort((a, b) => a - b)
    return sorted.length === raw.length ? sorted : null
  }, [options.widths])
  const valid = validation.ok && widths !== null && validWidth(options.initialWidth) && typeof options.title === "string" && options.title.length > 0

  useEffect(() => {
    if (!validWidth(options.initialWidth)) return
    if (widthRef.current !== options.initialWidth) {
      setWidth(options.initialWidth)
      setCustom(String(options.initialWidth))
    }
    setInvalid(false)
  }, [options.initialWidth])

  useBrowserLayoutEffect(() => {
    if (!valid || !validation.ok || widths === null) return
    const iframe = iframeRef.current
    if (!iframe) return
    const view = iframe.ownerDocument.defaultView ?? window
    const frame = {
      name,
      postMessage(message: unknown, origin: string) {
        iframe.contentWindow?.postMessage(message, origin)
      },
      get contentWindow(): Window | null {
        return iframe.contentWindow
      },
    }
    const currentWorking = (): PreviewWorkingGetters => workingRef.current ?? DEFAULT_WORKING
    let activeHost: PreviewHost | null = null
    const host = createPreviewHost(frame, validation.value, {
      document: iframe.ownerDocument,
      window: view,
      // Read the latest working getters at every submission, not the ones captured when the host was created.
      getWorkingConfig: () => currentWorking().getWorkingConfig(),
      getWorkingLocale: () => currentWorking().getWorkingLocale(),
      getWorkingTheme: () => currentWorking().getWorkingTheme(),
      getWorkingMotion: () => currentWorking().getWorkingMotion(),
      callbacks: {
        onReady: () => {
          if (coordinator && activeHost) coordinator.hostReady(activeHost)
          else optionsRef.current.callbacks?.onReady?.()
        },
        onError: error => {
          if (coordinator && activeHost) coordinator.hostError(activeHost, error)
          else optionsRef.current.callbacks?.onError?.(error)
        },
        onFocusEditor: () => {
          if (coordinator && activeHost) coordinator.hostFocusEditor(activeHost)
          else optionsRef.current.callbacks?.onFocusEditor?.()
        },
      },
    })
    activeHost = host
    hostRef.current = host
    coordinator?.attachHost(host, validation.value)
    try {
      const correlation = randomCorrelation()
      host.beginExternalLoad(correlation)
      iframe.src = host.url()
    } catch (error) {
      if (coordinator && activeHost) coordinator.hostError(activeHost, { code: "preview.timeout", reason: { phase: "initial" } })
      else optionsRef.current.callbacks?.onError?.({ code: "preview.timeout", reason: { phase: "initial" } })
      void error
    }
    onHostRef.current?.(host)
    return () => {
      if (activeHost) coordinator?.detachHost(activeHost)
      host.dispose()
      activeHost = null
      if (hostRef.current === host) hostRef.current = null
      iframe.removeAttribute("src")
      onHostRef.current?.(null)
    }
  }, [valid, bindingKey, name])

  function pickWidth(next: number, notify: boolean): void {
    if (!validWidth(next)) return
    const previous = widthRef.current
    setWidth(next)
    if (previous !== next && notify) optionsRef.current.onWidthChange?.(next)
    setCustom(String(next))
    setInvalid(false)
  }

  if (!valid) {
    return <div role="alert" data-error="editor.config-invalid">{options.title}</div>
  }

  return (
    <div className="me-stack">
      <fieldset>
        <legend>{options.title}</legend>
        <div className="me-inline" role="group" aria-label={options.title}>
          {widths.map(preset => (
            <button key={preset} type="button" aria-pressed={width === preset} onClick={() => pickWidth(preset, true)}>
              {`${preset} px`}
            </button>
          ))}
          <label>
            <input
              type="number"
              inputMode="numeric"
              min={MIN_WIDTH}
              max={MAX_WIDTH}
              step={1}
              value={custom}
              aria-label={`${options.title} ${MIN_WIDTH}–${MAX_WIDTH} px`}
              aria-invalid={invalid ? "true" : undefined}
              onChange={event => {
                const text = event.currentTarget.value
                setCustom(text)
                const parsed = Number(text)
                if (text.trim() !== "" && validWidth(parsed)) {
                  setInvalid(false)
                  pickWidth(parsed, true)
                } else {
                  setInvalid(true)
                }
              }}
              onBlur={() => {
                if (invalid) {
                  setCustom(String(width))
                  setInvalid(false)
                }
              }}
            />
            {`${MIN_WIDTH}–${MAX_WIDTH} px`}
          </label>
          {invalid ? <span className="me-reason" role="status">{`${MIN_WIDTH}–${MAX_WIDTH} px`}</span> : null}
        </div>
      </fieldset>
      <div className="me-preview-frame" role="region" aria-label={options.title} tabIndex={0}>
        <iframe
          ref={iframeRef}
          name={name}
          title={options.title}
          sandbox="allow-scripts allow-forms allow-same-origin"
          referrerPolicy="no-referrer"
          style={{ width: `${width}px`, height: "min(640px, 55vh)", colorScheme: "light dark" }}
        />
      </div>
    </div>
  )
}
