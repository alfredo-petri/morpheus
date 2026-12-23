import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"

export interface RangeControlProps {
  readonly label: string
  readonly description?: string
  readonly value: number
  readonly min: number
  readonly max: number
  readonly step: number
  readonly unit: string
  readonly disabled?: boolean
  readonly reason?: string
  /** Resolves true when the command was accepted; a refused value snaps back to `value`. */
  readonly onCommit: (value: number) => Promise<boolean> | boolean
}

const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect
const KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"])

function normalize(value: number, min: number, max: number, step: number): number {
  if (!Number.isFinite(value)) return min
  if (value <= min) return min
  if (value >= max) return max
  const steps = Math.round((value - min) / step)
  const snapped = min + steps * step
  return Math.min(max, Math.max(min, Number(snapped.toFixed(6))))
}

/**
 * Range input with one command per gesture: intermediate `input` events only move the thumb;
 * the DOM `change` or `pointerup` that ends the gesture commits once, and each navigation key
 * commits once per key press. A refused command snaps the thumb back to the session value.
 */
export function RangeControl({ label, description, value, min, max, step, unit, disabled, reason, onCommit }: RangeControlProps) {
  const id = useId()
  const descId = useId()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [display, setDisplay] = useState(value)
  const displayRef = useRef(value)
  const valueRef = useRef(value)
  const pendingRef = useRef(value)
  const committedRef = useRef(value)
  const commitRef = useRef(onCommit)

  // Refs used by DOM event handlers follow the last committed render, never a discarded one.
  useBrowserLayoutEffect(() => {
    displayRef.current = display
    commitRef.current = onCommit
  })

  useEffect(() => {
    valueRef.current = value
    committedRef.current = value
    pendingRef.current = value
    setDisplay(value)
  }, [value])

  const commit = (next: number): void => {
    if (disabled) {
      setDisplay(valueRef.current)
      pendingRef.current = valueRef.current
      return
    }
    const bounded = normalize(next, min, max, step)
    pendingRef.current = bounded
    committedRef.current = bounded
    setDisplay(bounded)
    Promise.resolve(commitRef.current(bounded)).then(ok => {
      if (!ok) {
        const current = valueRef.current
        setDisplay(current)
        pendingRef.current = current
        committedRef.current = current
      }
    }).catch(() => {
      const current = valueRef.current
      setDisplay(current)
      pendingRef.current = current
      committedRef.current = current
    })
  }

  useBrowserLayoutEffect(() => {
    const element = inputRef.current
    if (!element) return
    const fromInput = () => {
      const next = Number(element.value)
      pendingRef.current = normalize(next, min, max, step)
      setDisplay(next)
    }
    const finishGesture = () => {
      const next = normalize(Number(element.value), min, max, step)
      if (next === committedRef.current) return
      pendingRef.current = next
      if (displayRef.current !== next) setDisplay(next)
      commit(next)
    }
    const onKey = (event: KeyboardEvent) => {
      if (!KEYS.has(event.key)) return
      if (disabled) return
      event.preventDefault()
      const current = displayRef.current
      let next = current
      switch (event.key) {
        case "ArrowLeft":
        case "ArrowDown": next = current - step; break
        case "ArrowRight":
        case "ArrowUp": next = current + step; break
        case "PageDown": next = current - step * 10; break
        case "PageUp": next = current + step * 10; break
        case "Home": next = min; break
        case "End": next = max; break
      }
      const bounded = normalize(next, min, max, step)
      if (bounded === committedRef.current && bounded === displayRef.current) return
      pendingRef.current = bounded
      if (bounded !== committedRef.current) commit(bounded)
    }
    element.addEventListener("input", fromInput)
    element.addEventListener("change", finishGesture)
    element.addEventListener("pointerup", finishGesture)
    element.addEventListener("keydown", onKey)
    return () => {
      element.removeEventListener("input", fromInput)
      element.removeEventListener("change", finishGesture)
      element.removeEventListener("pointerup", finishGesture)
      element.removeEventListener("keydown", onKey)
    }
  }, [min, max, step, disabled])

  const described = [description ? descId : undefined, reason ? `${descId}-reason` : undefined].filter(Boolean).join(" ") || undefined
  return (
    <div className="me-field">
      <label htmlFor={id}>{label}</label>
      <input
        ref={inputRef}
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={display}
        onChange={() => undefined}
        aria-valuetext={`${display}${unit}`}
        aria-disabled={disabled ? "true" : undefined}
        aria-describedby={described}
        data-single-gesture="true"
      />
      <output htmlFor={id}>{`${display}${unit}`}</output>
      {description ? <p id={descId} className="me-hint">{description}</p> : null}
      {reason ? <span id={`${descId}-reason`} className="me-reason">{reason}</span> : null}
    </div>
  )
}
