import type { ConcretePattern, PatternDefinition } from "../core/types.ts";
import type { OptionsResult } from "./types.ts";
import type { DesignInput } from "./types.ts";
/** Pure projection of the options of the active pattern for a validated configuration. */
export declare function designOptions(input: DesignInput): OptionsResult;
export type { PatternDefinition, ConcretePattern };
