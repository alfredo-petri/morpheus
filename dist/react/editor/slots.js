import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId } from "react";
function descriptionOf(props, id, base) {
    const ids = [base, props.description ? id : undefined].filter((value) => value !== undefined);
    return {
        node: props.description ? _jsx("p", { id: id, className: "me-hint", children: props.description }) : null,
        describedBy: ids.length > 0 ? ids.join(" ") : undefined,
    };
}
/** Native accessible button slot; `onAction` is ignored while disabled and the reason stays focusable. */
export function EditorButton(props) {
    const desc = useId();
    const { node, describedBy } = descriptionOf(props, desc);
    return (_jsxs("span", { className: "me-inline", children: [_jsx("button", { type: "button", "aria-disabled": props.disabled ? "true" : undefined, "aria-describedby": describedBy, onClick: () => { if (!props.disabled)
                    props.onAction?.(); }, children: props.children ?? props.label }), node] }));
}
/** Native accessible dialog slot; the overlay, focus trap and focus return live in DesignEditor. */
export function EditorDialog(props) {
    if (!props.open)
        return null;
    const titleId = useId();
    const descId = useId();
    return (_jsxs("dialog", { open: true, "aria-modal": "true", "aria-labelledby": props.label ? titleId : undefined, "aria-describedby": props.description ? descId : undefined, children: [props.label ? _jsx("h2", { id: titleId, children: props.label }) : null, props.description ? _jsx("p", { id: descId, children: props.description }) : null, props.children] }));
}
/** Native radio group slot: a disabled option stays focusable with its reason in `aria-describedby`. */
export function EditorRadioGroup(props) {
    const groupId = useId();
    const name = `me-radio-${groupId.replace(/[^A-Za-z0-9_-]/g, "")}`;
    const descId = useId();
    const options = props.options ?? [];
    const { node, describedBy } = descriptionOf(props, descId);
    return (_jsxs("fieldset", { "aria-describedby": describedBy, children: [props.label ? _jsx("legend", { children: props.label }) : null, node, options.map((option, index) => {
                const reasonId = `${descId}-reason-${index}`;
                const reason = option.disabled && option.reason ? option.reason : undefined;
                const described = [reason ? reasonId : undefined].filter(Boolean).join(" ");
                return (_jsxs("div", { className: "me-field", children: [_jsxs("label", { className: "me-option", "data-disabled": option.disabled ? "true" : undefined, children: [_jsx("input", { type: "radio", name: name, value: option.value, checked: props.value === option.value, "aria-disabled": option.disabled ? "true" : undefined, "aria-describedby": described || undefined, onChange: () => {
                                        if (option.disabled)
                                            return;
                                        if (props.value !== option.value)
                                            props.onValueChange?.(option.value);
                                    } }), _jsx("span", { children: option.label })] }), reason ? _jsx("span", { id: reasonId, className: "me-reason", children: reason }) : null] }, option.value));
            })] }));
}
/** Native select slot; only enabled, known option values reach `onValueChange`. */
export function EditorSelect(props) {
    const selectId = useId();
    const descId = useId();
    const options = props.options ?? [];
    const { node, describedBy } = descriptionOf(props, descId);
    return (_jsxs("div", { className: "me-field", children: [props.label ? _jsx("label", { htmlFor: selectId, children: props.label }) : null, _jsx("select", { id: selectId, value: props.value ?? "", "aria-disabled": props.disabled ? "true" : undefined, "aria-describedby": describedBy, onChange: event => {
                    if (props.disabled)
                        return;
                    const value = event.currentTarget.value;
                    const option = options.find(candidate => candidate.value === value);
                    if (!option || option.disabled)
                        return;
                    if (value !== props.value)
                        props.onValueChange?.(value);
                }, children: options.map(option => (_jsx("option", { value: option.value, disabled: option.disabled, children: option.label }, option.value))) }), node, options.filter(option => option.disabled && option.reason).map(option => (_jsxs("span", { className: "me-reason", children: [option.label, ": ", option.reason] }, option.value)))] }));
}
export const nativeEditorComponents = {
    button: EditorButton,
    dialog: EditorDialog,
    radioGroup: EditorRadioGroup,
    select: EditorSelect,
};
