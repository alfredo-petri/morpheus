import type { EditorPreviewBinding } from "../preview/types.ts";
export type BindingValidation = {
    readonly ok: true;
    readonly value: EditorPreviewBinding;
} | {
    readonly ok: false;
    readonly error: {
        readonly code: "editor.config-invalid";
        readonly reason: Readonly<Record<string, unknown>>;
    };
};
/** Checks the host data for the preview before any iframe exists. The reason names the field, never its value. */
export declare function validateEditorPreviewBinding(binding: unknown): BindingValidation;
