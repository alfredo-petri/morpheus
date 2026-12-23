import type { DesignConfig, DesignError, DesignManifest } from "../core/types.ts";
import type { CommandInputs } from "./types.ts";
type Candidate = {
    readonly ok: true;
    readonly config: DesignConfig;
} | {
    readonly ok: false;
    readonly error: DesignError;
};
export type EditCommand = "design.setIdentity" | "design.setPattern" | "design.setControl" | "design.setSection";
export type Edit = {
    readonly [C in EditCommand]: {
        readonly command: C;
        readonly input: CommandInputs[C];
    };
}[EditCommand];
/** The configuration one local edit asks for. The core still has to resolve it before it is applied. */
export declare function editCandidate(base: DesignConfig, edit: Edit, manifest: DesignManifest): Candidate;
export {};
