import {
  SVG_ANIMATION_ELEMENTS,
  SVG_ELEMENTS,
  SVG_LINK_ATTRIBUTES,
  SVG_NAMESPACE,
  SVG_PICTURE_ELEMENTS,
  SVG_TEXT_ELEMENTS,
  XLINK_NAMESPACE,
  svgAnimatableAttribute,
  svgAttributeAllowed
} from '@shadestack/svg'
import { MAX_SVG_BYTES, SVG_REFUSALS, type SvgRefusal } from '../shared/media.ts'

/*
 * The check an SVG upload passes before the media library keeps it: a small, strict XML reader that refuses the
 * file, never rewrites it. It reads the file the way a browser's XML parser does where that matters for safety, and
 * refuses everything else: anything it would have to guess about is malformed.
 * - UTF-8 only (a UTF-8 byte order mark is fine), no characters XML forbids; at most `MAX_SVG_BYTES`.
 * - The XML declaration only at the very start; no other processing instruction, no DOCTYPE or ENTITY (so no
 *   external entities and no "billion laughs"), only the five predefined entities and character references.
 * - Comments as XML has them, CDATA sections only in text elements (`text`, `title`, `style`…); tags closed in
 *   order; one root, `svg` in the SVG namespace.
 * - Namespaces resolved as XML does: every element in the SVG namespace, attributes in no namespace, `xml:` or XLink;
 *   another namespace declared anywhere is refused.
 * - Elements and attributes from the allow-list (`@shadestack/svg`), case-sensitive as XML is; `on…` attributes,
 *   `script`, `foreignObject`, `iframe`, `embed` and `object` refused with their own reason.
 * - Values: `href` and `xlink:href` only to a `#fragment` (or a PNG, JPEG or WebP `data:` picture on `image` and
 *   `feImage`, checked by its first bytes); `url()` only to a `#fragment`; no `javascript:`, `vbscript:` or other
 *   `data:` anywhere, however it is spaced or cased; no backslashes (CSS escapes); in `style` (attribute and element)
 *   no `@import` or other at-rule but `@media` and `@keyframes`, no `image-set()` and the like; animations only of
 *   allowed attributes, never of a link, an event or an animation's controls, and no animation inside an animation
 *   or a `style` element.
 * - Its size: a width and height in pixels or a `viewBox`, so the image has dimensions like any other.
 */

export type SvgCheck
  = | { ok: true, width: number, height: number }
    | { ok: false, reason: SvgRefusal, name: string, line: number }

class Refused extends Error {
  readonly reason: SvgRefusal
  readonly at: number
  readonly what: string
  constructor(reason: SvgRefusal, at: number, what = '') {
    super(reason)
    this.reason = reason
    this.at = at
    this.what = what
  }
}

/** How deep elements may nest: deeper is no drawing anyone made, only a way to make a reader work. */
const MAX_DEPTH = 256
/** The largest width or height taken, in pixels. */
const MAX_SIDE = 100_000

// eslint-disable-next-line no-control-regex
const FORBIDDEN_CHARACTER = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/
const NAME = /[A-Za-z_][A-Za-z0-9._:-]*/y
const WHITESPACE = /[\t\n\r ]/
const FRAGMENT = /^#[A-Za-z_][\w.:-]*$/
const PICTURE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\t\n\r ]+)$/
/** Character references and the five predefined entities; any other `&` is malformed (there are no others without a DOCTYPE). */
const REFERENCE = /&(?:#x([0-9A-Fa-f]{1,6});|#([0-9]{1,7});|(lt|gt|amp|quot|apos);)/y
const PREDEFINED: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: '\'' }
/** Names that only ever mean script or another document, whatever their case or namespace. */
const DANGEROUS: Readonly<Record<string, SvgRefusal>> = {
  script: 'script', foreignobject: 'foreignObject', iframe: 'embedded', embed: 'embedded', object: 'embedded',
  frame: 'embedded', frameset: 'embedded', applet: 'embedded', portal: 'embedded'
}
/** CSS functions that load something by a string, not `url()`. */
const LOADING_FUNCTION = /(?:^|[^a-z-])(?:-webkit-)?(?:image-set|image|cross-fade|element|src)\(/
const AT_RULE = /@(-?[a-z][a-z-]*)/g
const ALLOWED_AT_RULES = new Set(['media', 'keyframes', '-webkit-keyframes'])

/** Checks an uploaded SVG file; on success its width and height in pixels. */
export function checkSvg(data: Uint8Array): SvgCheck {
  let text = ''
  try {
    if (data.byteLength > MAX_SVG_BYTES) throw new Refused('tooLarge', 0)
    text = decode(data)
    return { ok: true, ...read(text) }
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    return { ok: false, reason: error.reason, name: error.what, line: lineOf(text, error.at) }
  }
}

/** The file as text: UTF-8 only, a UTF-8 byte order mark dropped. */
function decode(data: Uint8Array): string {
  if ((data[0] === 0xFE && data[1] === 0xFF) || (data[0] === 0xFF && data[1] === 0xFE)) throw new Refused('encoding', 0)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(data)
  } catch {
    throw new Refused('encoding', 0)
  }
  return text
}

