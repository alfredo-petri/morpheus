import type { DesignError, DesignResolution } from "../../core/types.ts"
import { buildCssVariables } from "../../internal/css-variables.ts"
import type { PreviewUpdate } from "../../preview/index.ts"

const CONTROL = "--morpheus-control-"

function isResolution(value: DesignResolution | readonly DesignError[] | null): value is DesignResolution {
  return value !== null && !Array.isArray(value) && typeof value === "object" && "tokens" in value
}

/** Visual update of the preview: the four variable sets without range controls, plus the range controls once. */
export function previewUpdateFor(
  resolution: DesignResolution | readonly DesignError[] | null,
  theme: "light" | "dark" | "system",
  motion: "full" | "reduced",
): PreviewUpdate | null {
  if (!isResolution(resolution)) return null
  try {
    const sets = buildCssVariables(resolution)
    const split = (map: Readonly<Record<string, string>>, controls: boolean) =>
      Object.fromEntries(Object.entries(map).filter(([name]) => name.startsWith(CONTROL) === controls)) as Readonly<Record<`--morpheus-${string}`, string>>
    const group = (side: "light" | "dark") => ({
      full: split(sets[side].full, false),
      reduced: split(sets[side].reduced, false),
    })
    const rangeControls = split(sets.light.full, true) as Readonly<Record<`--morpheus-control-${string}`, string>>
    return {
      theme,
      motion,
      variables: { light: group("light"), dark: group("dark") },
      rangeControls,
    }
  } catch {
    return null
  }
}
