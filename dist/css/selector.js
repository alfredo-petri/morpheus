// Restricted CSS selector grammar for host-provided selectors (C1). Nothing from a data value
// ever reaches a stylesheet: these functions reject injection, tags and reserved roots with
// `TypeError` before any CSS is emitted.
const RESERVED_TYPES = new Set(["html", "body", "head", "style", "script"]);
const TYPE_START = /^[a-z]/;
const TYPE_CHAR = /^[a-z0-9-]/;
const IDENT_START = /^[A-Za-z]/;
const IDENT_CHAR = /^[A-Za-z0-9-]/;
const ATTR_NAME = /^(?:data-[a-z0-9-]+|aria-[a-z0-9-]+|role)$/;
const ATTR_VALUE_CHAR = /^[A-Za-z0-9 _.:-]$/;
function fail() {
    throw new TypeError("Invalid CSS selector");
}
function isSpace(character) {
    return character === " " || character === "\t";
}
function isCompoundStart(character) {
    return character !== undefined && (character === "&" || character === "." || character === "#"
        || character === "[" || character === ":" || TYPE_START.test(character));
}
class SelectorParser {
    position = 0;
    ampersands = 0;
    text;
    simple;
    constructor(text, simple) {
        this.text = text;
        this.simple = simple;
    }
    current() {
        return this.text[this.position];
    }
    atEnd() {
        return this.position >= this.text.length;
    }
    skipSpace() {
        const start = this.position;
        while (isSpace(this.current()))
            this.position++;
        return this.position > start;
    }
    expect(character) {
        if (this.current() !== character)
            fail();
        this.position++;
    }
    parseSelector() {
        this.skipSpace();
        if (this.atEnd())
            fail();
        this.parseComplex();
        this.skipSpace();
        if (!this.atEnd())
            fail();
        let start = 0;
        let end = this.text.length;
        while (isSpace(this.text[start]))
            start++;
        while (end > start && isSpace(this.text[end - 1]))
            end--;
        return this.text.slice(start, end);
    }
    parseComplex() {
        this.parseCompound();
        if (this.simple) {
            this.skipSpace();
            if (this.current() === ">" || isCompoundStart(this.current()))
                fail();
            return;
        }
        for (;;) {
            const hadSpace = this.skipSpace();
            if (this.current() === ">") {
                this.position++;
                this.skipSpace();
                this.parseCompound();
                continue;
            }
            if (isCompoundStart(this.current())) {
                if (!hadSpace)
                    fail();
                this.parseCompound();
                continue;
            }
            break;
        }
    }
    parseCompound() {
        let count = 0;
        for (;;) {
            const character = this.current();
            if (character === undefined)
                break;
            if (character === "&") {
                if (this.simple)
                    fail();
                this.ampersands++;
                this.position++;
                count++;
                continue;
            }
            if (character === ".") {
                this.position++;
                this.parseIdent();
                count++;
                continue;
            }
            if (character === "#") {
                if (this.simple)
                    fail();
                this.position++;
                this.parseIdent();
                count++;
                continue;
            }
            if (character === "[") {
                this.parseAttribute();
                count++;
                continue;
            }
            if (character === ":") {
                this.parsePseudo();
                count++;
                continue;
            }
            if (TYPE_START.test(character)) {
                if (this.simple)
                    fail();
                this.parseType();
                count++;
                continue;
            }
            break;
        }
        if (count === 0)
            fail();
    }
    parseIdent() {
        const start = this.position;
        if (!IDENT_START.test(this.current() ?? ""))
            fail();
        this.position++;
        while (this.current() !== undefined && IDENT_CHAR.test(this.current() ?? ""))
            this.position++;
        return this.text.slice(start, this.position);
    }
    parseType() {
        const start = this.position;
        if (!TYPE_START.test(this.current() ?? ""))
            fail();
        this.position++;
        while (this.current() !== undefined && TYPE_CHAR.test(this.current() ?? ""))
            this.position++;
        const name = this.text.slice(start, this.position);
        if (RESERVED_TYPES.has(name.toLowerCase()))
            fail();
        return name;
    }
    parseAttribute() {
        this.expect("[");
        const start = this.position;
        while (this.current() !== undefined && /[a-z0-9-]/.test(this.current() ?? ""))
            this.position++;
        const name = this.text.slice(start, this.position);
        if (!ATTR_NAME.test(name))
            fail();
        if (this.current() === "=") {
            this.position++;
            if (this.current() !== '"')
                fail();
            this.position++;
            for (;;) {
                const character = this.current();
                if (character === undefined)
                    fail();
                if (character === '"') {
                    this.position++;
                    break;
                }
                if (!ATTR_VALUE_CHAR.test(character))
                    fail();
                this.position++;
            }
        }
        this.expect("]");
    }
    parsePseudo() {
        if (this.text.startsWith(":where(", this.position)) {
            this.position += ":where(".length;
            this.parseSelectorList();
            this.expect(")");
            return;
        }
        if (this.text.startsWith(":is(", this.position)) {
            this.position += ":is(".length;
            this.parseSelectorList();
            this.expect(")");
            return;
        }
        if (this.text.startsWith(":not(", this.position)) {
            this.position += ":not(".length;
            this.parseCompound();
            this.expect(")");
            return;
        }
        fail();
    }
    parseSelectorList() {
        this.skipSpace();
        this.parseComplex();
        for (;;) {
            this.skipSpace();
            if (this.current() !== ",")
                break;
            this.position++;
            this.skipSpace();
            this.parseComplex();
        }
    }
}
function parse(selector, options = {}) {
    if (typeof selector !== "string")
        throw new TypeError("CSS selector must be a string");
    const parser = new SelectorParser(selector, options.simple === true);
    const normalized = parser.parseSelector();
    if (options.ampersands !== undefined && parser.ampersands !== options.ampersands) {
        throw new TypeError(options.ampersands === 0
            ? "Selector must not contain &"
            : "Relative selector must contain & exactly once");
    }
    return normalized;
}
/** A surface selector: a complex selector without `&` or a top-level comma. */
export function parseSurfaceSelector(selector) {
    return parse(selector, { ampersands: 0 });
}
/** A dark relative selector containing `&` exactly once. */
export function parseDarkSelector(selector) {
    return parse(selector, { ampersands: 1 });
}
/** A simple relative selector for explicit reduced motion: no type, `&` or combinators. */
export function parseSimpleSelector(selector) {
    return parse(selector, { simple: true, ampersands: 0 });
}
export function replaceAmpersand(selector, root) {
    return selector.split("&").join(root);
}
