import type { DesignError, FromSrgbHexResult, OklchColor } from "./types.ts"

export type Rgb = readonly [number, number, number]

type Matrix = readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]]

/** OKLab to linear-light sRGB (Björn Ottosson's OKLab matrices). */
const LINEAR_SRGB_FROM_LMS: Matrix = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
]

/** Lightness and a/b to nonlinear l_, m_, s_ inputs of the OKLab cubing step. */
const LMS_FROM_LAB: Matrix = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
]

const EPSILON = 1e-6

function apply(matrix: Matrix, [x, y, z]: Rgb): Rgb {
  const row = (index: 0 | 1 | 2) => matrix[index][0] * x + matrix[index][1] * y + matrix[index][2] * z
  return [row(0), row(1), row(2)]
}

/** Inverse of a 3×3 matrix by Gauss–Jordan elimination; only used on the matrices above. */
function invert(matrix: Matrix): Matrix {
  const rows = matrix.map((row, index) => [
    ...row,
    ...([0, 1, 2].map(column => (column === index ? 1 : 0)) as [number, number, number]),
  ])
  for (let column = 0; column < 3; column++) {
    let pivot = column
    for (let row = column + 1; row < 3; row++) {
      if (Math.abs(rows[row]![column]!) > Math.abs(rows[pivot]![column]!)) pivot = row
    }
    ;[rows[column], rows[pivot]] = [rows[pivot]!, rows[column]!]
    const divisor = rows[column]![column]!
    rows[column] = rows[column]!.map(value => value / divisor) as typeof rows[number]
    for (let row = 0; row < 3; row++) {
      if (row === column) continue
      const factor = rows[row]![column]!
      rows[row] = rows[row]!.map((value, index) => value - factor * rows[column]![index]!) as typeof rows[number]
    }
  }
  const result = rows.map(row => row.slice(3, 6)) as unknown as Matrix
  return result
}

const LMS_FROM_LINEAR_SRGB = /* @__PURE__ */ invert(LINEAR_SRGB_FROM_LMS)
const LAB_FROM_LMS = /* @__PURE__ */ invert(LMS_FROM_LAB)

function oklchToLinearSrgb({ l, c, h }: OklchColor): Rgb {
  const radians = (h * Math.PI) / 180
  const a = c * Math.cos(radians)
  const b = c * Math.sin(radians)
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  return apply(LINEAR_SRGB_FROM_LMS, [l_, m_, s_])
}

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

function linearChannel(hex: string, index: number): number {
  const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function relativeLuminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new TypeError("Expected a #rrggbb color")
  const [r, g, b] = [1, 3, 5].map(index => linearChannel(hex, index)) as [number, number, number]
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

const HEX = /^#[0-9a-fA-F]{6}$/
const PRECISION_LEVELS = [[6, 6, 4], [7, 7, 5], [8, 8, 6], [9, 9, 7], [10, 10, 8]] as const

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value
}

/** Round half away from zero at `digits` decimal places. */
function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits
  const rounded = (Math.sign(value) * Math.floor(Math.abs(value) * factor + 0.5)) / factor
  return normalizeZero(rounded)
}

function inverseOklch(hex: string): OklchColor {
  const rgb: Rgb = [
    linearChannel(hex, 1),
    linearChannel(hex, 3),
    linearChannel(hex, 5),
  ]
  const lms = apply(LMS_FROM_LINEAR_SRGB, rgb).map(Math.cbrt) as unknown as Rgb
  const [l, a, b] = apply(LAB_FROM_LMS, lms)
  let h = (Math.atan2(b, a) * 180) / Math.PI
  if (h < 0) h += 360
  if (h >= 360) h = 0
  return { l: normalizeZero(l), c: normalizeZero(Math.hypot(a, b)), h: normalizeZero(h) }
}

function normalize(o: OklchColor): OklchColor {
  const l = normalizeZero(o.l)
  const c = normalizeZero(o.c)
  if (c === 0) return { l, c: 0, h: 0 }
  let h = normalizeZero(o.h)
  if (h < 0) h = ((h % 360) + 360) % 360
  if (h >= 360) h = 0
  return { l, c, h }
}

function invalid(hex: unknown, issue: "format" | "not-string"): {
  readonly ok: false
  readonly errors: readonly DesignError[]
} {
  return {
    ok: false,
    errors: [{ code: "schema.invalid", path: [], reason: { expected: "#rrggbb", gotType: typeof hex, issue } }],
  }
}

/**
 * Convert an opaque 8-bit sRGB color in `#rrggbb` notation to OKLCH through the inverse of
 * `toSrgbHex`'s matrices, repairing quantization at the lowest fixed precision level that
 * round-trips. Invalid input returns a single `schema.invalid` error and never throws.
 */
export function fromSrgbHex(hex: unknown): FromSrgbHexResult {
  if (typeof hex !== "string") return invalid(hex, "not-string")
  if (!HEX.test(hex)) return invalid(hex, "format")
  const lower = hex.toLowerCase()
  const exact = inverseOklch(lower)
  for (const [lDigits, cDigits, hDigits] of PRECISION_LEVELS) {
    const l = roundTo(exact.l, lDigits)
    const c = roundTo(exact.c, cDigits)
    let h = c === 0 ? 0 : roundTo(exact.h, hDigits)
    if (h >= 360) h = 0
    const candidate = { l, c, h }
    if (toSrgbHex(candidate) === lower) return { ok: true, value: candidate }
  }
  return { ok: true, value: normalize(exact) }
}
