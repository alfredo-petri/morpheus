import type { DesignError, DesignResolution } from "../../core/types.ts";
import type { PreviewUpdate } from "../../preview/index.ts";
/** Visual update of the preview: the four variable sets without range controls, plus the range controls once. */
export declare function previewUpdateFor(resolution: DesignResolution | readonly DesignError[] | null, theme: "light" | "dark" | "system", motion: "full" | "reduced"): PreviewUpdate | null;
