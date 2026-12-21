import type { ControlDefinition, ControlValue, DesignConfig, DesignError, DesignInput, FontPair, HostCapabilities, PatternDefinition } from "./types.ts";
export interface ValidInput {
    readonly config: DesignConfig;
    readonly capabilities: HostCapabilities;
    readonly patterns: ReadonlyMap<string, PatternDefinition>;
    readonly active: PatternDefinition;
    readonly fonts: FontPair;
}
type Validation = {
    ok: true;
    value: ValidInput;
} | {
    ok: false;
    errors: DesignError[];
};
export declare function validate(input: DesignInput): Validation;
export declare function effectiveControls(pattern: PatternDefinition, values: Readonly<Record<string, ControlValue>>): Map<string, ControlValue>;
export declare function inDomain(definition: ControlDefinition, value: ControlValue): boolean;
export {};
