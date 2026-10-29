/*
 * A raw HTML embed (editor plan rule 1): the one node whose content is HTML an editor writes, for what no element or
 * component covers (a map, a booking widget's snippet). Three lines of defence:
 * 1. **A separate permission.** `validateTree` refuses every embed unless it is told the saver may embed
 *    (`embeds: true`); which action holds that permission is the collection owner's (`treeEmbeds`), and core keeps
 *    an unchanged embed when someone without it saves.
 * 2. **A first check when saved** (`embedProblem`, here): a size limit, and no `<script`, no `on…=` event handler
 *    attribute, no `javascript:` or `vbscript:` URL (also with tab, LF or CR inside, or written with character
 *    references, as browsers read it) and no `srcdoc`, anywhere in the string. It is a tripwire for the
 *    obvious, not a sanitiser: HTML can hide script in ways no pattern catches.
 * 3. **The sanitiser when rendered** (B4's): every renderer passes the HTML through an allow-list sanitiser before it
 *    reaches the page, removing what (2) can't see (`base`, `meta`, `object`, form actions, styles, encoded URLs).
 */

/** The most characters one embed holds. */
export const MAX_EMBED = 20_000

const SCRIPT_TAG = /<\s*\/?\s*script/i
/** An attribute whose name starts with `on`, after whitespace, a slash or a quote, as browsers read it (`<svg/onload=`). */
const EVENT_ATTRIBUTE = /[\s"'/]on[a-z]+\s*=/i
const SCRIPT_URL = /(?:java|vb)script\s*:/i
const SRCDOC = /[\s"'/]srcdoc\s*=/i

/** Character references a browser decodes in an attribute value: numeric (`&#x61;`, `&#97`), and the named ones that matter in a scheme. */
const CHARACTER_REFERENCE = /&#(?:x([0-9a-f]+)|([0-9]+));?|&(tab|newline|colon|amp|quot|apos|lt|gt|nbsp);/gi
const NAMED: Readonly<Record<string, string>> = { tab: '\t', newline: '\n', colon: ':', amp: '&', quot: '"', apos: '\'', lt: '<', gt: '>', nbsp: '\u00A0' }
/** ASCII tab, LF and CR: a browser's URL parser drops them anywhere in a URL (`java\nscript:`). */
const URL_DROPPED = /[\t\n\r]/g

/** A code point a numeric reference names, as a browser decodes it (out of range or a surrogate: U+FFFD). */
function fromReference(digits: string, radix: number): string {
  // Leading zeros count for nothing (`&#x0000061;`); past eight digits it is out of range in either base.
  const significant = digits.replace(/^0+/, '')
  const code = significant.length > 8 ? Infinity : Number.parseInt(significant || '0', radix)
  return code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : '\uFFFD'
}

/**
 * `html` as a browser reads a URL in it: character references decoded once (as in an attribute value, so `&amp;#x61;`
 * stays `&#x61;`), then tab, LF and CR removed. Only for finding script URLs: the result is never stored or rendered.
 */
function asUrlText(html: string): string {
  return html
    .replace(CHARACTER_REFERENCE, (_, hex: string | undefined, decimal: string | undefined, name: string | undefined) =>
      hex ? fromReference(hex, 16) : decimal ? fromReference(decimal, 10) : NAMED[name!.toLowerCase()]!)
    .replace(URL_DROPPED, '')
}

/** Why `html` may not be stored as an embed, or null (the first check; the renderers' sanitiser still runs). */
export function embedProblem(html: string): string | null {
  if (html.length > MAX_EMBED) return `An embed may hold at most ${MAX_EMBED} characters`
  if (SCRIPT_TAG.test(html)) return 'An embed cannot contain scripts'
  if (EVENT_ATTRIBUTE.test(html)) return 'An embed cannot contain event handler attributes (on…)'
  if (SCRIPT_URL.test(html) || SCRIPT_URL.test(asUrlText(html))) return 'An embed cannot contain javascript: or vbscript: URLs'
  if (SRCDOC.test(html)) return 'An embed cannot contain srcdoc'
  return null
}
