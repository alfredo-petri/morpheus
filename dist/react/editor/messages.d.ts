import type { EditorError, EditorMessages, HostManifestLabels } from "../../editor/index.ts";
export declare function messageFor(messages: EditorMessages, key: string, fallbackKey?: string): string;
export declare function enumLabel(messages: EditorMessages, value: string, fallbackKey?: string): string;
export declare function patternLabel(messages: EditorMessages, labels: HostManifestLabels, pattern: string): string;
export declare function controlLabel(messages: EditorMessages, labels: HostManifestLabels, pattern: string, control: string): string;
export declare function sectionLabel(messages: EditorMessages, section: string): string;
export declare function variantLabel(messages: EditorMessages, labels: HostManifestLabels, variant: string, pattern?: string): string;
export declare function labeledError(error: EditorError | string, messages: EditorMessages, locale: string, reason?: Readonly<Record<string, unknown>>): string;
export declare function errorMessage(messages: EditorMessages, code: string): string;
export declare function policyReason(error: {
    readonly code: string;
    readonly reason?: Readonly<Record<string, unknown>>;
    readonly errors?: readonly {
        readonly code: string;
        readonly path?: readonly (string | number)[];
        readonly reason?: Readonly<Record<string, unknown>>;
    }[];
}, messages: EditorMessages, locale: string): string;
