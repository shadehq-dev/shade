import { isVoidTag, isWritableTag, writableAttributes } from './names'
import type { AttributeValues, ResolvedNode } from './resolved'
import { ISLAND_TAG } from './resolved'

export { isScriptJson, isVoidTag, isWritableAttribute, isWritableTag, writableAttributes } from './names'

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

/**
 * Resolved nodes as HTML. Islands are written as their wrapper with their content: a client island with its first
 * view (`initialView`), a server island with its content when it has it (a placeholder stays an empty wrapper).
 */
export function toHtml(nodes: readonly ResolvedNode[], options: { islandView?: (node: ResolvedNode & { kind: 'client-island' }) => readonly ResolvedNode[] } = {}): string {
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
