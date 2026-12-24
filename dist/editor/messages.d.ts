import type { DesignError, MigrationError, PresetError, ErrorCode } from "../core/types.ts";
import type { EditorErrorCode } from "./types.ts";
import { type EditorMessages } from "./catalog-en.ts";
export type { EditorMessages } from "./catalog-en.ts";
export declare const editorMessages: Readonly<Record<"en" | "pt-BR", EditorMessages>>;
/** Localized text for one structured design, migration or preset error; never echoes free text. */
export declare function formatDesignError(error: DesignError | MigrationError | PresetError, messages?: EditorMessages, locale?: string): string;
export declare const errorMessage: (messages: EditorMessages, code: EditorErrorCode | ErrorCode | string, fallback?: EditorErrorCode) => string;
