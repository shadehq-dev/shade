import { isRecord, LINK_SCHEMES, type Runtime } from '@shadestack/expressions/evaluation'
import type { AttributeValues, ResolvedElement, ResolvedNode } from './resolved.ts'

/*
 * Rich text (a rich text property or field: the editor's document JSON) as resolved elements, built from the
 * schema's own nodes and marks, the ones SHADE's site renders: paragraphs, headings (levels 2 to 4), bullet and
 * numbered lists, quotes and line breaks; bold, italic, underline, code and links. Nothing else of a document is read:
 * any other node keeps only its text, any other mark is left off, and a link's address passes the links' allow-list
 * (`runtime.url`), so rich text can never carry a script, a style or an attribute of its own. Like everything the
 * core gives, it is elements and texts, never HTML.
 *
 * Where the text node stands decides how much is kept, so the browser builds exactly these elements (decision 0017):
 * - `block` (where blocks may stand: a `div`, a section): all of it;
 * - `inline` (in a paragraph, a heading, a button): its texts and marks, its blocks joined by line breaks;
 * - `text` (an `option`, a text area): its text only, blocks on lines of their own.
 * Links are left out (their text kept) where no link may stand, headings become paragraphs where none may.
 */

export type RichTextMode = 'block' | 'inline' | 'text'

export interface RichTextOptions {
  mode: RichTextMode
  runtime: Runtime
  /** Whether a link may stand here (not inside a link, a button or a summary). */
  links: boolean
  /** Whether a heading may stand here (not inside a `th`, a `dt` or an `address`). */
  headings: boolean
  /** Called for every node made, with its text for a text: the render limits. */
  spend: (text?: string) => void
}

/** The headings rich text gives, by level: the only tags a heading's level can name. */
const HEADINGS = { 2: 'h2', 3: 'h3', 4: 'h4' } as const

/** A heading's level, rounded and held to 2 to 4 (2 for anything that isn't a number). */
function headingLevel(level: unknown): 2 | 3 | 4 {
  const number = Math.round(Number(level))
  if (!Number.isFinite(number)) return 2
  return number <= 2 ? 2 : number >= 4 ? 4 : 3
}

/** How deep a document is read; deeper content keeps its text. */
const MAX_DEPTH = 32

interface DocumentNode {
  type?: unknown
  text?: unknown
  attrs?: unknown
  marks?: unknown
  content?: unknown
}

/** Whether a value is a rich text document (`{ type: 'doc', content: [...] }`), as the tree's `richtext` type is. */
export function isRichText(value: unknown): value is { type: 'doc', content?: unknown[] } {
  return isRecord(value) && value.type === 'doc' && (value.content === undefined || Array.isArray(value.content))
}

const children = (node: DocumentNode): DocumentNode[] => Array.isArray(node.content) ? node.content.filter(isRecord) as DocumentNode[] : []

/** A document node's plain text: its texts joined, blocks on lines of their own. */
function plainText(node: DocumentNode, depth: number): string {
  if (typeof node.text === 'string') return node.text
  if (node.type === 'hardBreak') return '\n'
  if (depth > MAX_DEPTH) return ''
  const inner = children(node)
  const block = ['doc', 'bulletList', 'orderedList', 'listItem', 'blockquote'].includes(String(node.type))
  return inner.map(child => plainText(child, depth + 1)).join(block ? '\n' : '')
}

/** The tag each of the schema's text marks is written as. */
const MARK_TAGS = { bold: 'strong', italic: 'em', underline: 'u', code: 'code' } as const

const BLOCKS = new Set(['paragraph', 'heading', 'bulletList', 'orderedList', 'listItem', 'blockquote'])

