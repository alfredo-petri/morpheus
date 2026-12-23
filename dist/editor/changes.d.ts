import type { DesignConfig, DesignManifest } from "../core/types.ts";
import type { ConfirmationSummary } from "./types.ts";
/** What the actor sees before confirming: the changes, or why they cannot be computed. */
export declare function changesFor(before: DesignConfig | null, after: DesignConfig, manifest: DesignManifest): Pick<ConfirmationSummary, "changes" | "changesError">;
