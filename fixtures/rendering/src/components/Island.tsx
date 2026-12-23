import { createElement } from "react"
import type { DesignResolution } from "@alfredo-petri/morpheus/core"
import type { MorpheusMotion, MorpheusTheme } from "@alfredo-petri/morpheus/react"
import { MorpheusSurface } from "@alfredo-petri/morpheus/react"

export interface IslandProps {
  resolution: DesignResolution
  theme: MorpheusTheme
  motion?: MorpheusMotion
  id?: string
}

export default function Island({ resolution, theme, motion = "full", id = "island-surface" }: IslandProps) {
  return createElement(
    MorpheusSurface,
    {
      id,
      resolution,
      theme,
      motion,
      className: "rounded-morpheus bg-background text-foreground p-morpheus-m",
    },
    createElement("div", { id: "react-content", className: "font-morpheus-body" }, "React island"),
    createElement("div", { id: "react-transition", className: "transition-colors duration-morpheus", style: { transitionDuration: "var(--morpheus-duration)" } }, "Motion probe"),
  )
}
