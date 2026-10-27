import type { BlockNode, RenderContext } from '@shadestack/core/blocks'
import type { CodeComponents } from '../tree/code'
import BlockCode from './BlockCode.astro'
import { blockComponents } from './components'

/** What `BlockCode` reads: the page's blocks by id, and the context SHADE's block components render with. */
export interface BlockCodeContext {
  blocks: ReadonlyMap<string, BlockNode>
  render: RenderContext
}

/**
 * The old blocks as code components (decision 0021), until editor plan C9 rebuilds them as starter components: a page's
 * stored node tree renders on `@shadestack/render` with every block type SHADE's components know (and every block
 * built from them, `render.blockTemplates`) given as a code component, each rendering its block from `blocks`: the
 * tree's block view as the site renders it (an item template's bound to its item). Pass `codeComponents` to
 * `resolvePage` and `code` and `context` to `ShadeTree`; in the canvas, `render` has `preview` and `edit` set.
 */
export function blockCode(blocks: readonly BlockNode[], render: RenderContext): { codeComponents: string[], code: CodeComponents, context: BlockCodeContext } {
  const byId = new Map<string, BlockNode>()
  const stack: BlockNode[] = [...blocks]
  while (stack.length) {
    const block = stack.pop()!
    byId.set(block.id, block)
    stack.push(...block.children ?? [])
  }
  const codeComponents = [...new Set([...Object.keys(blockComponents), ...Object.keys(render.blockTemplates ?? {})])]
  return { codeComponents, code: Object.fromEntries(codeComponents.map(name => [name, BlockCode])), context: { blocks: byId, render } }
}
