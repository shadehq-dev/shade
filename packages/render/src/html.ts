import { isIconSvg, isVoidTag, isWritableTag, writableAttributes } from './names.ts'
import type { AttributeValues, ResolvedCode, ResolvedNode } from './resolved.ts'
import { CODE_TAG, ICON_TAG, ISLAND_TAG } from './resolved.ts'

export { HTML_VOID_ELEMENTS, isIconSvg, isScriptJson, isVoidTag, isWritableAttribute, isWritableTag, VOID_TAGS, writableAttributes } from './names.ts'

/*
 * The core's own HTML writer, for the conformance suite and for renderers without components of their own. Each
 * framework renderer writes the same markup with its framework's components; the conformance suite checks they agree.
 * Text and attribute values are escaped here and nowhere else; names come from allow-lists and are checked again
 * before they are written (`isWritableTag`, `writableAttributes`, which every renderer uses too), so nothing a tree
 * or its data holds can open a tag or an attribute: an element whose tag fails the check is left out with what is in
 * it, an attribute whose name fails is left off, in every renderer alike, and nothing throws.
 */

const TEXT_ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }
const ATTRIBUTE_ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }

/** A text as HTML text: `&`, `<` and `>` escaped. */
export const escapeText = (text: string): string => text.replace(/[&<>]/g, char => TEXT_ESCAPES[char]!)

/** A value as a double-quoted attribute value's inside: `&`, `<`, `>`, `"` and `'` escaped. */
export const escapeAttribute = (value: string): string => value.replace(/[&<>"']/g, char => ATTRIBUTE_ESCAPES[char]!)

/** `name="value"` pairs, each name checked (never `on…`: left off), each value escaped; `true` as the bare name. */
export function attributesHtml(attributes: AttributeValues): string {
  let out = ''
  for (const [name, value] of Object.entries(writableAttributes(attributes))) out += value === true ? ` ${name}` : ` ${name}="${escapeAttribute(value)}"`
  return out
}

/** How `toHtml` writes what only a renderer knows. */
export interface HtmlOptions {
  islandView?: (node: ResolvedNode & { kind: 'client-island' }) => readonly ResolvedNode[]
  /** A code component as HTML; `html` writes its slots' content. */
  code?: (node: ResolvedCode, html: (nodes: readonly ResolvedNode[]) => string) => string
}

/**
 * Resolved nodes as HTML. Islands are written as their wrapper with their content: a client island with its first
 * view (`initialView`), a server island with its content when it has it (a placeholder stays an empty wrapper). A code
 * component is the frontend's: `code` writes it (the conformance suite's own), else it is left out; in edit mode it
 * stands in its `shade-code` wrapper with its markers.
 */
export function toHtml(nodes: readonly ResolvedNode[], options: HtmlOptions = {}): string {
  let out = ''
  // Iterative: a stack of what is left to write, so no tree can overflow the call stack.
  const stack: (ResolvedNode | string)[] = [...nodes].reverse()
  while (stack.length) {
    const next = stack.pop()!
    if (typeof next === 'string') {
      out += next
      continue
    }
    switch (next.kind) {
      case 'text':
        out += escapeText(next.text)
        break
      case 'element': {
        if (!isWritableTag(next.tag)) break
        out += `<${next.tag}${attributesHtml(next.attributes)}>`
        if (isVoidTag(next.tag) && next.tag !== ISLAND_TAG) break
        stack.push(`</${next.tag}>`)
        for (let index = next.children.length - 1; index >= 0; index--) stack.push(next.children[index]!)
        break
      }
      case 'icon':
        // The icon set's own SVG (icons.ts), written as it is once `isIconSvg` says it is one.
        if (isIconSvg(next.svg)) out += `<${ICON_TAG}${attributesHtml(next.attributes)}>${next.svg}</${ICON_TAG}>`
        break
      case 'code': {
        const html = options.code?.(next, inner => toHtml(inner, options)) ?? ''
        out += Object.keys(next.attributes).length ? `<${CODE_TAG}${attributesHtml(next.attributes)}>${html}</${CODE_TAG}>` : html
        break
      }
      case 'server-island':
      case 'client-island': {
        const children = next.kind === 'server-island' ? next.children ?? [] : options.islandView?.(next) ?? []
        out += `<${ISLAND_TAG}${attributesHtml(next.attributes)}>`
        stack.push(`</${ISLAND_TAG}>`)
        for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]!)
        break
      }
    }
  }
  return out
}