const lineOf = (text: string, at: number) => text.slice(0, at).split('\n').length

interface Scope {
  /** Prefix (`''` for the default namespace) → namespace. */
  namespaces: ReadonlyMap<string, string>
  /** The element as written (`svg:g`), for its end tag. */
  tag: string
  /** Its local name (`g`). */
  local: string
}

/** Where the reader is in the document, and what it has found so far. */
interface Reading {
  text: string
  /** The elements open, innermost last. */
  stack: Scope[]
  /** The position in the text. */
  at: number
  rootDone: boolean
  size: { width: number, height: number } | null
  /** The text of the `style` element being read (comments left out, CDATA as it is). */
  css: string | null
}

/** Reads the whole document; throws `Refused`. */
function read(text: string): { width: number, height: number } {
  const bad = FORBIDDEN_CHARACTER.exec(text)
  if (bad) throw new Refused('malformed', bad.index)
  const state: Reading = { text, stack: [], at: 0, rootDone: false, size: null, css: null }

  if (text.startsWith('<?xml') && WHITESPACE.test(text[5] ?? '')) state.at = declaration(text)

  while (state.at < text.length) readNext(state)
  if (state.stack.length || !state.size) throw new Refused(state.stack.length ? 'malformed' : 'notSvg', text.length)
  return state.size
}

/** Reads what comes next at `state.at`: text, a comment, CDATA, an end tag or a start tag; refuses a declaration or instruction. */
function readNext(state: Reading): void {
  const { text, at } = state
  if (text[at] !== '<') readText(state)
  else if (text.startsWith('<!--', at)) readComment(state)
  else if (text.startsWith('<![CDATA[', at)) readCdata(state)
  else if (text.startsWith('<!', at)) refuseDeclaration(text, at)
  else if (text.startsWith('<?', at)) refuseInstruction(text, at)
  else if (text.startsWith('</', at)) readEndTag(state)
  else readStartTag(state)
}

/** Text up to the next tag: references decoded, nothing but whitespace outside the root, kept as CSS inside a `style` element. */
function readText(state: Reading): void {
  const { text, at } = state
  const end = text.indexOf('<', at)
  const raw = text.slice(at, end === -1 ? text.length : end)
  if (raw.includes(']]>')) throw new Refused('malformed', at + raw.indexOf(']]>'))
  const value = references(raw, at)
  if (!state.stack.length && value.trim()) throw new Refused('malformed', at)
  if (state.css !== null) state.css += value
  state.at += raw.length
}

/** A comment as XML has them: no `--` inside, not ending in `-`. */
function readComment(state: Reading): void {
  const { text, at } = state
  const end = text.indexOf('-->', at + 4)
  if (end === -1) throw new Refused('malformed', at)
  const comment = text.slice(at + 4, end)
  if (comment.includes('--') || comment.endsWith('-')) throw new Refused('malformed', at)
  state.at = end + 3
}

/** A CDATA section, only where text is drawn or read (`text`, `title`, `style`…): Illustrator wraps its CSS in one. */
function readCdata(state: Reading): void {
  const { text, at } = state
  const end = text.indexOf(']]>', at + 9)
  if (end === -1 || !SVG_TEXT_ELEMENTS.has(state.stack.at(-1)?.local ?? '')) throw new Refused('malformed', at)
  if (state.css !== null) state.css += text.slice(at + 9, end)
  state.at = end + 3
}

/** A `<!` that is no comment or CDATA: a DOCTYPE or declaration of entities, or malformed. */
function refuseDeclaration(text: string, at: number): never {
  if (/^<!(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST|NOTATION)/i.test(text.slice(at, at + 10))) throw new Refused('doctype', at)
  throw new Refused('malformed', at)
}

/** A processing instruction, named for the message (the XML declaration is only read at the very start). */
function refuseInstruction(text: string, at: number): never {
  NAME.lastIndex = at + 2
  throw new Refused('instruction', at, NAME.exec(text)?.[0] ?? '')
}

