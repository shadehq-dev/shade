import { createRuntime } from '@shadestack/expressions/evaluation'
import { richTextNodes, type ResolvedNode } from '@shadestack/render'

/**
 * A rich text field (the editor's document) as the elements SHADE's renderer allows: paragraphs, headings, lists,
 * quotes, line breaks, bold, italic, underline, code and links whose address passes the allow-list. Never HTML: the
 * page writes them with `ShadeNodes`, which escapes every text.
 */
export function richText(document: unknown, locale: string): ResolvedNode[] {
  return richTextNodes(document, { mode: 'block', runtime: createRuntime({ locale }), links: true, headings: true, spend: () => {} })
}
