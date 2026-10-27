import { blockToNode, canContain, createBlockNode, duplicateBlockNode, findBlockNode, insertBlockNode, moveBlockNode, pasteBlockNodes, removeBlockNode } from '../../../../blocks'

/**
 * The blocks' operations on a page's node tree, for the website editor's structure panel (editor plan C2) and any
 * other screen that changes blocks: the blocks part's own, with its nesting rules, on the registry the admin loaded
 * (`load`, from `useBlockDefinitions`, registers every block type the instance has, plugins' too). A plugin's compiled
 * screen gets them from the admin (an admin host import, decision 0009), so it never carries a registry of its own
 * that doesn't know those types. Each operation returns a new tree and throws a `TreeOperationError` with the reason
 * in words for what it refuses.
 */
export function useBlockOperations() {
  const { definitions, byType, load } = useBlockDefinitions()
  return {
    definitions,
    byType,
    load,
    canContain,
    /** A new block of `type` as a node, with its definition's defaults. */
    create: (type: string) => blockToNode(createBlockNode(type)),
    find: findBlockNode,
    insert: insertBlockNode,
    move: moveBlockNode,
    remove: removeBlockNode,
    duplicate: duplicateBlockNode,
    paste: pasteBlockNodes
  }
}
