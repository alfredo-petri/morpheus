export type Surface = "public" | "admin";
export interface DesignContext {
    readonly organization: string;
    readonly surface: Surface;
}
export interface OklchColor {
    /** Perceptual lightness, 0 to 1. */
    readonly l: number;
    /** Chroma, 0 to 0.5. */
    readonly c: number;
    /** Hue in degrees, 0 to less than 360. */
    readonly h: number;
}
export type FromSrgbHexResult = {
    readonly ok: true;
    readonly value: OklchColor;
} | {
    readonly ok: false;
    readonly errors: readonly DesignError[];
};
export interface Identity {
    readonly brand: OklchColor;
    readonly contrast: "standard" | "high";
    /** ID of a font pair registered in the host capabilities. */
    readonly fonts: string;
    /** Base spacing unit in px. */
    readonly space: number;
    /** Corner radius in px. */
    readonly radius: number;
    /** Base duration of non-essential motion in ms. */
    readonly motion: number;
}
export type ControlValue = string | number;
export type ControlDefinition = {
    readonly kind: "choice";
    readonly values: readonly string[];
    readonly default: string;
} | {
    readonly kind: "range";
    readonly min: number;
    readonly max: number;
    readonly step: number;
    readonly unit: "ch" | "px";
    readonly default: number;
};
/** When `control` equals `equals`, `target` must take one of `allowed`. */
export interface ControlConstraint {
    readonly control: string;
    readonly equals: ControlValue;
    readonly target: string;
    readonly allowed: readonly ControlValue[];
}
export interface IdentityRequirements {
    readonly radius?: {
        readonly max: number;
    };
}
export interface ConcretePattern {
    readonly kind: "concrete";
    readonly id: string;
    readonly version: string;
    readonly controls: Readonly<Record<string, ControlDefinition>>;
    readonly constraints: readonly ControlConstraint[];
    readonly sections: Readonly<Record<string, {
        readonly variants: readonly string[];
        readonly default: string;
    }>>;
    readonly identity?: IdentityRequirements;
}
export interface HybridSectionChoice {
    readonly pattern: string;
    readonly variant: string;
}
export interface HybridPattern {
    readonly kind: "hybrid";
    readonly id: string;
    readonly version: string;
    readonly sources: readonly string[];
    readonly controls: Readonly<Record<string, ControlDefinition>>;
    readonly constraints: readonly ControlConstraint[];
    readonly sections: Readonly<Record<string, {
        readonly default: HybridSectionChoice;
    }>>;
}
export type PatternDefinition = ConcretePattern | HybridPattern;
export interface DesignManifest {
    readonly patterns: readonly PatternDefinition[];
}
export interface FontPair {
    readonly heading: readonly string[];
    readonly body: readonly string[];
}
export interface HostCapabilities {
    /** Section instances in page order. IDs are unique. */
    readonly sections: readonly {
        readonly id: string;
        readonly type: string;
    }[];
    /** Variants each renderer can draw, by section type. */
    readonly renderers: Readonly<Record<string, readonly string[]>>;
    readonly fonts: Readonly<Record<string, FontPair>>;
}
export interface SectionPreference {
    readonly variant: string;
    /** Required in a hybrid profile: the concrete pattern providing the variant. */
    readonly pattern?: string;
}
export interface PatternPreferences {
    readonly controls?: Readonly<Record<string, ControlValue>>;
    readonly sections?: Readonly<Record<string, SectionPreference>>;
}
export interface DesignConfig {
    readonly schemaVersion: 1;
    readonly context: DesignContext;
    readonly identity: Identity;
    readonly activePattern: string;
    /** Exact version of every pattern the configuration uses. */
    readonly patterns: Readonly<Record<string, string>>;
    readonly preferences: Readonly<Record<string, PatternPreferences>>;
}
export interface DesignInput {
    /** Trusted context supplied by the host, never read from the configuration. */
    readonly context: DesignContext;
    readonly capabilities: HostCapabilities;
    readonly manifest: DesignManifest;
    /** Validated at runtime, including deserialized data. */
    readonly config: unknown;
}
export declare const ERROR_CODES: readonly ["schema.invalid", "schema.unsupported-version", "context.invalid", "context.mismatch", "manifest.invalid", "capabilities.invalid", "pattern.unknown", "pattern.version-mismatch", "control.unknown", "control.invalid", "constraint.violated", "section.unknown", "variant.not-allowed", "variant.unsupported", "hybrid.cycle", "identity.incompatible", "font.unavailable", "contrast.insufficient"];
export type ErrorCode = (typeof ERROR_CODES)[number];
export type Path = readonly (string | number)[];
export interface DesignError {
    readonly code: ErrorCode;
    readonly path: Path;
    /** Structured, non-localized detail. Never echoes free text from the input. */
    readonly reason: Readonly<Record<string, unknown>>;
}
/** DTCG 2025.10 color value: gamut-mapped OKLCH components and the rendered sRGB hex. */
export interface DtcgColor {
    readonly colorSpace: "oklch";
    readonly components: readonly [number, number, number];
    readonly alpha: 1;
    readonly hex: string;
}
export interface ColorToken {
    readonly $type: "color";
    readonly $value: DtcgColor;
    readonly $extensions?: {
        readonly "io.github.alfredo-petri.morpheus": {
            readonly source: OklchColor;
        };
    };
}
export interface DimensionToken {
    readonly $type: "dimension";
    readonly $value: {
        readonly value: number;
        readonly unit: "px";
    };
}
export interface DurationToken {
    readonly $type: "duration";
    readonly $value: {
        readonly value: number;
        readonly unit: "ms";
    };
}
export interface FontFamilyToken {
    readonly $type: "fontFamily";
    readonly $value: readonly string[];
}
export type ColorRole = "background" | "text" | "brand" | "onBrand" | "focus";
export type Theme = "light" | "dark";
export type SpaceStep = "xs" | "s" | "m" | "l" | "xl";
export interface DesignTokens {
    readonly color: Readonly<Record<Theme, Readonly<Record<ColorRole, ColorToken>>>>;
    readonly font: {
        readonly heading: FontFamilyToken;
        readonly body: FontFamilyToken;
    };
    readonly space: Readonly<Record<SpaceStep, DimensionToken>>;
    readonly radius: DimensionToken;
    readonly duration: DurationToken;
}
export interface ContrastCheck {
    readonly theme: Theme;
    readonly foreground: ColorRole;
    readonly background: ColorRole;
    readonly use: "text" | "large-text" | "indicator";
    readonly minimum: 4.5 | 3;
    readonly ratio: number;
}
export interface ResolvedSection {
    readonly id: string;
    readonly type: string;
    /** Concrete pattern providing the variant. */
    readonly pattern: string;
    readonly variant: string;
}
export type AppliedControl = {
    readonly kind: "choice";
    readonly value: string;
    readonly values: readonly string[];
    readonly source: "default" | "preference";
} | {
    readonly kind: "range";
    readonly value: number;
    readonly min: number;
    readonly max: number;
    readonly step: number;
    readonly unit: "ch" | "px";
    readonly source: "default" | "preference";
};
export interface SuspendedPreference {
    readonly pattern: string;
    readonly kind: "control" | "section";
    readonly id: string;
}
export interface DesignResolution {
    readonly context: DesignContext;
    readonly pattern: {
        readonly id: string;
        readonly version: string;
    };
    readonly identity: Identity;
    readonly tokens: DesignTokens;
    readonly contrast: readonly ContrastCheck[];
    readonly sections: readonly ResolvedSection[];
    readonly controls: Readonly<Record<string, AppliedControl>>;
    readonly suspended: readonly SuspendedPreference[];
}
export type DesignResult = {
    readonly ok: true;
    readonly value: DesignResolution;
} | {
    readonly ok: false;
    readonly errors: readonly DesignError[];
};
export declare const MIGRATION_ERROR_CODES: readonly ["migration.required", "migration.unavailable", "migration.ambiguous", "migration.loss-unconfirmed"];
export type MigrationErrorCode = (typeof MIGRATION_ERROR_CODES)[number];
export interface MigrationError {
    readonly code: MigrationErrorCode;
    readonly path: Path;
    readonly reason: Readonly<Record<string, unknown>>;
}
export type JsonValue = string | number | boolean | null | readonly JsonValue[] | {
    readonly [key: string]: JsonValue;
};
/** One structural difference between two configurations. */
export interface DesignChange {
    readonly path: Path;
    readonly kind: "added" | "removed" | "changed";
    readonly before?: JsonValue;
    readonly after?: JsonValue;
    /** True when the change affects the identity, the active pattern, versions or the active profile. */
    readonly effective: boolean;
}
export type DiffResult = {
    readonly ok: true;
    readonly value: readonly DesignChange[];
} | {
    readonly ok: false;
    readonly errors: readonly (DesignError | MigrationError)[];
};
/** Optional context of a comparison. With the manifest, an active Hybrid marks its used sources. */
export interface DiffOptions {
    readonly manifest: DesignManifest;
}
/** Declarative, versioned choices for an exact version of one pattern. Never contains identity. */
export interface Preset {
    readonly id: string;
    readonly version: string;
    readonly pattern: string;
    /** Exact registered version of `pattern` the choices were written for. */
    readonly patternVersion: string;
    /** Make `pattern` the active pattern. */
    readonly activate: boolean;
    readonly controls?: Readonly<Record<string, ControlValue>>;
    readonly sections?: Readonly<Record<string, SectionPreference>>;
}
export interface PresetRegistry {
    readonly presets: readonly Preset[];
}
export declare const PRESET_ERROR_CODES: readonly ["preset.unknown", "preset.version-mismatch", "preset.pattern-version-mismatch", "preset.invalid"];
export type PresetErrorCode = (typeof PRESET_ERROR_CODES)[number];
export interface PresetError {
    readonly code: PresetErrorCode;
    readonly path: Path;
    readonly reason: Readonly<Record<string, unknown>>;
}
export interface PresetInput extends DesignInput {
    readonly presets: PresetRegistry;
    readonly preset: {
        readonly id: string;
        readonly version: string;
    };
    /** `merge` keeps the profile's choices the preset does not cover; `replace` replaces the profile. */
    readonly mode: "merge" | "replace";
}
export type PresetResult = {
    readonly ok: true;
    readonly value: {
        readonly config: DesignConfig;
        readonly changes: readonly DesignChange[];
    };
} | {
    readonly ok: false;
    readonly errors: readonly (DesignError | PresetError | MigrationError)[];
};
/** Declarative steps of a pattern migration. Never code. */
export type MigrationStep = {
    readonly op: "renameControl";
    readonly from: string;
    readonly to: string;
} | {
    readonly op: "mapControlValue";
    readonly control: string;
    readonly from: ControlValue;
    readonly to: ControlValue;
} | {
    readonly op: "mapVariant";
    readonly from: string;
    readonly to: string;
} | {
    readonly op: "dropControl";
    readonly control: string;
} | {
    readonly op: "dropVariant";
    readonly variant: string;
};
export interface PatternMigration {
    readonly pattern: string;
    readonly from: string;
    readonly to: string;
    readonly steps: readonly MigrationStep[];
}
/** Host registry of pattern migrations, kept apart from the manifest. */
export interface MigrationRegistry {
    readonly patterns: readonly PatternMigration[];
}
/** A stored choice a migration removes or merges with another. */
export interface MigrationLoss {
    readonly pattern: string;
    /** Profile holding the choice: the pattern itself or a hybrid profile. */
    readonly profile: string;
    readonly kind: "control" | "section";
    readonly id: string;
    readonly value: ControlValue;
}
export interface MigrationPlan {
    /** Copy of the stored configuration; never changed. */
    readonly from: DesignConfig;
    /** Migrated configuration, applied only by `applyMigration`. */
    readonly config: DesignConfig;
    readonly steps: readonly {
        readonly pattern: string;
        readonly from: string;
        readonly to: string;
    }[];
    readonly losses: readonly MigrationLoss[];
}
export type MigrationPlanResult = {
    readonly ok: true;
    readonly value: MigrationPlan;
} | {
    readonly ok: false;
    readonly errors: readonly (DesignError | MigrationError)[];
};
export type MigrationResult = {
    readonly ok: true;
    readonly value: {
        readonly config: DesignConfig;
    };
} | {
    readonly ok: false;
    readonly errors: readonly MigrationError[];
};
