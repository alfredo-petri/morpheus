import type { OklchColor } from "./types.ts"

export type Rgb = readonly [number, number, number]

/** OKLCH to linear-light sRGB (Björn Ottosson's OKLab matrices). */
function oklchToLinearSrgb({ l, c, h }: OklchColor): Rgb {
  const radians = (h * Math.PI) / 180
  const a = c * Math.cos(radians)
  const b = c * Math.sin(radians)
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ]
}

const EPSILON = 1e-6
const inGamut = (color: OklchColor) =>
  oklchToLinearSrgb(color).every(channel => channel >= -EPSILON && channel <= 1 + EPSILON)

/** Reduce chroma until the color fits sRGB, keeping lightness and hue. */
export function toGamut(color: OklchColor): OklchColor {
  if (inGamut(color)) return color
  let low = 0
  let high = color.c
  for (let step = 0; step < 32; step++) {
    const middle = (low + high) / 2
    if (inGamut({ ...color, c: middle })) low = middle
    else high = middle
  }
  return { ...color, c: low }
}

const encode = (value: number) =>
  value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055

/** Gamut-map, convert and quantize once to the 8-bit sRGB color that is rendered. */
export function toSrgbHex(color: OklchColor): string {
  return `#${oklchToLinearSrgb(toGamut(color))
    .map(channel => Math.round(Math.min(1, Math.max(0, encode(channel))) * 255).toString(16).padStart(2, "0"))
    .join("")}`
}

function relativeLuminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new TypeError("Expected a #rrggbb color")
  const [r, g, b] = [1, 3, 5].map(index => {
    const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG 2.2 contrast ratio of two opaque `#rrggbb` colors, unrounded. */
export function contrastRatio(a: string, b: string): number {
  const first = relativeLuminance(a)
  const second = relativeLuminance(b)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

/** Compares the exact ratio: no rounding can turn a failure into a pass. */
export function meetsContrast(ratio: number, minimum: number): boolean {
  return ratio >= minimum
}
