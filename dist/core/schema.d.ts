import { z } from "zod";
import type { DesignError, ErrorCode, Path } from "./types.ts";
export declare const SCHEMA_VERSIONS: readonly [1];
/** Largest page `revisions` and `relayEvents` read at once. */
export declare const MAX_PAGE = 1000;
export declare const pageSchema: z.ZodObject<{
    limit: z.ZodNumber;
    before: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export declare const contextSchema: z.ZodObject<{
    organization: z.ZodString;
    surface: z.ZodEnum<{
        public: "public";
        admin: "admin";
    }>;
}, z.core.$strict>;
export declare const identitySchema: z.ZodObject<{
    brand: z.ZodObject<{
        l: z.ZodNumber;
        c: z.ZodNumber;
        h: z.ZodNumber;
    }, z.core.$strict>;
    contrast: z.ZodEnum<{
        standard: "standard";
        high: "high";
    }>;
    fonts: z.ZodString;
    space: z.ZodNumber;
    radius: z.ZodNumber;
    motion: z.ZodNumber;
}, z.core.$strict>;
export declare const sectionPreferenceSchema: z.ZodObject<{
    variant: z.ZodString;
    pattern: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const configSchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    context: z.ZodObject<{
        organization: z.ZodString;
        surface: z.ZodEnum<{
            public: "public";
            admin: "admin";
        }>;
    }, z.core.$strict>;
    identity: z.ZodObject<{
        brand: z.ZodObject<{
            l: z.ZodNumber;
            c: z.ZodNumber;
            h: z.ZodNumber;
        }, z.core.$strict>;
        contrast: z.ZodEnum<{
            standard: "standard";
            high: "high";
        }>;
        fonts: z.ZodString;
        space: z.ZodNumber;
        radius: z.ZodNumber;
        motion: z.ZodNumber;
    }, z.core.$strict>;
    activePattern: z.ZodString;
    patterns: z.ZodRecord<z.ZodString, z.ZodString>;
    preferences: z.ZodRecord<z.ZodString, z.ZodObject<{
        controls: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>>>;
        sections: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodObject<{
            variant: z.ZodString;
            pattern: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const presetRegistrySchema: z.ZodObject<{
    presets: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        version: z.ZodString;
        pattern: z.ZodString;
        patternVersion: z.ZodString;
        activate: z.ZodBoolean;
        controls: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>>>;
        sections: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodObject<{
            variant: z.ZodString;
            pattern: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const migrationRegistrySchema: z.ZodObject<{
    patterns: z.ZodArray<z.ZodObject<{
        pattern: z.ZodString;
        from: z.ZodString;
        to: z.ZodString;
        steps: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
            op: z.ZodLiteral<"renameControl">;
            from: z.ZodString;
            to: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"mapControlValue">;
            control: z.ZodString;
            from: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
            to: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"mapVariant">;
            from: z.ZodString;
            to: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"dropControl">;
            control: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"dropVariant">;
            variant: z.ZodString;
        }, z.core.$strict>], "op">>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const manifestSchema: z.ZodObject<{
    patterns: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        kind: z.ZodLiteral<"concrete">;
        sections: z.ZodRecord<z.ZodString, z.ZodObject<{
            variants: z.ZodArray<z.ZodString>;
            default: z.ZodString;
        }, z.core.$strict>>;
        identity: z.ZodOptional<z.ZodObject<{
            radius: z.ZodOptional<z.ZodObject<{
                max: z.ZodNumber;
            }, z.core.$strict>>;
        }, z.core.$strict>>;
        id: z.ZodString;
        version: z.ZodString;
        controls: z.ZodRecord<z.ZodString, z.ZodDiscriminatedUnion<[z.ZodObject<{
            kind: z.ZodLiteral<"choice">;
            values: z.ZodArray<z.ZodString>;
            default: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            kind: z.ZodLiteral<"range">;
            min: z.ZodNumber;
            max: z.ZodNumber;
            step: z.ZodNumber;
            unit: z.ZodEnum<{
                ch: "ch";
                px: "px";
            }>;
            default: z.ZodNumber;
        }, z.core.$strict>], "kind">>;
        constraints: z.ZodArray<z.ZodObject<{
            control: z.ZodString;
            equals: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
            target: z.ZodString;
            allowed: z.ZodArray<z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>>;
        }, z.core.$strict>>;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"hybrid">;
        sources: z.ZodArray<z.ZodString>;
        sections: z.ZodRecord<z.ZodString, z.ZodObject<{
            default: z.ZodObject<{
                pattern: z.ZodString;
                variant: z.ZodString;
            }, z.core.$strict>;
        }, z.core.$strict>>;
        id: z.ZodString;
        version: z.ZodString;
        controls: z.ZodRecord<z.ZodString, z.ZodDiscriminatedUnion<[z.ZodObject<{
            kind: z.ZodLiteral<"choice">;
            values: z.ZodArray<z.ZodString>;
            default: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            kind: z.ZodLiteral<"range">;
            min: z.ZodNumber;
            max: z.ZodNumber;
            step: z.ZodNumber;
            unit: z.ZodEnum<{
                ch: "ch";
                px: "px";
            }>;
            default: z.ZodNumber;
        }, z.core.$strict>], "kind">>;
        constraints: z.ZodArray<z.ZodObject<{
            control: z.ZodString;
            equals: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
            target: z.ZodString;
            allowed: z.ZodArray<z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>>;
        }, z.core.$strict>>;
    }, z.core.$strict>], "kind">>;
}, z.core.$strict>;
export declare const capabilitiesSchema: z.ZodObject<{
    sections: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        type: z.ZodString;
    }, z.core.$strict>>;
    renderers: z.ZodRecord<z.ZodString, z.ZodArray<z.ZodString>>;
    fonts: z.ZodRecord<z.ZodString, z.ZodObject<{
        heading: z.ZodArray<z.ZodString>;
        body: z.ZodArray<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
type Parsed<T> = {
    ok: true;
    data: T;
} | {
    ok: false;
    errors: DesignError[];
};
/** Map schema issues to stable errors without echoing input values. */
export declare function parse<T>(schema: z.ZodType<T>, value: unknown, code: ErrorCode, prefix?: Path): Parsed<T>;
export {};
