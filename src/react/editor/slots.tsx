import { useId } from "react"
import type { EditorSlotProps } from "./types.ts"

function descriptionOf(props: EditorSlotProps, id: string, base?: string) {
  const ids = [base, props.description ? id : undefined].filter((value): value is string => value !== undefined)
  return {
    node: props.description ? <p id={id} className="me-hint">{props.description}</p> : null,
    describedBy: ids.length > 0 ? ids.join(" ") : undefined,
  }
}

/** Native accessible button slot; `onAction` is ignored while disabled and the reason stays focusable. */
export function EditorButton(props: EditorSlotProps) {
  const desc = useId()
  const { node, describedBy } = descriptionOf(props, desc)
  return (
    <span className="me-inline">
      <button
        type="button"
        aria-disabled={props.disabled ? "true" : undefined}
        aria-describedby={describedBy}
        onClick={() => { if (!props.disabled) props.onAction?.() }}
      >
        {props.children ?? props.label}
      </button>
      {node}
    </span>
  )
}

/** Native accessible dialog slot; the overlay, focus trap and focus return live in DesignEditor. */
export function EditorDialog(props: EditorSlotProps) {
  if (!props.open) return null
  const titleId = useId()
  const descId = useId()
  return (
    <dialog open aria-modal="true" aria-labelledby={props.label ? titleId : undefined} aria-describedby={props.description ? descId : undefined}>
      {props.label ? <h2 id={titleId}>{props.label}</h2> : null}
      {props.description ? <p id={descId}>{props.description}</p> : null}
      {props.children}
    </dialog>
  )
}

/** Native radio group slot: a disabled option stays focusable with its reason in `aria-describedby`. */
export function EditorRadioGroup(props: EditorSlotProps) {
  const groupId = useId()
  const name = `me-radio-${groupId.replace(/[^A-Za-z0-9_-]/g, "")}`
  const descId = useId()
  const options = props.options ?? []
  const { node, describedBy } = descriptionOf(props, descId)
  return (
    <fieldset aria-describedby={describedBy}>
      {props.label ? <legend>{props.label}</legend> : null}
      {node}
      {options.map((option, index) => {
        const reasonId = `${descId}-reason-${index}`
        const reason = option.disabled && option.reason ? option.reason : undefined
        const described = [reason ? reasonId : undefined].filter(Boolean).join(" ")
        return (
          <div key={option.value} className="me-field">
            <label className="me-option" data-disabled={option.disabled ? "true" : undefined}>
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={props.value === option.value}
                aria-disabled={option.disabled ? "true" : undefined}
                aria-describedby={described || undefined}
                onChange={() => {
                  if (option.disabled) return
                  if (props.value !== option.value) props.onValueChange?.(option.value)
                }}
              />
              <span>{option.label}</span>
            </label>
            {reason ? <span id={reasonId} className="me-reason">{reason}</span> : null}
          </div>
        )
      })}
    </fieldset>
  )
}

/** Native select slot; only enabled, known option values reach `onValueChange`. */
export function EditorSelect(props: EditorSlotProps) {
  const selectId = useId()
  const descId = useId()
  const options = props.options ?? []
  const { node, describedBy } = descriptionOf(props, descId)
  return (
    <div className="me-field">
      {props.label ? <label htmlFor={selectId}>{props.label}</label> : null}
      <select
        id={selectId}
        value={props.value ?? ""}
        aria-disabled={props.disabled ? "true" : undefined}
        aria-describedby={describedBy}
        onChange={event => {
          if (props.disabled) return
          const value = event.currentTarget.value
          const option = options.find(candidate => candidate.value === value)
          if (!option || option.disabled) return
          if (value !== props.value) props.onValueChange?.(value)
        }}
      >
        {options.map(option => (
          <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>
        ))}
      </select>
      {node}
      {options.filter(option => option.disabled && option.reason).map(option => (
        <span key={option.value} className="me-reason">{option.label}: {option.reason}</span>
      ))}
    </div>
  )
}

export const nativeEditorComponents = {
  button: EditorButton,
  dialog: EditorDialog,
  radioGroup: EditorRadioGroup,
  select: EditorSelect,
} as const
