import type { OklchColor } from "./types.ts"

export type Rgb = readonly [number, number, number]

/** OKLCH to linear-light sRGB (Björn Ottosson's OKLab matrices). */
export function oklchToLinearSrgb({ l, c, h }: OklchColor): Rgb {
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

const encode = (value: number) =>
  value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055

export function toSrgbHex(color: OklchColor): string {
  return `#${oklchToLinearSrgb(color)
    .map(channel => Math.round(Math.min(1, Math.max(0, encode(channel))) * 255).toString(16).padStart(2, "0"))
    .join("")}`
}