/** An end tag, which must close the element open: the end of a `style` element has its CSS checked. */
function readEndTag(state: Reading): void {
  const { text, at, stack } = state
  NAME.lastIndex = at + 2
  const name = NAME.exec(text)?.[0]
  let end = NAME.lastIndex
  while (WHITESPACE.test(text[end] ?? '')) end++
  const open = stack.pop()
  if (!name || text[end] !== '>' || !open || open.tag !== name) throw new Refused('malformed', at)
  if (open.local === 'style' && state.css !== null) {
    checkCss(state.css, at, 'style')
    state.css = null
  }
  if (!stack.length) state.rootDone = true
  state.at = end + 1
}

/** A start tag: its element and attributes checked, the root's size taken, the element opened unless it closes itself. */
function readStartTag(state: Reading): void {
  const { text, at, stack } = state
  if (state.rootDone) throw new Refused('malformed', at)
  const tag = startTag(text, at)
  const parent = stack.at(-1)
  const element = resolveElement(tag, parent, !parent, at)
  // An animation animates its parent: never another animation's controls or a `style` element's.
  if (SVG_ANIMATION_ELEMENTS.has(element.local) && parent && (SVG_ANIMATION_ELEMENTS.has(parent.local) || parent.local === 'style')) {
    throw new Refused('animation', at, tag.name)
  }
  checkAttributes(element.local, element.namespaces, tag.attributes, at)
  if (!parent) state.size = sizeOf(tag.attributes, at)
  if (stack.length >= MAX_DEPTH) throw new Refused('malformed', at)
  if (tag.selfClosing) {
    if (!parent) state.rootDone = true
  } else {
    stack.push(element)
    if (element.local === 'style') state.css = ''
  }
  state.at = tag.end
}

/** The XML declaration at the start: version 1.0 or 1.1, UTF-8 if an encoding is named. Returns where it ends. */
function declaration(text: string): number {
  const end = text.indexOf('?>')
  const found = end === -1 ? null : /^<\?xml\s+version\s*=\s*(["'])1\.[01]\1(?:\s+encoding\s*=\s*(["'])([A-Za-z][A-Za-z0-9._-]*)\2)?(?:\s+standalone\s*=\s*(["'])(?:yes|no)\4)?\s*\?>$/.exec(text.slice(0, end + 2))
  if (!found) throw new Refused('malformed', 0)
  if (found[3] && found[3].toLowerCase() !== 'utf-8') throw new Refused('encoding', 0, found[3])
  return end + 2
}

/** Text or an attribute's value with its references decoded; any other `&` is malformed. */
function references(raw: string, at: number): string {
  if (!raw.includes('&')) return raw
  let out = ''
  let index = 0
  while (index < raw.length) {
    const amp = raw.indexOf('&', index)
    if (amp === -1) break
    out += raw.slice(index, amp)
    REFERENCE.lastIndex = amp
    const match = REFERENCE.exec(raw)
    if (!match) throw new Refused('malformed', at + amp)
    if (match[3]) {
      out += PREDEFINED[match[3]]
    } else {
      const code = Number.parseInt(match[1] ?? match[2]!, match[1] ? 16 : 10)
      const char = code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : '\u0000'
      if (FORBIDDEN_CHARACTER.test(char)) throw new Refused('malformed', at + amp)
      out += char
    }
    index = REFERENCE.lastIndex
  }
  return out + raw.slice(index)
}

interface StartTag {
  name: string
  attributes: [string, string][]
  selfClosing: boolean
  end: number
}

/** `<name attr="value" …>` or `…/>`: quoted values only, whitespace between attributes, each name once. */
function startTag(text: string, at: number): StartTag {
  NAME.lastIndex = at + 1
  const name = NAME.exec(text)?.[0]
  if (!name) throw new Refused('malformed', at)
  let index = NAME.lastIndex
  const attributes: [string, string][] = []
  const seen = new Set<string>()
  for (;;) {
    const before = index
    while (WHITESPACE.test(text[index] ?? '')) index++
    if (text.startsWith('/>', index)) return { name, attributes, selfClosing: true, end: index + 2 }
    if (text[index] === '>') return { name, attributes, selfClosing: false, end: index + 1 }
    if (index === before) throw new Refused('malformed', index)
    NAME.lastIndex = index
    const attribute = NAME.exec(text)?.[0]
    if (!attribute || seen.has(attribute)) throw new Refused('malformed', index)
    seen.add(attribute)
    index = NAME.lastIndex
    while (WHITESPACE.test(text[index] ?? '')) index++
    if (text[index] !== '=') throw new Refused('malformed', index)
    index++
    while (WHITESPACE.test(text[index] ?? '')) index++
    const quote = text[index]
    if (quote !== '"' && quote !== '\'') throw new Refused('malformed', index)
    const close = text.indexOf(quote, index + 1)
    if (close === -1) throw new Refused('malformed', index)
    const raw = text.slice(index + 1, close)
    if (raw.includes('<')) throw new Refused('malformed', index)
    // XML normalises whitespace in attribute values to spaces.
    attributes.push([attribute, references(raw, index + 1).replace(/[\t\n\r]/g, ' ')])
    index = close + 1
  }
}

