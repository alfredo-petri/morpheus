import { z } from "zod";
import type { PreviewErrorCode, PreviewMessage } from "./types.ts";
export declare function isPageErrorCode(code: unknown): code is PreviewErrorCode;
export declare const updateSchema: z.ZodObject<{
    theme: z.ZodEnum<{
        light: "light";
        dark: "dark";
        system: "system";
    }>;
    motion: z.ZodEnum<{
        full: "full";
        reduced: "reduced";
    }>;
    variables: z.ZodObject<{
        light: z.ZodObject<{
            full: z.ZodRecord<z.ZodTemplateLiteral<`--morpheus-${string}`>, z.ZodString>;
            reduced: z.ZodRecord<z.ZodTemplateLiteral<`--morpheus-${string}`>, z.ZodString>;
        }, z.core.$strict>;
        dark: z.ZodObject<{
            full: z.ZodRecord<z.ZodTemplateLiteral<`--morpheus-${string}`>, z.ZodString>;
            reduced: z.ZodRecord<z.ZodTemplateLiteral<`--morpheus-${string}`>, z.ZodString>;
        }, z.core.$strict>;
    }, z.core.$strict>;
    rangeControls: z.ZodRecord<z.ZodTemplateLiteral<`--morpheus-control-${string}`>, z.ZodString>;
}, z.core.$strict>;
/** Messages of the preview page to the editor. */
export declare const pageMessageSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    type: z.ZodLiteral<"morpheus:ready">;
    protocol: z.ZodLiteral<1>;
    nonce: z.ZodString & z.ZodType<string, string, z.core.$ZodTypeInternals<string, string>>;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"morpheus:error">;
    protocol: z.ZodLiteral<1>;
    nonce: z.ZodString & z.ZodType<string, string, z.core.$ZodTypeInternals<string, string>>;
    code: z.ZodCustom<"preview.origin-rejected" | "preview.session-invalid" | "preview.csrf-invalid" | "preview.unauthorized" | "preview.invalid-authorization" | "preview.read-denied" | "preview.compare-denied" | "preview.locale-unavailable" | "preview.config-invalid" | "preview.snapshot-invalid" | "preview.draft-not-found" | "preview.published-not-found" | "preview.superseded" | "preview.timeout" | "preview.disposed", "preview.origin-rejected" | "preview.session-invalid" | "preview.csrf-invalid" | "preview.unauthorized" | "preview.invalid-authorization" | "preview.read-denied" | "preview.compare-denied" | "preview.locale-unavailable" | "preview.config-invalid" | "preview.snapshot-invalid" | "preview.draft-not-found" | "preview.published-not-found" | "preview.superseded" | "preview.timeout" | "preview.disposed">;
    reason: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnion<readonly [z.ZodUnion<readonly [z.ZodString, z.ZodNumber, z.ZodBoolean, z.ZodNull]>, z.ZodArray<z.ZodUnion<readonly [z.ZodString, z.ZodNumber, z.ZodBoolean, z.ZodNull]>>]>>>;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"morpheus:focus-editor">;
    protocol: z.ZodLiteral<1>;
    nonce: z.ZodString & z.ZodType<string, string, z.core.$ZodTypeInternals<string, string>>;
}, z.core.$strict>], "type">;
/** Messages of the editor to the preview page. */
export declare const editorMessageSchema: z.ZodObject<{
    type: z.ZodLiteral<"morpheus:update">;
    protocol: z.ZodLiteral<1>;
    update: z.ZodObject<{
        theme: z.ZodEnum<{
            light: "light";
            dark: "dark";
            system: "system";
        }>;
        motion: z.ZodEnum<{
            full: "full";
            reduced: "reduced";
        }>;
        variables: z.ZodObject<{
            light: z.ZodObject<{
                full: z.ZodRecord<z.ZodTemplateLiteral<`--morpheus-${string}`>, z.ZodString>;
                reduced: z.ZodRecord<z.ZodTemplateLiteral<`--morpheus-${string}`>, z.ZodString>;
            }, z.core.$strict>;
            dark: z.ZodObject<{
                full: z.ZodRecord<z.ZodTemplateLiteral<`--morpheus-${string}`>, z.ZodString>;
                reduced: z.ZodRecord<z.ZodTemplateLiteral<`--morpheus-${string}`>, z.ZodString>;
            }, z.core.$strict>;
        }, z.core.$strict>;
        rangeControls: z.ZodRecord<z.ZodTemplateLiteral<`--morpheus-control-${string}`>, z.ZodString>;
    }, z.core.$strict>;
}, z.core.$strict>;
/** Closed schema of the four messages: unknown types, extra fields and other protocols are refused. */
export declare const previewMessageSchema: z.ZodType<PreviewMessage>;
