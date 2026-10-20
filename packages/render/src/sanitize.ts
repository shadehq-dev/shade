import { isDomPropertyName, LINK_SCHEMES, MEDIA_SCHEMES, placeInside, placementProblem, TOP, urlProblem, WEB_SCHEMES, type Place, type TreeNode } from '@shadestack/tree'
import type { AttributeValues, ResolvedElement, ResolvedNode } from './resolved'
import { tokenize } from './tokenize'

/*
 * The embed sanitiser (editor plan rule 1, decision 0063): a raw HTML embed's string becomes plain resolved elements,
 * built from a strict allow-list of tags and attributes, and is never written as HTML again: renderers render the
 * elements like any others, and their text and attribute values are escaped on the way out. The tree's first check
 * (`embedProblem`, on save) is a tripwire; this is the defence.
 *
 * - Tags: text, headings, lists, tables, quotes, figures, images, links and the sectioning elements. Everything else
 *   either goes with its content (scripts, styles, `iframe`, `object`, `embed`, `svg`, `math`, `template`, forms and
 *   their controls, `noscript`, `base`, `meta`, `link`, media) or is unwrapped, keeping its content as text and
 *   allowed elements (`font`, `center`, unknown tags).
 * - Attributes: per tag, from a list; never `on…`, `style`, `srcset`, `srcdoc` or `formaction`. URLs pass the scheme
 *   allow-lists (links: http, https, mailto, tel; images: https or the site; quotations' sources: the web), so no
 *   `javascript:`, `data:` or `vbscript:`, also written with character references or control characters. Ids and
 *   classes are narrow patterns; ids never clobber the DOM, classes never use SHADE's own `shade-` or `site-`.
 * - Nesting: the tree's own content models and nesting rules (`placementProblem`, the same as for elements), starting
 *   from where the embed stands, so a browser builds exactly the elements it gives and a framework hydrates them
 *   without a mismatch: an element that may not stand where it is (a `div` in a `p`, an `a` in an `a`, an `li`
 *   outside a list, a heading in a `th`) is unwrapped, keeping its content; table rows and cells written straight in
 *   a `table` get the `tbody` and `tr` a browser would add; text where only certain elements may stand (between a
 *   list's items, in a table's rows) is left out.
 * - A link opening a new tab gets `rel="noopener noreferrer"`.
 * - Limits: at most `MAX_EMBED_NODES` elements and texts and `MAX_EMBED_DEPTH` levels (deeper elements are
 *   unwrapped), from a string of at most 20,000 characters (the tree's `MAX_EMBED`).
 */

export const MAX_EMBED_NODES = 2000
export const MAX_EMBED_DEPTH = 32
const MAX_INPUT = 20_000

type AttributeRule = 'text' | 'id' | 'classes' | 'link' | 'image' | 'cite' | 'int' | 'bool' | 'datetime' | readonly string[]

const GLOBAL: Readonly<Record<string, AttributeRule>> = {
  'id': 'id',
  'class': 'classes',
  'title': 'text',
  'lang': 'text',
  'dir': ['ltr', 'rtl', 'auto'],
  'aria-label': 'text',
  'aria-hidden': ['true']
}

const CELL = { colspan: 'int', rowspan: 'int' } as const

