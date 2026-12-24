import type { PreviewFrameProps } from "./types.ts";
/**
 * Visual preview frame: validates the host binding before mounting any iframe, generates a fresh
 * load correlation, fixes `color-scheme: light dark`, exposes the width presets and forwards the
 * three host callbacks. It never receives config, credentials or locale from the preview page.
 */
export declare function PreviewFrame({ options, working, onHost }: PreviewFrameProps): import("react").JSX.Element;