/** The element's namespaces (its own declarations checked) and local name; refuses one that is not allowed. */
function resolveElement(tag: StartTag, parent: Scope | undefined, root: boolean, at: number): Scope {
  const namespaces = new Map(parent?.namespaces ?? [['xml', 'http://www.w3.org/XML/1998/namespace']])
  for (const [name, value] of tag.attributes) {
    if (name === 'xmlns') {
      if (value !== SVG_NAMESPACE) throw new Refused('namespace', at, name)
      namespaces.set('', value)
    } else if (name.startsWith('xmlns:')) {
      const prefix = name.slice(6)
      if (!prefix || prefix.includes(':') || prefix === 'xml' || prefix === 'xmlns' || (value !== SVG_NAMESPACE && value !== XLINK_NAMESPACE)) {
        throw new Refused('namespace', at, name)
      }
      namespaces.set(prefix, value)
    }
  }
  const [prefix, local] = split(tag.name, at)
  const dangerous = DANGEROUS[local.toLowerCase()]
  if (dangerous) throw new Refused(dangerous, at, tag.name)
  const namespace = namespaces.get(prefix)
  if (namespace === undefined) throw new Refused(prefix ? 'malformed' : 'namespace', at, tag.name)
  if (namespace !== SVG_NAMESPACE) throw new Refused('namespace', at, tag.name)
  if (root && local !== 'svg') throw new Refused('notSvg', at, tag.name)
  if (!Object.hasOwn(SVG_ELEMENTS, local)) throw new Refused('element', at, tag.name)
  return { namespaces, tag: tag.name, local }
}

/** `[prefix, local]` of a qualified name; a name with more than one colon is malformed. */
function split(name: string, at: number): [string, string] {
  const parts = name.split(':')
  if (parts.length > 2 || parts.some(part => !part)) throw new Refused('malformed', at, name)
  return parts.length === 2 ? [parts[0]!, parts[1]!] : ['', parts[0]!]
}

/** Each attribute against the allow-list, and its value. */
function checkAttributes(element: string, namespaces: ReadonlyMap<string, string>, attributes: [string, string][], at: number): void {
  for (const [name, value] of attributes) {
    if (name === 'xmlns' || name.startsWith('xmlns:')) continue
    const [prefix, local] = split(name, at)
    if (/^on/i.test(local)) throw new Refused('event', at, name)
    let key = local
    if (prefix) {
      const namespace = namespaces.get(prefix)
      if (namespace === undefined) throw new Refused('malformed', at, name)
      if (namespace === XLINK_NAMESPACE) key = `xlink:${local}`
      else if (prefix === 'xml') key = `xml:${local}`
      else throw new Refused('attribute', at, name)
    }
    if (!svgAttributeAllowed(element, key)) throw new Refused('attribute', at, name)
    checkValue(element, key, name, value, at)
  }
}

/** Whitespace and control characters out, lower case: how a browser reads a scheme (`java\tscript:`, `JaVaScRiPt:`). */
// eslint-disable-next-line no-control-regex
const compact = (value: string) => value.replace(/[\u0000-\u0020]/g, '').toLowerCase()
/** A scheme that runs script or carries a document, where an address can start (`metadata:` in a word is none). */
const SCRIPT_SCHEME = /(?:^|[^a-z0-9+.-])(?:javascript|vbscript|data):/

function checkValue(element: string, key: string, name: string, value: string, at: number): void {
  const flat = compact(value)
  if (SVG_LINK_ATTRIBUTES.has(key)) {
    const target = value.trim()
    if (FRAGMENT.test(target)) return
    if (SVG_PICTURE_ELEMENTS.has(element) && flat.startsWith('data:')) {
      if (picture(target)) return
      throw new Refused('scriptUrl', at, name)
    }
    throw new Refused(/^(?:javascript|vbscript|data):/.test(flat) ? 'scriptUrl' : 'external', at, name)
  }
  if (SCRIPT_SCHEME.test(flat)) throw new Refused('scriptUrl', at, name)
  if (SVG_ANIMATION_ELEMENTS.has(element) && key === 'attributeName' && !svgAnimatableAttribute(value.trim())) {
    throw new Refused('animation', at, value.trim())
  }
  checkCss(value, at, name, key === 'style')
}