/** The tags an embed keeps, with their own attributes. */
const TAGS: Readonly<Record<string, Readonly<Record<string, AttributeRule>>>> = {
  a: { href: 'link', target: ['_blank', '_self'], rel: 'text' },
  abbr: {}, article: {}, aside: {}, b: {}, bdi: {}, blockquote: { cite: 'cite' }, br: {}, caption: {}, cite: {},
  code: {}, col: { span: 'int' }, colgroup: { span: 'int' }, dd: {}, del: { cite: 'cite', datetime: 'datetime' },
  details: { open: 'bool' }, dfn: {}, div: {}, dl: {}, dt: {}, em: {}, figcaption: {}, figure: {}, footer: {},
  h1: {}, h2: {}, h3: {}, h4: {}, h5: {}, h6: {}, header: {}, hr: {}, i: {},
  img: { src: 'image', alt: 'text', width: 'int', height: 'int', loading: ['lazy', 'eager'], decoding: ['async', 'sync', 'auto'] },
  ins: { cite: 'cite', datetime: 'datetime' }, kbd: {}, li: { value: 'int' }, mark: {}, nav: {},
  ol: { start: 'int', reversed: 'bool', type: ['1', 'a', 'A', 'i', 'I'] }, p: {}, pre: {}, q: { cite: 'cite' }, s: {},
  samp: {}, section: {}, small: {}, span: {}, strong: {}, sub: {}, summary: {}, sup: {}, table: {}, tbody: {},
  td: CELL, tfoot: {}, th: { ...CELL, scope: ['row', 'col', 'rowgroup', 'colgroup'] }, thead: {},
  time: { datetime: 'datetime' }, tr: {}, u: {}, ul: {}, var: {}, wbr: {}
}

/** Tags removed with everything inside them. */
const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'template', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'param', 'svg', 'math',
  'noscript', 'noembed', 'noframes', 'xmp', 'plaintext', 'title', 'textarea', 'select', 'option', 'optgroup',
  'datalist', 'form', 'button', 'input', 'output', 'fieldset', 'legend', 'label', 'meter', 'progress', 'canvas',
  'video', 'audio', 'source', 'track', 'picture', 'map', 'area', 'base', 'link', 'meta', 'head', 'portal', 'slot',
  'dialog', 'search', 'selectedcontent'
])

const VOID = new Set(['br', 'hr', 'img', 'wbr', 'col', 'source', 'track', 'input', 'meta', 'link', 'base', 'area', 'param', 'embed', 'frame'])

const ID = /^[A-Za-z][\w-]{0,63}$/
const CLASS = /^[A-Za-z0-9_-]{1,64}$/
const DATETIME = /^[0-9T:+\-.Z ]{1,40}$/
const REL = new Set(['nofollow', 'noopener', 'noreferrer', 'sponsored', 'ugc', 'external'])

export interface SanitizeOptions {
  /** Where the embed stands in the page (the tree's `Place`), so its elements obey what may stand there. Default the top. */
  place?: Place
}

export interface SanitizeResult {
  /** The embed as elements and texts. */
  nodes: ResolvedNode[]
  /** What was taken out, for the editor to show: `script`, `onclick`, `href (javascript:)`. */
  removed: string[]
}

/** One attribute's checked value, or null when it is not kept. */
function attributeValue(rule: AttributeRule, value: string): string | true | null {
  if (Array.isArray(rule)) return rule.includes(value) ? value : null
  switch (rule) {
    case 'text': return value.length <= 2000 ? value : null
    case 'id': return ID.test(value) && !isDomPropertyName(value) ? value : null
    case 'classes': {
      const kept = value.split(/[\t\n\f\r ]+/).filter(name => CLASS.test(name) && !/^(shade|site)-/i.test(name))
      return kept.length ? kept.join(' ') : null
    }
    case 'link': return urlProblem(value.trim(), LINK_SCHEMES) ? null : value.trim()
    case 'image': return urlProblem(value.trim(), MEDIA_SCHEMES) ? null : value.trim()
    case 'cite': return urlProblem(value.trim(), WEB_SCHEMES) ? null : value.trim()
    case 'int': return /^-?\d{1,7}$/.test(value.trim()) ? value.trim() : null
    case 'bool': return true
    case 'datetime': return DATETIME.test(value) ? value : null
  }
  return null
}