/** The elements and texts of a rich text document for where it stands (see the top of this file). */
export function richTextNodes(document: unknown, options: RichTextOptions): ResolvedNode[] {
  if (!isRichText(document)) return []
  const { runtime, spend } = options

  const element = (tag: string, attributes: AttributeValues, content: ResolvedNode[]): ResolvedElement => {
    spend()
    return { kind: 'element', tag, attributes, children: content }
  }
  const textNode = (text: string): ResolvedNode => {
    spend(text)
    return { kind: 'text', text }
  }

  /** A link mark's checked address, or null to leave it off. */
  const href = (mark: Record<string, unknown>): { href: string, newTab: boolean } | null => {
    if (!options.links) return null
    const attrs = isRecord(mark.attrs) ? mark.attrs : {}
    try {
      const address = runtime.url(attrs.href, LINK_SCHEMES)
      return address ? { href: address, newTab: attrs.target === '_blank' } : null
    } catch {
      return null
    }
  }

  /** A text with its marks, from the inside out in the order they are stored; at most one link. */
  const marked = (node: DocumentNode): ResolvedNode[] => {
    if (typeof node.text !== 'string' || !node.text) return []
    let out: ResolvedNode = textNode(node.text)
    let linked = false
    for (const mark of Array.isArray(node.marks) ? node.marks.filter(isRecord) : []) {
      switch (mark.type) {
        case 'bold':
        case 'italic':
        case 'underline':
        case 'code':
          out = element(MARK_TAGS[mark.type], {}, [out])
          break
        case 'link': {
          const link = linked ? null : href(mark)
          if (!link) break
          linked = true
          out = element('a', { href: link.href, ...(link.newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {}) }, [out])
          break
        }
        default:
      }
    }
    return [out]
  }

  /** Phrasing content: texts with marks and line breaks; anything else keeps its text. */
  const inline = (nodes: readonly DocumentNode[], depth: number): ResolvedNode[] => nodes.flatMap((node) => {
    if (typeof node.text === 'string') return marked(node)
    if (node.type === 'hardBreak') return [element('br', {}, [])]
    if (depth > MAX_DEPTH) return []
    const text = plainText(node, depth)
    return text ? [textNode(text)] : []
  })

  /** Flow content: the schema's blocks; a text or a break at this level stays phrasing. */
  const blocks = (nodes: readonly DocumentNode[], depth: number): ResolvedNode[] => nodes.flatMap((node): ResolvedNode[] => {
    if (depth > MAX_DEPTH) {
      const text = plainText(node, depth)
      return text ? [textNode(text)] : []
    }
    const inner = children(node)
    switch (node.type) {
      case 'paragraph': return [element('p', {}, inline(inner, depth + 1))]
      case 'heading': {
        if (!options.headings) return [element('p', {}, inline(inner, depth + 1))]
        return [element(HEADINGS[headingLevel(isRecord(node.attrs) ? node.attrs.level : undefined)], {}, inline(inner, depth + 1))]
      }
      case 'bulletList':
      case 'orderedList':
        return [element(node.type === 'bulletList' ? 'ul' : 'ol', {}, inner.map(item => element('li', {}, item.type === 'listItem' ? blocks(children(item), depth + 2) : blocks([item], depth + 2))))]
      case 'listItem': return blocks(inner, depth + 1)
      case 'blockquote': return [element('blockquote', {}, blocks(inner, depth + 1))]
      default: return inline([node], depth)
    }
  })

  /** Each block's phrasing content, the blocks joined by line breaks. */
  const flattened = (nodes: readonly DocumentNode[], depth: number): ResolvedNode[] => {
    const out: ResolvedNode[] = []
    const visit = (list: readonly DocumentNode[], level: number) => {
      for (const node of list) {
        if (level <= MAX_DEPTH && typeof node.type === 'string' && BLOCKS.has(node.type) && node.type !== 'paragraph' && node.type !== 'heading') {
          visit(children(node), level + 1)
          continue
        }
        const content = BLOCKS.has(String(node.type)) ? inline(children(node), level + 1) : inline([node], level)
        if (!content.length) continue
        if (out.length) out.push(element('br', {}, []))
        out.push(...content)
      }
    }
    visit(nodes, depth)
    return out
  }

  const top = children(document)
  switch (options.mode) {
    case 'block': return blocks(top, 1)
    case 'inline': return flattened(top, 1)
    case 'text': {
      const text = plainText(document, 0)
      return text ? [textNode(text)] : []
    }
  }
}
