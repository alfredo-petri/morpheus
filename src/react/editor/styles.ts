import type { DesignError, DesignResolution } from "../../core/types.ts"
import { buildCssVariables } from "../../internal/css-variables.ts"

export interface EditorStyleInput {
  readonly scope: string
  readonly theme: "light" | "dark" | "system"
  readonly motion: "full" | "reduced"
  readonly panel: "start" | "end"
  readonly resolution: DesignResolution | readonly DesignError[] | null
}

interface PaletteSet {
  readonly variables: Readonly<Record<string, string>>
}

const NEUTRAL_LIGHT: Readonly<Record<string, string>> = {
  "--morpheus-color-background": "#ffffff",
  "--morpheus-color-text": "#111111",
  "--morpheus-color-brand": "#0b4f8a",
  "--morpheus-color-on-brand": "#ffffff",
  "--morpheus-color-focus": "#1d4ed8",
  "--morpheus-font-heading": "system-ui, sans-serif",
  "--morpheus-font-body": "system-ui, sans-serif",
  "--morpheus-radius": "6px",
  "--morpheus-space-xs": "4px",
  "--morpheus-space-s": "8px",
  "--morpheus-space-m": "16px",
  "--morpheus-space-l": "24px",
  "--morpheus-space-xl": "32px",
  "--morpheus-duration": "200ms",
}

const NEUTRAL_DARK: Readonly<Record<string, string>> = {
  "--morpheus-color-background": "#111111",
  "--morpheus-color-text": "#f5f5f5",
  "--morpheus-color-brand": "#8ecbff",
  "--morpheus-color-on-brand": "#001a2e",
  "--morpheus-color-focus": "#ffcf33",
  "--morpheus-font-heading": "system-ui, sans-serif",
  "--morpheus-font-body": "system-ui, sans-serif",
  "--morpheus-radius": "6px",
  "--morpheus-space-xs": "4px",
  "--morpheus-space-s": "8px",
  "--morpheus-space-m": "16px",
  "--morpheus-space-l": "24px",
  "--morpheus-space-xl": "32px",
  "--morpheus-duration": "200ms",
}

function isResolution(value: EditorStyleInput["resolution"]): value is DesignResolution {
  return value !== null && !Array.isArray(value) && typeof value === "object" && "tokens" in value
}

function palette(input: EditorStyleInput): { readonly light: PaletteSet; readonly dark: PaletteSet } {
  if (!isResolution(input.resolution)) {
    return { light: { variables: NEUTRAL_LIGHT }, dark: { variables: NEUTRAL_DARK } }
  }
  try {
    const sets = buildCssVariables(input.resolution)
    const clean = (map: Readonly<Record<string, string>>) => Object.fromEntries(
      Object.entries(map).filter(([name]) => !name.startsWith("--morpheus-control-")),
    )
    return {
      light: {
        variables: {
          ...clean(sets.light.full),
          "--morpheus-color-focus": sets.light.full["--morpheus-color-focus"] ?? NEUTRAL_LIGHT["--morpheus-color-focus"]!,
        },
      },
      dark: {
        variables: {
          ...clean(sets.dark.full),
          "--morpheus-color-focus": sets.dark.full["--morpheus-color-focus"] ?? NEUTRAL_DARK["--morpheus-color-focus"]!,
        },
      },
    }
  } catch {
    return { light: { variables: NEUTRAL_LIGHT }, dark: { variables: NEUTRAL_DARK } }
  }
}

function declarations(map: Readonly<Record<string, string>>): string {
  return Object.entries(map)
    .filter(([name]) => /^--morpheus-[a-z0-9-]+$/.test(name) && !name.startsWith("--morpheus-control-"))
    .map(([name, value]) => `${name}: ${value.replace(/[;{}]/g, "")};`)
    .join(" ")
}

/** Scoped stylesheet of the editor: host tokens from the published admin revision, or an AA neutral fallback. */
/** Stable CSS scope name for one published revision (or the neutral fallback), independent of React render ids. */
export function editorScopeFor(resolution: EditorStyleInput["resolution"]): string {
  const { light, dark } = palette({ scope: "x", theme: "light", motion: "full", panel: "end", resolution })
  const text = JSON.stringify([light.variables, dark.variables])
  let hash = 2166136261
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `morpheus-editor-${(hash >>> 0).toString(36)}`
}