/** The attributes `tag` keeps, and the names of those it drops. */
function attributesOf(tag: string, raw: readonly [string, string][], removed: string[]): AttributeValues {
  const own = TAGS[tag]!
  const out: AttributeValues = {}
  for (const [name, value] of raw) {
    const rule = Object.hasOwn(own, name) ? own[name] : Object.hasOwn(GLOBAL, name) ? GLOBAL[name] : /^data-(?!shade-)[a-z][a-z0-9-]{0,40}$/.test(name) ? 'text' : undefined
    const kept = rule && !/^on/i.test(name) ? attributeValue(rule, value) : null
    if (kept === null) {
      const scheme = /^\s*([a-z][a-z0-9+.-]*):/i.exec(value.replace(/[\t\n\r]/g, ''))?.[1]?.toLowerCase()
      removed.push(rule === 'link' || rule === 'image' || rule === 'cite' ? `${name} (${scheme ? `${scheme}:` : 'not allowed'})` : name)
      continue
    }
    out[name] = kept
  }
  if (tag === 'a') {
    if (out.rel !== undefined) {
      const tokens = String(out.rel).split(/\s+/).filter(token => REL.has(token))
      if (tokens.length) out.rel = [...new Set(tokens)].join(' ')
      else delete out.rel
    }
    if (out.target === '_blank') {
      const tokens = new Set(String(out.rel ?? '').split(' ').filter(Boolean))
      tokens.add('noopener')
      tokens.add('noreferrer')
      out.rel = [...tokens].join(' ')
    }
  }
  return out
}

/** The element a browser adds around a table row or cell written where it can't stand (`tbody`, `tr`, `colgroup`). */
function impliedParent(tag: string, parent: string | null): string | null {
  if (parent === 'table') return tag === 'tr' || tag === 'td' || tag === 'th' ? 'tbody' : tag === 'col' ? 'colgroup' : null
  if (parent === 'tbody' || parent === 'thead' || parent === 'tfoot') return tag === 'td' || tag === 'th' ? 'tr' : null
  return null
}

/** The element as the nesting rules see it: its tag, and which attributes it has (an `a` is interactive with an `href`). */
const asNode = (tag: string, attributes: AttributeValues): TreeNode => ({
  id: 'embed',
  type: 'element',
  tag,
  attributes: Object.fromEntries(Object.keys(attributes).map(name => [name, { kind: 'literal', value: '' }]))
} as TreeNode)

/** Elements a browser closes when what follows can't stand in them (their end tag is optional). */
const CLOSED_BY_BLOCKS = new Set(['p', 'li', 'dt', 'dd', 'td', 'th', 'tr', 'thead', 'tbody', 'tfoot', 'caption', 'colgroup', 'summary'])

/** Whether `node` may stand at `place`, as it is or in the wrappers a browser adds (at most a `tbody` and a `tr`). */
function placeAt(place: Place, tag: string, node: TreeNode, index: number): { index: number, wrappers: string[] } | null {
  const wrappers: string[] = []
  let at = place
  for (let step = 0; step < 3; step++) {
    if (!placementProblem(at, node)) return { index, wrappers }
    const wrapper = impliedParent(tag, at.parentTag)
    if (!wrapper) return null
    const inner = asNode(wrapper, {})
    if (placementProblem(at, inner)) return null
    wrappers.push(wrapper)
    at = placeInside(at, inner, 'children')
  }
  return null
}

/** An open element: the element (null for a tag that was unwrapped), and the place of what goes in it. */
interface Open {
  tag: string
  element: ResolvedElement | null
  place: Place
  /** Added by the sanitiser, as a browser adds it (a table's `tbody`): closed again when what follows doesn't fit. */
  implied?: boolean
}

/**
 * Sanitises an embed's HTML into elements and texts (see the top of this file). Never throws for any input: what it
 * can't keep, it removes and lists in `removed`.
 */
