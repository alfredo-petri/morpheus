// Restricted CSS selector grammar for host-provided selectors (C1). Nothing from a data value
// ever reaches a stylesheet: these functions reject injection, tags and reserved roots before
// any CSS is emitted.
const RESERVED = new Set(["html", "body", "head", "style", "script"]);
const TYPE_START = /^[a-z]/;
const TYPE_CHAR = /^[a-z0-9-]/;
const IDENT_START = /^[A-Za-z]/;
const IDENT_CHAR = /^[A-Za-z0-9-]/;
const ATTR_NAME = /^(?:data-[a-z0-9-]+|aria-[a-z0-9-]+|role)$/;
const ATTR_VALUE = /^[A-Za-z0-9 _.:-]$/;
function fail() {
    throw new TypeError("Invalid selector");
}
function isSpace(character) {
    return character === " " || character === "\t";
}
function isStart(character) {
    return character !== undefined && (character === "&" || character === "." || character === "#"
        || character === "[" || character === ":" || TYPE_START.test(character));
}
function parseWith(selector, simple, ampersands, rootStartsType = false) {
    if (typeof selector !== "string")
        fail();
    const text = selector;
    let position = 0;
    let seenAmpersands = 0;
    const current = () => text[position];
    const skipSpace = () => {
        const start = position;
        while (isSpace(current()))
            position++;
        return position > start;
    };
    const expect = (character) => {
        if (current() !== character)
            fail();
        position++;
    };
    const parseIdent = () => {
        if (!IDENT_START.test(current() ?? ""))
            fail();
        position++;
        while (current() !== undefined && IDENT_CHAR.test(current() ?? ""))
            position++;
    };
    const parseType = () => {
        if (!TYPE_START.test(current() ?? ""))
            fail();
        const start = position;
        position++;
        while (current() !== undefined && TYPE_CHAR.test(current() ?? ""))
            position++;
        if (RESERVED.has(text.slice(start, position).toLowerCase()))
            fail();
    };
    const parseAttribute = () => {
        expect("[");
        const start = position;
        while (current() !== undefined && /[a-z0-9-]/.test(current() ?? ""))
            position++;
        if (!ATTR_NAME.test(text.slice(start, position)))
            fail();
        if (current() === "=") {
            position++;
            if (current() !== '"')
                fail();
            position++;
            for (;;) {
                const character = current();
                if (character === undefined)
                    fail();
                if (character === '"') {
                    position++;
                    break;
                }
                if (!ATTR_VALUE.test(character))
                    fail();
                position++;
            }
        }
        expect("]");
    };
    const parseSelectorList = () => {
        skipSpace();
        parseComplex();
        for (;;) {
            skipSpace();
            if (simple || current() !== ",")
                break;
            position++;
            skipSpace();
            parseComplex();
        }
    };
    const parsePseudo = () => {
        for (const [name, list] of [[":where(", true], [":is(", true], [":not(", false]]) {
            if (!text.startsWith(name, position))
                continue;
            position += name.length;
            if (list) {
                parseSelectorList();
                expect(")");
            }
            else {
                parseCompound();
                expect(")");
            }
            return;
        }
        fail();
    };
    const parseCompound = () => {
        let count = 0;
        for (;;) {
            const character = current();
            if (character === undefined)
                break;
            if (character === "&") {
                if (simple || (rootStartsType && count > 0))
                    fail();
                seenAmpersands++;
                position++;
            }
            else if (character === "." || character === "#") {
                if (character === "#" && simple)
                    fail();
                position++;
                parseIdent();
            }
            else if (character === "[") {
                parseAttribute();
            }
            else if (character === ":") {
                parsePseudo();
            }
            else if (TYPE_START.test(character)) {
                if (simple || count > 0)
                    fail();
                parseType();
            }
            else {
                break;
            }
            count++;
        }
        if (count === 0)
            fail();
    };
    const parseComplex = () => {
        parseCompound();
        if (simple) {
            skipSpace();
            if (current() === ">" || isStart(current()))
                fail();
            return;
        }
        for (;;) {
            const hadSpace = skipSpace();
            if (current() === ">") {
                position++;
                skipSpace();
                parseCompound();
                continue;
            }
            if (isStart(current())) {
                if (!hadSpace)
                    fail();
                parseCompound();
                continue;
            }
            break;
        }
    };
    const parseSelector = () => {
        skipSpace();
        if (position >= text.length)
            fail();
        parseComplex();
        skipSpace();
        if (position < text.length)
            fail();
    };
    parseSelector();
    if (ampersands !== undefined && seenAmpersands !== ampersands)
        fail();
    let start = 0;
    let end = text.length;
    while (isSpace(text[start]))
        start++;
    while (end > start && isSpace(text[end - 1]))
        end--;
    return text.slice(start, end);
}
export function parseSurfaceSelector(selector) {
    return parseWith(selector, false, 0);
}
export function parseDarkSelector(selector, rootStartsType = false) {
    return parseWith(selector, false, 1, rootStartsType);
}
export function parseSimpleSelector(selector) {
    return parseWith(selector, true, 0);
}
export function replaceAmpersand(selector, root) {
    return selector.split("&").join(root);
}
