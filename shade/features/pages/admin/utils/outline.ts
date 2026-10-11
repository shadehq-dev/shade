import { findBlock } from '../../../../blocks'
import type { BlockTree } from '../../../../blocks/types'

/*
 * Drag and drop in the page editor's outline. SortableJS moves DOM nodes; the lists are bound one-way, so
 * vue-draggable-plus puts the DOM back and the editor's `move` (with the nesting rules) decides. Every list
 * carries `data-parent-id` (empty for the top level) and every row `data-block-id`.
 */

/** The parts of a SortableJS `end` event the outline needs. */
export interface OutlineDropEvent {
  item: HTMLElement
  from: HTMLElement
  to: HTMLElement
  oldIndex?: number
  newIndex?: number
}

/** Turns a drop into `move(id, position)`, or null when nothing moved. */
export function dropToMove(event: OutlineDropEvent): { id: string, position: { parentId: string | null, index: number } } | null {
  const id = event.item.dataset.blockId
  if (!id || event.newIndex === undefined) return null
  if (event.from === event.to && event.oldIndex === event.newIndex) return null
  return { id, position: { parentId: event.to.dataset.parentId || null, index: event.newIndex } }
}

/** Block types from the top down to `parentId` (for the block picker's nesting filter). */
export function ancestorTypes(tree: BlockTree, parentId: string | null): string[] {
  const found = parentId ? findBlock(tree, parentId) : null
  if (!found) return []
  const types: string[] = []
  let nodes = tree
  for (const index of found.path) {
    const node = nodes[index]!
    types.push(node.type)
    nodes = node.children ?? []
  }
  return types
}
