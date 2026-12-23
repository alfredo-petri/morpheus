import type { EditorSlotProps } from "./types.ts";
/** Native accessible button slot; `onAction` is ignored while disabled and the reason stays focusable. */
export declare function EditorButton(props: EditorSlotProps): import("react").JSX.Element;
/** Native accessible dialog slot; the overlay, focus trap and focus return live in DesignEditor. */
export declare function EditorDialog(props: EditorSlotProps): import("react").JSX.Element | null;
/** Native radio group slot: a disabled option stays focusable with its reason in `aria-describedby`. */
export declare function EditorRadioGroup(props: EditorSlotProps): import("react").JSX.Element;
/** Native select slot; only enabled, known option values reach `onValueChange`. */
export declare function EditorSelect(props: EditorSlotProps): import("react").JSX.Element;
export declare const nativeEditorComponents: {
    readonly button: typeof EditorButton;
    readonly dialog: typeof EditorDialog;
    readonly radioGroup: typeof EditorRadioGroup;
    readonly select: typeof EditorSelect;
};
