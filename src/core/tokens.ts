import { toGamut, toSrgbHex } from "./color.ts"
import type { ColorRole, ColorToken, DesignTokens, FontPair, Identity, OklchColor, Theme } from "./types.ts"

function color(requested: OklchColor, source?: OklchColor): ColorToken {
  const { l, c, h } = toGamut(requested)
  const token: ColorToken = {
    $type: "color",
    $value: { colorSpace: "oklch", components: [l, c, h], alpha: 1, hex: toSrgbHex(requested) },
  }
  return source ? { ...token, $extensions: { "io.github.alfredo-petri.morphic": { source: { ...source } } } } : token
}

const TEXT = { standard: { light: 0.2, dark: 0.95 }, high: { light: 0.1, dark: 0.99 } } as const

function palette(identity: Identity, theme: Theme): Record<ColorRole, ColorToken> {
  const { brand } = identity
  const dark = theme === "dark"
  return {
    background: color({ l: dark ? 0.17 : 0.99, c: 0.005, h: brand.h }),
    text: color({ l: TEXT[identity.contrast][theme], c: 0.02, h: brand.h }),
    brand: color(brand, brand),
    onBrand: color({ l: 1, c: 0, h: 0 }),
    focus: color({ l: dark ? 0.8 : 0.4, c: Math.min(brand.c, 0.15), h: brand.h }),
  }
}

export function deriveTokens(identity: Identity, fonts: FontPair): DesignTokens {
  const px = (value: number) => ({ $type: "dimension" as const, $value: { value, unit: "px" as const } })
  const { space } = identity
  return {
    color: { light: palette(identity, "light"), dark: palette(identity, "dark") },
    font: {
      heading: { $type: "fontFamily", $value: [...fonts.heading] },
      body: { $type: "fontFamily", $value: [...fonts.body] },
    },
    space: { xs: px(space), s: px(space * 2), m: px(space * 4), l: px(space * 6), xl: px(space * 10) },
    radius: px(identity.radius),
    duration: { $type: "duration", $value: { value: identity.motion, unit: "ms" } },
  }
}
