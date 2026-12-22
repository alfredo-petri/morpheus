// Restricted CSS selector grammar for host-provided selectors (C1). Nothing from a data value
// ever reaches a stylesheet: these functions reject injection, tags and reserved roots with
// `TypeError` before any CSS is emitted.

const RESERVED_TYPES = new Set(["html", "body", "head", "style", "script"])
const TYPE_START = /^[a-z]/
const TYPE_CHAR = /^[a-z0-9-]/
const IDENT_START = /^[A-Za-z]/
const IDENT_CHAR = /^[A-Za-z0-9-]/
const ATTR_NAME = /^(?:data-[a-z0-9-]+|aria-[a-z0-9-]+|role)$/
const ATTR_VALUE_CHAR = /^[A-Za-z0-9 _.:-]$/

function fail(): never {
  throw new TypeError("Invalid CSS selector")
}

function isSpace(character: string | undefined): boolean {
  return character === " " || character === "\t"
}

function isCompoundStart(character: string | undefined): boolean {
  return character !== undefined && (character === "&" || character === "." || character === "#"
    || character === "[" || character === ":" || TYPE_START.test(character))
}

class SelectorParser {
  private position = 0
  ampersands = 0
  private readonly text: string
  private readonly simple: boolean

  constructor(text: string, simple: boolean) {
    this.text = text
    this.simple = simple
  }

  private current(): string | undefined {
    return this.text[this.position]
  }

  private atEnd(): boolean {
    return this.position >= this.text.length
  }

  private skipSpace(): boolean {
    const start = this.position
    while (isSpace(this.current())) this.position++
    return this.position > start
  }

  private expect(character: string): void {
    if (this.current() !== character) fail()
    this.position++
  }

  parseSelector(): string {
    this.skipSpace()
    if (this.atEnd()) fail()
    this.parseComplex()
    this.skipSpace()
    if (!this.atEnd()) fail()
    let start = 0
    let end = this.text.length
    while (isSpace(this.text[start])) start++
    while (end > start && isSpace(this.text[end - 1])) end--
    return this.text.slice(start, end)
  }

  private parseComplex(): void {
    this.parseCompound()
    if (this.simple) {
      this.skipSpace()
      if (this.current() === ">" || isCompoundStart(this.current())) fail()
      return
    }
    for (;;) {
      const hadSpace = this.skipSpace()
      if (this.current() === ">") {
        this.position++
        this.skipSpace()
        this.parseCompound()
        continue
      }
      if (isCompoundStart(this.current())) {
        if (!hadSpace) fail()
        this.parseCompound()
        continue
      }
      break
    }
  }

  private parseCompound(): void {
    let count = 0
    for (;;) {
      const character = this.current()
      if (character === undefined) break
      if (character === "&") {
        if (this.simple) fail()
        this.ampersands++
        this.position++
        count++
        continue
      }
      if (character === ".") {
        this.position++
        this.parseIdent()
        count++
        continue
      }
      if (character === "#") {
        if (this.simple) fail()
        this.position++
        this.parseIdent()
        count++
        continue
      }
      if (character === "[") {
        this.parseAttribute()
        count++
        continue
      }
      if (character === ":") {
        this.parsePseudo()
        count++
        continue
      }
      if (TYPE_START.test(character)) {
        if (this.simple) fail()
        this.parseType()
        count++
        continue
      }
      break
    }
    if (count === 0) fail()
  }

  private parseIdent(): string {
    const start = this.position
    if (!IDENT_START.test(this.current() ?? "")) fail()
    this.position++
    while (this.current() !== undefined && IDENT_CHAR.test(this.current() ?? "")) this.position++
    return this.text.slice(start, this.position)
  }

  private parseType(): string {
    const start = this.position
    if (!TYPE_START.test(this.current() ?? "")) fail()
    this.position++
    while (this.current() !== undefined && TYPE_CHAR.test(this.current() ?? "")) this.position++
    const name = this.text.slice(start, this.position)
    if (RESERVED_TYPES.has(name.toLowerCase())) fail()
    return name
  }

  private parseAttribute(): void {
    this.expect("[")
    const start = this.position
    while (this.current() !== undefined && /[a-z0-9-]/.test(this.current() ?? "")) this.position++
    const name = this.text.slice(start, this.position)
    if (!ATTR_NAME.test(name)) fail()
    if (this.current() === "=") {
      this.position++
      if (this.current() !== '"') fail()
      this.position++
      for (;;) {
        const character = this.current()
        if (character === undefined) fail()
        if (character === '"') {
          this.position++
          break
        }
        if (!ATTR_VALUE_CHAR.test(character)) fail()
        this.position++
      }
    }
    this.expect("]")
  }

  private parsePseudo(): void {
    if (this.text.startsWith(":where(", this.position)) {
      this.position += ":where(".length
      this.parseSelectorList()
      this.expect(")")
      return
    }
    if (this.text.startsWith(":is(", this.position)) {
      this.position += ":is(".length
      this.parseSelectorList()
      this.expect(")")
      return
    }
    if (this.text.startsWith(":not(", this.position)) {
      this.position += ":not(".length
      this.parseCompound()
      this.expect(")")
      return
    }
    fail()
  }

  private parseSelectorList(): void {
    this.skipSpace()
    this.parseComplex()
    for (;;) {
      this.skipSpace()
      if (this.current() !== ",") break
      this.position++
      this.skipSpace()
      this.parseComplex()
    }
  }
}

function parse(selector: unknown, options: { simple?: boolean; ampersands?: 0 | 1 } = {}): string {
  if (typeof selector !== "string") throw new TypeError("CSS selector must be a string")
  const parser = new SelectorParser(selector, options.simple === true)
  const normalized = parser.parseSelector()
  if (options.ampersands !== undefined && parser.ampersands !== options.ampersands) {
    throw new TypeError(options.ampersands === 0
      ? "Selector must not contain &"
      : "Relative selector must contain & exactly once")
  }
  return normalized
}

/** A surface selector: a complex selector without `&` or a top-level comma. */
export function parseSurfaceSelector(selector: unknown): string {
  return parse(selector, { ampersands: 0 })
}

/** A dark relative selector containing `&` exactly once. */
export function parseDarkSelector(selector: unknown): string {
  return parse(selector, { ampersands: 1 })
}

/** A simple relative selector for explicit reduced motion: no type, `&` or combinators. */
export function parseSimpleSelector(selector: unknown): string {
  return parse(selector, { simple: true, ampersands: 0 })
}

export function replaceAmpersand(selector: string, root: string): string {
  return selector.split("&").join(root)
}