/** A `data:` PNG, JPEG or WebP picture whose bytes are what it says. */
function picture(value: string): boolean {
  const found = PICTURE.exec(value)
  if (!found) return false
  const bytes = Buffer.from(found[2]!.replace(/\s/g, ''), 'base64')
  switch (found[1]) {
    case 'png': return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))
    case 'jpeg': return bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF
    default: return bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  }
}

/**
 * CSS in a `style` element or attribute, and any attribute's value (presentation attributes are CSS too): no escapes,
 * no `<`, `url()` only to a `#fragment`, no loading functions, at-rules only `@media` and `@keyframes`.
 */
function checkCss(css: string, at: number, name: string, stylesheet = true): void {
  if (css.includes('\\') || css.includes('<')) throw new Refused('style', at, name)
  let text = css
  if (text.includes('/*')) {
    text = text.replace(/\/\*[\s\S]*?\*\//g, ' ')
    if (text.includes('/*')) throw new Refused('style', at, name)
  }
  const lower = text.toLowerCase()
  if (SCRIPT_SCHEME.test(compact(lower))) throw new Refused('scriptUrl', at, name)
  if (lower.includes('@import')) throw new Refused('external', at, name)
  for (const [, rule] of stylesheet ? lower.matchAll(AT_RULE) : []) {
    if (rule === 'import') throw new Refused('external', at, name)
    if (!ALLOWED_AT_RULES.has(rule!)) throw new Refused('style', at, name)
  }
  if (LOADING_FUNCTION.test(lower)) throw new Refused('external', at, name)
  if (/expression\s*\(|behavior\s*:|-moz-binding/.test(lower)) throw new Refused('style', at, name)
  for (let index = lower.indexOf('url'); index !== -1; index = lower.indexOf('url', index + 3)) {
    let open = index + 3
    while (/\s/.test(lower[open] ?? '')) open++
    if (lower[open] !== '(') continue
    const close = lower.indexOf(')', open)
    if (close === -1) throw new Refused('style', at, name)
    const target = text.slice(open + 1, close).trim().replace(/^(["'])(.*)\1$/, '$2').trim()
    if (!FRAGMENT.test(target)) throw new Refused('external', at, name)
  }
}

/** A length in pixels (`24`, `24px`, `2.5e1`), or null for anything else (`100%`, `2em`). */
function pixels(value: string | undefined): number | null {
  const found = value === undefined ? null : /^\s*([+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(?:px)?\s*$/i.exec(value)
  const number = found ? Number(found[1]) : Number.NaN
  return Number.isFinite(number) && number > 0 ? number : null
}

/** The root's size: its width and height in pixels, or its `viewBox` (the other side kept in its proportions). */
function sizeOf(attributes: [string, string][], at: number): { width: number, height: number } {
  const get = (name: string) => attributes.find(([key]) => key === name)?.[1]
  const box = get('viewBox')?.trim().split(/[\s,]+/).map(Number)
  const view = box?.length === 4 && box.every(Number.isFinite) && box[2]! > 0 && box[3]! > 0 ? { width: box[2]!, height: box[3]! } : null
  let width = pixels(get('width'))
  let height = pixels(get('height'))
  if (view) {
    if (width === null && height === null) ({ width, height } = view)
    else if (width === null) width = height! * view.width / view.height
    else if (height === null) height = width * view.height / view.width
  }
  if (width === null || height === null) throw new Refused('size', at)
  const size = { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) }
  if (size.width > MAX_SIDE || size.height > MAX_SIDE) throw new Refused('size', at)
  return size
}

/** Whether the bytes are meant as an SVG (or other XML) file: they start with `<` or a byte order mark. Never sent to the image library. */
export function looksLikeXml(data: Uint8Array): boolean {
  let index = data[0] === 0xEF && data[1] === 0xBB && data[2] === 0xBF ? 3 : 0
  if ((data[0] === 0xFE && data[1] === 0xFF) || (data[0] === 0xFF && data[1] === 0xFE) || (data[0] === 0x00 && data[1] === 0x3C)) return true
  while (index < data.length && (data[index] === 0x20 || data[index] === 0x09 || data[index] === 0x0A || data[index] === 0x0D)) index++
  return data[index] === 0x3C
}

export { SVG_REFUSALS }
