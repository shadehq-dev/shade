import { getBlock, isDataBlock } from '@shadecms/shade/blocks'
import type { BlockNode } from '@shadecms/shade/schema'

/**
 * Every data block (List, Cards, Product grid) with a source in a block tree, nested ones included: a List's child
 * blocks are its item template, and a data block in there (Cards inside a List) needs its own items too.
 */
export function dataBlocksIn(blocks: readonly BlockNode[]): BlockNode[] {
  const found: BlockNode[] = []
  const visit = (nodes: readonly BlockNode[]) => nodes.forEach((node) => {
    const definition = getBlock(node.type)
    if (definition && isDataBlock(definition) && typeof node.props.source === 'string' && node.props.source) found.push(node)
    if (node.children) visit(node.children)
  })
  visit(blocks)
  return found
}