export function editorCss(input: EditorStyleInput): string {
  const { scope } = input
  const { light, dark } = palette(input)
  const focus = `var(--morpheus-color-focus)`
  return [
    `.${scope} { ${declarations(light.variables)} background: var(--morpheus-color-background); color: var(--morpheus-color-text); font-family: var(--morpheus-font-body); padding: var(--morpheus-space-m); border-radius: var(--morpheus-radius); color-scheme: light; }`,
    `.${scope}[data-editor-theme="dark"] { ${declarations(dark.variables)} color-scheme: dark; }`,
    `@media (prefers-color-scheme: dark) { .${scope}[data-editor-theme="system"] { ${declarations(dark.variables)} color-scheme: dark; } }`,
    `.${scope}[data-editor-motion="reduced"] { --morpheus-duration: 0ms; }`,
    `@media (prefers-reduced-motion: reduce) { .${scope} { --morpheus-duration: 0ms; } }`,
    `.${scope} *, .${scope} *::before, .${scope} *::after { box-sizing: border-box; }`,
    `.${scope} h1, .${scope} h2, .${scope} h3 { font-family: var(--morpheus-font-heading); margin: 0; }`,
    `.${scope} h1 { font-size: 1.35rem; }`,
    `.${scope} h2 { font-size: 1.1rem; }`,
    `.${scope} h3 { font-size: 1rem; }`,
    `.${scope} .me-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--morpheus-space-m); margin-top: var(--morpheus-space-m); align-items: start; }`,
    `@media (min-width: 1025px) { .${scope}[data-editor-panel="end"] .me-layout { grid-template-columns: minmax(0, 1.1fr) minmax(360px, 0.9fr); } .${scope}[data-editor-panel="start"] .me-layout { grid-template-columns: minmax(360px, 0.9fr) minmax(0, 1.1fr); } .${scope}[data-editor-panel="start"] .me-preview { order: -1; } }`,
    `.${scope} .me-stack { display: grid; gap: var(--morpheus-space-m); min-width: 0; }`,
    `.${scope} .me-chrome { padding: var(--morpheus-space-s); border: 1px solid currentColor; border-radius: var(--morpheus-radius); margin-bottom: var(--morpheus-space-m); }`,
    `.${scope} .me-actions { display: flex; flex-wrap: wrap; gap: var(--morpheus-space-s); align-items: center; }`,
    `.${scope} fieldset { border: 1px solid currentColor; border-radius: var(--morpheus-radius); padding: var(--morpheus-space-s) var(--morpheus-space-m); min-width: 0; }`,
    `.${scope} legend { font-weight: 600; padding: 0 var(--morpheus-space-xs); }`,
    `.${scope} label { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--morpheus-space-xs); min-height: 24px; }`,
    `.${scope} button, .${scope} select, .${scope} input, .${scope} [role="radio"] { font: inherit; color: inherit; min-height: 24px; }`,
    `.${scope} button, .${scope} select, .${scope} input[type="text"], .${scope} input[type="number"], .${scope} input[type="search"] { min-width: 24px; padding: 4px 8px; border: 1px solid currentColor; border-radius: var(--morpheus-radius); background: var(--morpheus-color-background); }`,
    `.${scope} button { background: var(--morpheus-color-brand); color: var(--morpheus-color-on-brand); cursor: pointer; }`,
    `.${scope} button[aria-disabled="true"], .${scope} button:disabled { opacity: 0.65; cursor: not-allowed; }`,
    `.${scope} input[type="range"] { min-width: 120px; accent-color: var(--morpheus-color-brand); }`,
    `.${scope} input[type="checkbox"], .${scope} input[type="radio"] { width: 24px; height: 24px; margin: 0; accent-color: var(--morpheus-color-brand); }`,
    `.${scope} :focus-visible { outline: 3px solid ${focus}; outline-offset: 2px; }`,
    `.${scope} .me-option { display: flex; flex-wrap: wrap; align-items: center; gap: var(--morpheus-space-xs); min-height: 24px; }`,
    `.${scope} .me-option[data-disabled="true"] { cursor: not-allowed; }`,
    `.${scope} .me-reason { color: var(--morpheus-color-text); font-size: 0.9rem; }`,
    `.${scope} .me-field { display: flex; flex-wrap: wrap; gap: var(--morpheus-space-xs); align-items: center; margin: var(--morpheus-space-xs) 0; }`,
    `.${scope} .me-preview-frame { overflow: auto; max-width: 100%; border: 1px solid currentColor; border-radius: var(--morpheus-radius); padding: var(--morpheus-space-xs); }`,
    `.${scope} iframe { display: block; border: 0; max-width: none; background: transparent; color-scheme: light dark; }`,
    `.${scope} .me-hint { font-size: 0.9rem; }`,
    `.${scope} .me-error { border: 2px solid var(--morpheus-color-brand); padding: var(--morpheus-space-s); border-radius: var(--morpheus-radius); }`,
    `.${scope} .me-dialog-backdrop { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); display: grid; place-items: center; padding: var(--morpheus-space-m); z-index: 1000; }`,
    `.${scope} dialog, .${scope} [role="dialog"] { max-width: min(42rem, 92vw); max-height: 85vh; overflow: auto; padding: var(--morpheus-space-m); border-radius: var(--morpheus-radius); border: 2px solid currentColor; background: var(--morpheus-color-background); color: var(--morpheus-color-text); }`,
    `.${scope} ul { margin: var(--morpheus-space-xs) 0; padding-left: 1.25rem; }`,
    `.${scope} .me-muted { opacity: 0.9; }`,
    `.${scope} .me-dirty { font-weight: 600; }`,
    `.${scope} .me-inline { display: flex; flex-wrap: wrap; gap: var(--morpheus-space-xs); align-items: center; }`,
    `@media (forced-colors: active) { .${scope} :focus-visible { outline: 3px solid Highlight; } .${scope} button, .${scope} input, .${scope} select { border: 1px solid ButtonText; } }`,
    `@media print { .${scope} { background: #ffffff; color: #000000; } }`,
  ].join("\n")
}

export function publisherErrorText(resolution: DesignResolution | readonly DesignError[] | null): boolean {
  return resolution === null || Array.isArray(resolution)
}