export function sanitizeEmbed(html: string, options: SanitizeOptions = {}): SanitizeResult {
  const removed: string[] = []
  if (typeof html !== 'string') return { nodes: [], removed: ['not text'] }
  const input = html.length > MAX_INPUT ? html.slice(0, MAX_INPUT) : html
  if (input.length < html.length) removed.push('the text past 20,000 characters')
  const root: ResolvedElement = { kind: 'element', tag: '#root', attributes: {}, children: [] }
  const open: Open[] = [{ tag: '#root', element: root, place: options.place ?? TOP }]
  let count = 0
  /** Inside a tag removed with its content: the tag and how many of it are open. */
  let dropping: { tag: string, depth: number } | null = null
  /** The element what comes next goes in (an unwrapped tag's content goes to the element around it). */
  const target = (): ResolvedElement => {
    for (let index = open.length - 1; index >= 0; index--) if (open[index]!.element) return open[index]!.element!
    return root
  }
  const depth = () => open.filter(entry => entry.element).length - 1
  const top = () => open.at(-1)!

  for (const token of tokenize(input)) {
    if (dropping) {
      if (token.type === 'start' && token.name === dropping.tag && !VOID.has(token.name)) dropping.depth++
      if (token.type === 'end' && token.name === dropping.tag && --dropping.depth === 0) dropping = null
      continue
    }
    if (token.type === 'text') {
      if (!token.text) continue
      const content = top().place.content
      if (content === 'none' || content === 'text' || typeof content === 'object') {
        // Between a list's items or a table's rows: whitespace is nothing there, and other text can't stand there.
        if (token.text.trim()) removed.push('text where it can\'t stand')
        continue
      }
      if (++count > MAX_EMBED_NODES) break
      const parent = target()
      const last = parent.children.at(-1)
      if (last?.kind === 'text') last.text += token.text
      else parent.children.push({ kind: 'text', text: token.text })
      continue
    }
    if (token.type === 'start') {
      if (DROP_WITH_CONTENT.has(token.name)) {
        removed.push(token.name)
        if (!VOID.has(token.name)) dropping = { tag: token.name, depth: 1 }
        continue
      }
      for (const [name] of token.attributes) if (/^on/i.test(name) && !Object.hasOwn(TAGS, token.name)) removed.push(name)
      if (!Object.hasOwn(TAGS, token.name) || depth() >= MAX_EMBED_DEPTH) {
        if (!['html', 'body', 'font', 'center'].includes(token.name)) removed.push(`<${token.name}>`)
        if (!VOID.has(token.name)) open.push({ tag: token.name, element: null, place: top().place })
        continue
      }
      const attributes = attributesOf(token.name, token.attributes, removed)
      const node = asNode(token.name, attributes)
      // Where it may stand, as a browser places it: where it is, or in the row group and row a browser adds, or after
      // closing what a browser closes for it (an open `p`, `li` or cell, a row group the sanitiser added, an
      // unwrapped tag). Nowhere: it is unwrapped, its content kept where it is.
      let found: { index: number, wrappers: string[] } | null = null
      for (let index = open.length - 1; index >= 0; index--) {
        found = placeAt(open[index]!.place, token.name, node, index)
        if (found) break
        const entry = open[index]!
        if (index === 0 || !(entry.implied || !entry.element || CLOSED_BY_BLOCKS.has(entry.tag))) break
      }
      if (!found) {
        removed.push(`<${token.name}> where it can't stand`)
        if (!VOID.has(token.name)) open.push({ tag: token.name, element: null, place: top().place })
        continue
      }
      open.length = found.index + 1
      for (const wrapper of found.wrappers) {
        if (++count > MAX_EMBED_NODES) break
        const element: ResolvedElement = { kind: 'element', tag: wrapper, attributes: {}, children: [] }
        const at = top()
        target().children.push(element)
        open.push({ tag: wrapper, element, place: placeInside(at.place, asNode(wrapper, {}), 'children'), implied: true })
      }
      if (++count > MAX_EMBED_NODES) break
      const element: ResolvedElement = { kind: 'element', tag: token.name, attributes, children: [] }
      const at = top()
      target().children.push(element)
      if (!VOID.has(token.name)) open.push({ tag: token.name, element, place: placeInside(at.place, node, 'children') })
      continue
    }
    // An end tag closes the nearest open element of its name and everything opened inside it; one that closes nothing
    // is left out.
    for (let index = open.length - 1; index > 0; index--) {
      if (open[index]!.tag === token.name) {
        open.length = index
        break
      }
    }
  }
  if (count > MAX_EMBED_NODES) removed.push(`everything past ${MAX_EMBED_NODES} elements and texts`)
  return { nodes: root.children, removed: [...new Set(removed)] }
}
