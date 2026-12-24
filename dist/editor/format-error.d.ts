import type { DesignError, MigrationError, PresetError } from "../core/types.ts";
import type { EditorMessages } from "./catalog-en.ts";
/** Formats one structured design, migration or preset error for already-resolved catalogs. */
export declare function formatDesignErrorWithMessages(error: DesignError | MigrationError | PresetError, messages: EditorMessages, locale: string): string;
