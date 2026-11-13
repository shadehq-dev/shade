import { LEGACY_REFERENCES, NAMED_REFERENCES } from './entities.ts'

/*
 * A small HTML tokenizer for the embed sanitiser (sanitize.ts) and the conformance suite's normaliser. It reads HTML
 * the way the HTML standard's tokenizer does where that matters for safety: tag and attribute names end where a
 * browser ends them, `<!--…-->`, `<!…>` and `<?…>` are comments, attribute values may be quoted either way or not at
 * all, character references are decoded, and the raw text elements (`script`, `style`, `textarea`, `title`, `xmp`,
 * `iframe`, `noembed`, `noframes`, `noscript`, `plaintext`) run to their own end tag without any markup inside.
 *
 * It never builds HTML: the sanitiser builds elements from its tokens and the writer escapes everything again, so a
 * difference between this tokenizer and a browser can only change what is kept, never let markup through.
 */

export type Token
  = | { type: 'text', text: string }
    | { type: 'start', name: string, attributes: [string, string][], selfClosing: boolean }
    | { type: 'end', name: string }

/** Elements whose content is text up to their own end tag. */
const RAW_TEXT = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'textarea', 'title'])
const WHITESPACE = /[\t\n\f\r ]/

/** A code point a numeric reference names, as browsers decode it (0, out of range or a surrogate: U+FFFD). */
function codePoint(digits: string, radix: number): string {
  const significant = digits.replace(/^0+/, '')
  const code = significant.length > 8 ? Infinity : Number.parseInt(significant || '0', radix)
  return code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : '�'
}

const REFERENCE = /&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([A-Za-z][A-Za-z0-9]*)(;?))/g

/**
 * Character references decoded once, as a browser decodes text, or with `attribute` an attribute value: a name in
 * `NAMED_REFERENCES` with its `;`, or the longest legacy name it starts with without one (`&copy2026`: ©2026), except
 * in an attribute value where a letter, digit or `=` follows (`?a=1&copy=2` stays).
 */
export function decodeEntities(text: string, attribute = false): string {
  if (!text.includes('&')) return text
  return text.replace(REFERENCE, (whole: string, hex: string | undefined, decimal: string | undefined, name: string | undefined, semicolon: string, at: number) => {
    if (hex) return codePoint(hex, 16)
    if (decimal) return codePoint(decimal, 10)
    if (!name) return whole
    if (semicolon && Object.hasOwn(NAMED_REFERENCES, name)) return NAMED_REFERENCES[name]!
    let legacy = name.length
    while (legacy > 1 && !LEGACY_REFERENCES.has(name.slice(0, legacy))) legacy--
    if (legacy < 2) return whole
    const next = legacy < name.length ? name[legacy] : semicolon || text[at + whole.length]
    if (attribute && next !== undefined && /[A-Za-z0-9=]/.test(next)) return whole
    return NAMED_REFERENCES[name.slice(0, legacy)]! + name.slice(legacy) + semicolon
  })
}

/** The tokens of `html`, comments and doctypes left out. Linear in its length. */
export function tokenize(html: string): Token[] {
  const tokens: Token[] = []
  let text = ''
  let at = 0
  const flush = () => {
    if (text) tokens.push({ type: 'text', text: decodeEntities(text) })
    text = ''
  }
  const isLetter = (char: string | undefined) => char !== undefined && /[A-Za-z]/.test(char)

  while (at < html.length) {
    const char = html[at]!
    if (char !== '<') {
      const next = html.indexOf('<', at)
      text += next === -1 ? html.slice(at) : html.slice(at, next)
      at = next === -1 ? html.length : next
      continue
    }
    const after = html[at + 1]
    // A comment, a doctype, CDATA or a processing instruction: up to the next `-->` or `>`, never output.
    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at + 4)
      at = end === -1 ? html.length : end + 3
      continue
    }
    if (after === '!' || after === '?' || (after === '/' && !isLetter(html[at + 2]) && html[at + 2] !== '>')) {
      const end = html.indexOf('>', at + 2)
      at = end === -1 ? html.length : end + 1
      continue
    }
    if (after === '/' && html[at + 2] === '>') {
      at += 3
      continue
    }
    const closing = after === '/'
    const nameStart = at + (closing ? 2 : 1)
    if (!isLetter(html[nameStart])) {
      // A `<` that opens nothing is text.
      text += '<'
      at++
      continue
    }
    flush()
    let cursor = nameStart
    while (cursor < html.length && !WHITESPACE.test(html[cursor]!) && html[cursor] !== '/' && html[cursor] !== '>') cursor++
    const name = html.slice(nameStart, cursor).toLowerCase()
    const attributes: [string, string][] = []
    let selfClosing = false
    // Attributes, as the standard's "before attribute name" and following states read them.
    while (cursor < html.length && html[cursor] !== '>') {
      const current = html[cursor]!
      if (WHITESPACE.test(current)) {
        cursor++
        continue
      }
      if (current === '/') {
        selfClosing = html[cursor + 1] === '>'
        cursor++
        continue
      }
      const attributeStart = cursor
      // A name's first character may be `=`; after it, a name runs to whitespace, `/`, `>` or `=`.
      cursor++
      while (cursor < html.length && !WHITESPACE.test(html[cursor]!) && !'/>='.includes(html[cursor]!)) cursor++
      const attribute = html.slice(attributeStart, cursor).toLowerCase()
      let value = ''
      let look = cursor
      while (look < html.length && WHITESPACE.test(html[look]!)) look++
      if (html[look] === '=') {
        look++
        while (look < html.length && WHITESPACE.test(html[look]!)) look++
        const quote = html[look]
        if (quote === '"' || quote === '\'') {
          const end = html.indexOf(quote, look + 1)
          value = html.slice(look + 1, end === -1 ? html.length : end)
          cursor = end === -1 ? html.length : end + 1
        } else {
          const start = look
          while (look < html.length && !WHITESPACE.test(html[look]!) && html[look] !== '>') look++
          value = html.slice(start, look)
          cursor = look
        }
      }
      // The first of an attribute given twice counts, as in browsers.
      if (!attributes.some(([existing]) => existing === attribute)) attributes.push([attribute, decodeEntities(value, true)])
    }
    at = cursor + 1
    if (closing) {
      tokens.push({ type: 'end', name })
      continue
    }
    tokens.push({ type: 'start', name, attributes, selfClosing })
    if (name === 'plaintext') {
      // Everything after it is text, to the end.
      tokens.push({ type: 'text', text: html.slice(at) })
      at = html.length
    } else if (RAW_TEXT.has(name)) {
      // Also when written `<script/>`: browsers ignore the slash on an element that is not void.
      // Raw text up to `</name` followed by whitespace, `/` or `>`, as browsers end it.
      const pattern = new RegExp(`</${name}[\\t\\n\\f\\r />]`, 'ig')
      pattern.lastIndex = at
      const end = pattern.exec(html)
      const stop = end ? end.index : html.length
      if (stop > at) tokens.push({ type: 'text', text: name === 'textarea' || name === 'title' ? decodeEntities(html.slice(at, stop)) : html.slice(at, stop) })
      at = stop
    }
  }
  flush()
  return tokens
}
